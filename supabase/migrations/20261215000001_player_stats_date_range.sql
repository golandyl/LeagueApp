-- ============================================================
-- league_player_stats: add an optional date range (by the night's date,
-- tournaments.created_at) for monthly / yearly recaps.
--
-- Same output as before. Existing calls with (p_league_id, p_tournament_id)
-- keep working because the new parameters default to NULL.
-- ============================================================

DROP FUNCTION IF EXISTS public.league_player_stats(UUID, UUID);

CREATE OR REPLACE FUNCTION public.league_player_stats(
  p_league_id     UUID,
  p_tournament_id UUID        DEFAULT NULL,
  p_from          TIMESTAMPTZ DEFAULT NULL,
  p_to            TIMESTAMPTZ DEFAULT NULL
)
RETURNS TABLE (
  player_id UUID,
  full_name TEXT,
  photo_url TEXT,
  gp        INT,
  w         INT,
  d         INT,
  l         INT,
  goals     INT,
  assists   INT,
  nights    INT
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH m AS (
    SELECT mt.id, mt.tournament_id, mt.home_team_id, mt.away_team_id,
           mt.home_score, mt.away_score, mt.victory_condition
    FROM matches mt
    JOIN tournaments t ON t.id = mt.tournament_id
    WHERE mt.league_id = p_league_id
      AND mt.status = 'completed'
      AND mt.home_score IS NOT NULL
      AND mt.away_score IS NOT NULL
      AND (p_tournament_id IS NULL OR mt.tournament_id = p_tournament_id)
      AND (p_from IS NULL OR t.created_at >= p_from)
      AND (p_to   IS NULL OR t.created_at <  p_to)
  ),
  appearances AS (
    SELECT
      tp.player_id,
      m.tournament_id,
      CASE
        -- A penalty shootout counts as a draw; it only decides who stays on.
        WHEN m.home_score = m.away_score OR m.victory_condition = 'PENALTIES' THEN 'D'
        WHEN (tp.team_id = m.home_team_id) = (m.home_score > m.away_score) THEN 'W'
        ELSE 'L'
      END AS result
    FROM m
    JOIN team_players tp
      ON tp.tournament_id = m.tournament_id
     AND tp.team_id IN (m.home_team_id, m.away_team_id)
  ),
  games AS (
    SELECT
      player_id,
      COUNT(*)::INT                             AS gp,
      COUNT(*) FILTER (WHERE result = 'W')::INT AS w,
      COUNT(*) FILTER (WHERE result = 'D')::INT AS d,
      COUNT(*) FILTER (WHERE result = 'L')::INT AS l,
      COUNT(DISTINCT tournament_id)::INT        AS nights
    FROM appearances
    GROUP BY player_id
  ),
  events AS (
    SELECT
      e.player_id,
      COUNT(*) FILTER (WHERE e.event_type = 'goal'
                         AND e.description IS DISTINCT FROM 'own_goal')::INT AS goals,
      COUNT(*) FILTER (WHERE e.event_type = 'assist')::INT                    AS assists
    FROM match_events e
    JOIN m ON m.id = e.match_id
    WHERE e.player_id IS NOT NULL
    GROUP BY e.player_id
  )
  SELECT
    p.id, p.full_name, p.photo_url,
    COALESCE(g.gp, 0), COALESCE(g.w, 0), COALESCE(g.d, 0), COALESCE(g.l, 0),
    COALESCE(ev.goals, 0), COALESCE(ev.assists, 0), COALESCE(g.nights, 0)
  FROM players p
  LEFT JOIN games  g  ON g.player_id  = p.id
  LEFT JOIN events ev ON ev.player_id = p.id
  WHERE p.league_id = p_league_id
    AND p.is_ghost = FALSE
    AND (g.player_id IS NOT NULL OR ev.player_id IS NOT NULL);
$$;

REVOKE ALL ON FUNCTION public.league_player_stats(UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.league_player_stats(UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ) TO anon, authenticated;
