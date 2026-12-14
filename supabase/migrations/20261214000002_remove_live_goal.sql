-- ============================================================
-- Remove a goal from the game that is being played right now.
--
-- Whoever runs the game (manager or tournament access-code holder) can undo
-- a wrongly entered goal while the match is live or paused, then add the
-- right one. Finished matches and older games stay manager-only (Manual fix).
--
-- Deletes the goal, its assist (same team and minute), and takes one off
-- that team's score. Returns the new score.
-- ============================================================

CREATE OR REPLACE FUNCTION public.remove_live_goal(p_goal_id UUID)
RETURNS TABLE (home_score INT, away_score INT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_goal  public.match_events%ROWTYPE;
  v_match public.matches%ROWTYPE;
BEGIN
  SELECT * INTO v_goal FROM public.match_events WHERE id = p_goal_id AND event_type = 'goal';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'GOAL_NOT_FOUND: Goal % does not exist', p_goal_id;
  END IF;

  -- Lock the match so two phones removing at once can't double-decrement.
  SELECT * INTO v_match FROM public.matches WHERE id = v_goal.match_id FOR UPDATE;

  IF v_match.status NOT IN ('live', 'paused') THEN
    RAISE EXCEPTION 'MATCH_NOT_LIVE: Goals can only be removed while the game is on';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.tournaments t
    WHERE t.id = v_match.tournament_id AND t.status = 'active'
  ) THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_ACTIVE: Tournament is not active';
  END IF;

  IF NOT public.has_tournament_access(v_match.tournament_id) THEN
    RAISE EXCEPTION 'ACCESS_DENIED: A valid access code is required';
  END IF;

  DELETE FROM public.match_events
  WHERE id = (
    SELECT id FROM public.match_events
    WHERE match_id = v_goal.match_id
      AND event_type = 'assist'
      AND team_id = v_goal.team_id
      AND minute = v_goal.minute
    LIMIT 1
  );

  DELETE FROM public.match_events WHERE id = v_goal.id;

  UPDATE public.matches m
  SET home_score = CASE WHEN v_goal.team_id = m.home_team_id
                        THEN GREATEST(COALESCE(m.home_score, 0) - 1, 0) ELSE m.home_score END,
      away_score = CASE WHEN v_goal.team_id = m.away_team_id
                        THEN GREATEST(COALESCE(m.away_score, 0) - 1, 0) ELSE m.away_score END
  WHERE m.id = v_match.id;

  RETURN QUERY
    SELECT m.home_score, m.away_score FROM public.matches m WHERE m.id = v_match.id;
END;
$$;

REVOKE ALL ON FUNCTION public.remove_live_goal(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.remove_live_goal(UUID) TO anon, authenticated;
