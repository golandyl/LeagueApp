-- ============================================================
-- Player phone numbers, photos, personal codes and peer ratings.
--
-- 1. players.phone      — manager-only (left out of the public column
--                         grant, like rating/stamina).
--    players.photo_url  — public, shown on cards and the rating page.
-- 2. leagues.rating_source — which ratings team balancing uses:
--      'auto'      players' rating once >= 10 people rated someone,
--                  otherwise the manager's (default)
--      'manager'   always the manager's
--      'community' players' rating whenever anyone rated
-- 3. player_codes — a personal secret code per player, sent by the
--    manager over WhatsApp. Proves "this is really me" on the rating page.
-- 4. peer_ratings — one row per (rater, rated player): rating 1-10 and
--    a position vote (DEF/MID/FWD). Editable, never readable directly:
--    raters see only their own votes, the manager sees aggregates.
-- 5. player-photos storage bucket — public read, manager write.
-- ============================================================


-- ── 1. Player columns ────────────────────────────────────────────────────────

ALTER TABLE public.players
  ADD COLUMN IF NOT EXISTS phone     TEXT CHECK (phone IS NULL OR char_length(phone) <= 30),
  ADD COLUMN IF NOT EXISTS photo_url TEXT CHECK (photo_url IS NULL OR char_length(photo_url) <= 500);

-- photo_url is public; phone is deliberately NOT granted.
GRANT SELECT (photo_url) ON public.players TO anon, authenticated;


-- ── 2. Rating source switch ──────────────────────────────────────────────────

ALTER TABLE public.leagues
  ADD COLUMN IF NOT EXISTS rating_source TEXT NOT NULL DEFAULT 'auto'
    CHECK (rating_source IN ('auto', 'manager', 'community'));


-- ── 3. Personal player codes ─────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.player_codes (
  player_id  UUID        PRIMARY KEY REFERENCES public.players(id) ON DELETE CASCADE,
  code       TEXT        NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.player_codes ENABLE ROW LEVEL SECURITY;
-- No policies and no grants: only the SECURITY DEFINER functions below touch it.

-- Manager: the player's code, created on first use.
CREATE OR REPLACE FUNCTION public.get_player_code(p_player_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code TEXT;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.players p
    JOIN public.leagues l ON l.id = p.league_id
    WHERE p.id = p_player_id AND l.manager_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Only the league manager may read player codes';
  END IF;

  SELECT code INTO v_code FROM public.player_codes WHERE player_id = p_player_id;
  IF v_code IS NULL THEN
    v_code := public.generate_access_code();
    INSERT INTO public.player_codes (player_id, code) VALUES (p_player_id, v_code)
    ON CONFLICT (player_id) DO NOTHING;
    SELECT code INTO v_code FROM public.player_codes WHERE player_id = p_player_id;
  END IF;
  RETURN v_code;
END;
$$;

-- Manager: replace the code (e.g. it leaked). The old code stops working.
CREATE OR REPLACE FUNCTION public.regenerate_player_code(p_player_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code TEXT := public.generate_access_code();
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.players p
    JOIN public.leagues l ON l.id = p.league_id
    WHERE p.id = p_player_id AND l.manager_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Only the league manager may change player codes';
  END IF;

  INSERT INTO public.player_codes (player_id, code, updated_at)
  VALUES (p_player_id, v_code, NOW())
  ON CONFLICT (player_id) DO UPDATE SET code = EXCLUDED.code, updated_at = NOW();
  RETURN v_code;
END;
$$;

REVOKE ALL ON FUNCTION public.get_player_code(UUID)        FROM PUBLIC;
REVOKE ALL ON FUNCTION public.regenerate_player_code(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_player_code(UUID)        TO authenticated;
GRANT EXECUTE ON FUNCTION public.regenerate_player_code(UUID) TO authenticated;

-- Internal: which player does this code belong to (in this league)?
CREATE OR REPLACE FUNCTION public.player_from_code(p_league_id UUID, p_code TEXT)
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.id
  FROM public.player_codes c
  JOIN public.players p ON p.id = c.player_id
  WHERE p.league_id = p_league_id
    AND NOT p.is_ghost
    AND c.code = upper(regexp_replace(COALESCE(p_code, ''), '[^A-Za-z0-9]', '', 'g'))
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.player_from_code(UUID, TEXT) FROM PUBLIC, anon, authenticated;


-- ── 4. Peer ratings ──────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.peer_ratings (
  id         UUID                 PRIMARY KEY DEFAULT gen_random_uuid(),
  league_id  UUID                 NOT NULL REFERENCES public.leagues(id) ON DELETE CASCADE,
  rater_id   UUID                 NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  ratee_id   UUID                 NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  rating     INTEGER              NOT NULL CHECK (rating BETWEEN 1 AND 10),
  position   public.position_type NOT NULL CHECK (position IN ('DEF', 'MID', 'FWD')),
  created_at TIMESTAMPTZ          NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ          NOT NULL DEFAULT NOW(),
  CONSTRAINT peer_ratings_one_per_pair UNIQUE (rater_id, ratee_id),
  CONSTRAINT peer_ratings_not_self     CHECK (rater_id <> ratee_id)
);

CREATE INDEX IF NOT EXISTS idx_peer_ratings_ratee ON public.peer_ratings(ratee_id);

ALTER TABLE public.peer_ratings ENABLE ROW LEVEL SECURITY;
-- No policies and no grants: individual votes are never readable directly.

-- Rater: check a code. Returns the rater's id and name, or nothing.
CREATE OR REPLACE FUNCTION public.rater_login(p_league_id UUID, p_code TEXT)
RETURNS TABLE (player_id UUID, full_name TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.id, p.full_name
  FROM public.players p
  WHERE p.id = public.player_from_code(p_league_id, p_code);
$$;

-- Rater: everyone they can rate, most-played first, with their own votes.
-- Dedicated goalkeepers are left out (their balancing rating is fixed).
CREATE OR REPLACE FUNCTION public.get_rating_queue(p_league_id UUID, p_code TEXT)
RETURNS TABLE (
  player_id    UUID,
  full_name    TEXT,
  photo_url    TEXT,
  games_played BIGINT,
  my_rating    INTEGER,
  my_position  public.position_type
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rater UUID := public.player_from_code(p_league_id, p_code);
BEGIN
  IF v_rater IS NULL THEN
    RAISE EXCEPTION 'INVALID_CODE: Unknown player code';
  END IF;

  RETURN QUERY
  SELECT p.id, p.full_name, p.photo_url,
         (SELECT count(*) FROM public.team_players tp WHERE tp.player_id = p.id) AS games_played,
         r.rating, r.position
  FROM public.players p
  LEFT JOIN public.peer_ratings r ON r.ratee_id = p.id AND r.rater_id = v_rater
  WHERE p.league_id = p_league_id
    AND NOT p.is_ghost
    AND p.position <> 'GK'
    AND p.id <> v_rater
  ORDER BY games_played DESC, p.full_name;
END;
$$;

-- Rater: save or change one vote.
CREATE OR REPLACE FUNCTION public.save_peer_rating(
  p_league_id UUID,
  p_code      TEXT,
  p_ratee_id  UUID,
  p_rating    INTEGER,
  p_position  public.position_type
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rater UUID := public.player_from_code(p_league_id, p_code);
BEGIN
  IF v_rater IS NULL THEN
    RAISE EXCEPTION 'INVALID_CODE: Unknown player code';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.players
    WHERE id = p_ratee_id AND league_id = p_league_id AND NOT is_ghost AND position <> 'GK'
  ) THEN
    RAISE EXCEPTION 'INVALID_PLAYER: That player cannot be rated';
  END IF;

  INSERT INTO public.peer_ratings (league_id, rater_id, ratee_id, rating, position)
  VALUES (p_league_id, v_rater, p_ratee_id, p_rating, p_position)
  ON CONFLICT (rater_id, ratee_id)
  DO UPDATE SET rating = EXCLUDED.rating, position = EXCLUDED.position, updated_at = NOW();
END;
$$;

REVOKE ALL ON FUNCTION public.rater_login(UUID, TEXT)      FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_rating_queue(UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.save_peer_rating(UUID, TEXT, UUID, INTEGER, public.position_type) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rater_login(UUID, TEXT)      TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_rating_queue(UUID, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_peer_rating(UUID, TEXT, UUID, INTEGER, public.position_type) TO anon, authenticated;

-- Manager: the players' (team) rating per player, plus what team balancing
-- will actually use under the league's rating_source setting.
CREATE OR REPLACE FUNCTION public.get_community_ratings(p_league_id UUID)
RETURNS TABLE (
  player_id          UUID,
  rater_count        BIGINT,
  avg_rating         NUMERIC,
  community_rating   INTEGER,
  community_position public.position_type,
  effective_rating   INTEGER,
  effective_position public.position_type,
  uses_community     BOOLEAN
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH agg AS (
    SELECT r.ratee_id,
           count(*)                                   AS n,
           round(avg(r.rating), 1)                    AS avg_r,
           round(avg(r.rating))::INTEGER              AS rounded,
           mode() WITHIN GROUP (ORDER BY r.position)  AS pos
    FROM public.peer_ratings r
    WHERE r.league_id = p_league_id
    GROUP BY r.ratee_id
  ),
  lg AS (
    SELECT rating_source FROM public.leagues
    WHERE id = p_league_id AND manager_id = auth.uid()
  )
  SELECT p.id,
         COALESCE(a.n, 0),
         a.avg_r,
         a.rounded,
         a.pos,
         CASE WHEN use_c THEN a.rounded ELSE p.rating   END,
         CASE WHEN use_c THEN a.pos     ELSE p.position END,
         use_c
  FROM lg
  JOIN public.players p ON p.league_id = p_league_id
  LEFT JOIN agg a ON a.ratee_id = p.id
  CROSS JOIN LATERAL (
    SELECT (
      p.position <> 'GK' AND a.n IS NOT NULL AND (
        lg.rating_source = 'community'
        OR (lg.rating_source = 'auto' AND a.n >= 10)
      )
    ) AS use_c
  ) x;
$$;

REVOKE ALL ON FUNCTION public.get_community_ratings(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_community_ratings(UUID) TO authenticated;


-- ── 5. Player photos ─────────────────────────────────────────────────────────
-- Files live at  player-photos/<league_id>/<player_id>-<timestamp>.jpg

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('player-photos', 'player-photos', TRUE, 2097152, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "player-photos: manager insert" ON storage.objects;
CREATE POLICY "player-photos: manager insert"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'player-photos'
    AND public.is_league_manager(((storage.foldername(name))[1])::UUID)
  );

DROP POLICY IF EXISTS "player-photos: manager update" ON storage.objects;
CREATE POLICY "player-photos: manager update"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'player-photos'
    AND public.is_league_manager(((storage.foldername(name))[1])::UUID)
  );

DROP POLICY IF EXISTS "player-photos: manager delete" ON storage.objects;
CREATE POLICY "player-photos: manager delete"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'player-photos'
    AND public.is_league_manager(((storage.foldername(name))[1])::UUID)
  );
