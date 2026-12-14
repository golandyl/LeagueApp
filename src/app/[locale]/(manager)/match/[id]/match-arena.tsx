'use client'

import { useState, useEffect, useRef, useMemo } from 'react'
import { useTranslations } from 'next-intl'
import { Link } from '@/i18n/navigation'
import { createClient } from '@/lib/supabase/client'
import type { Tables, Enums, TablesInsert } from '@/types/database'
import { LiveTimer }    from '@/components/match/LiveTimer'
import { Scoreboard }   from '@/components/match/Scoreboard'
import { GoalModal, type GoalSelection } from '@/components/match/GoalModal'
import { EndMatchModal, type EndReason, type EndDecision } from '@/components/match/EndMatchModal'
import { OverrideMatchModal } from '@/components/match/OverrideMatchModal'
import { AccessCodeGate } from '@/components/match/AccessCodeGate'
import { getAccessCode, saveAccessCode, removeAccessCode } from '@/lib/access-codes'

type Match       = Tables<'matches'>
type League      = Tables<'leagues'>
type Team        = Tables<'teams'>
type Player      = Tables<'players'>
type MatchEvent  = Tables<'match_events'>
type Phase       = 'regulation' | 'overtime' | 'penalties'
type MatchStatus = 'pre' | 'live' | 'paused' | 'ended'

interface RecordedGoal {
  id:            string
  scoringTeamId: string
  scorerId:      string | null
  assistId:      string | null
  minute:        number
  isOwnGoal:     boolean
}

// ── Component ─────────────────────────────────────────────────────────────────

interface Props {
  match:            Match
  league:           League
  homeTeam:         Team
  awayTeam:         Team
  homePlayers:      Player[]
  awayPlayers:      Player[]
  tournamentFormat: string
  isManager:        boolean
}

export function MatchArena({
  match, league, homeTeam, awayTeam, homePlayers, awayPlayers, tournamentFormat, isManager,
}: Props) {
  const t        = useTranslations('match')
  const tErr     = useTranslations('errors')
  const supabase = createClient()

  const isWinnerContinues = tournamentFormat === 'winner_continues'

  // ── DB-derived state — Supabase is the single source of truth ─────────────────
  const [matchStatus, setMatchStatus] = useState<MatchStatus>(
    match.status === 'completed' ? 'ended'  :
    match.status === 'paused'    ? 'paused' :
    match.status === 'live'      ? 'live'   : 'pre'
  )
  // Phase is remembered per match on this device so a page refresh during
  // extra time doesn't drop back to regulation.
  const [phase, setPhaseState] = useState<Phase>('regulation')
  function setPhase(p: Phase) {
    setPhaseState(p)
    writePhase(match.id, p)
  }
  useEffect(() => {
    // Read after mount (not during render) so server and client HTML match.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPhaseState(readPhase(match.id))
  }, [match.id])
  const [playedAt, setPlayedAt] = useState<string | null>(match.played_at)
  const [pausedAt, setPausedAt] = useState<string | null>(match.paused_at ?? null)

  const [homeScore, setHomeScore] = useState(match.home_score ?? 0)
  const [awayScore, setAwayScore] = useState(match.away_score ?? 0)
  const [rawEvents, setRawEvents] = useState<MatchEvent[]>([])
  const [finalVC,   setFinalVC]   = useState<Enums<'victory_condition'> | null>(
    match.status === 'completed' ? match.victory_condition : null,
  )

  // ── UI-only state ─────────────────────────────────────────────────────────────
  const [showGoalModal, setShowGoalModal] = useState(false)
  const [endReason,     setEndReason]     = useState<EndReason | null>(null)
  const [saving,        setSaving]        = useState(false)
  const [saveError,     setSaveError]     = useState<string | null>(null)
  const [nextMatchId,      setNextMatchId]      = useState<string | null>(null)
  const [nextMatchLoading, setNextMatchLoading] = useState(false)
  const [overrideOpen,     setOverrideOpen]     = useState(false)
  // Minute is captured when "Goal" is tapped, so a goal recorded a few
  // seconds late still gets the minute it was actually scored in.
  const [goalMinute,       setGoalMinute]       = useState(1)

  // ── Access code — non-managers need the tournament code to run the match ─────
  const [hasCode, setHasCode] = useState(false)
  const canControl = isManager || hasCode

  // ── Timer ─────────────────────────────────────────────────────────────────────
  // Live: recalculate Date.now() - played_at every second. Refresh-proof and
  // latecomer-proof — the math is always correct regardless of when you arrive.
  //
  // Paused: display the frozen delta (paused_at - played_at) with no interval.
  // played_at was shifted forward on every previous resume, so the frozen delta
  // always equals the true elapsed playing time.
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const [secondsElapsed, setSecondsElapsed] = useState(() => {
    if (match.status === 'paused' && match.paused_at && match.played_at) {
      return Math.max(0, Math.floor(
        (new Date(match.paused_at).getTime() - new Date(match.played_at).getTime()) / 1000
      ))
    }
    if (match.status === 'live' && match.played_at) {
      return Math.max(0, Math.floor((Date.now() - new Date(match.played_at).getTime()) / 1000))
    }
    return 0
  })

  useEffect(() => {
    if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = null }

    if (matchStatus === 'live' && playedAt) {
      const tick = () =>
        setSecondsElapsed(Math.max(0, Math.floor((Date.now() - new Date(playedAt).getTime()) / 1000)))
      tick()
      intervalRef.current = setInterval(tick, 1000)
    } else if (matchStatus === 'paused' && pausedAt && playedAt) {
      // Frozen display — elapsed playing time at the moment of pause
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSecondsElapsed(Math.max(0, Math.floor(
        (new Date(pausedAt).getTime() - new Date(playedAt).getTime()) / 1000
      )))
    }

    return () => { if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = null } }
  }, [matchStatus, playedAt, pausedAt])

  // ── Derived values ────────────────────────────────────────────────────────────
  const regSeconds   = league.match_length_minutes * 60
  const extraSeconds = league.overtime_enabled ? league.overtime_length_minutes * 60 : 0
  const level        = homeScore === awayScore
  const regTimeUp    = secondsElapsed >= regSeconds
  const otTimeUp     = secondsElapsed >= regSeconds + extraSeconds

  const winScoreReached =
    league.win_score !== null && (homeScore >= league.win_score || awayScore >= league.win_score)

  // ── Goals derived from raw DB events ─────────────────────────────────────────
  const goals = useMemo<RecordedGoal[]>(() => {
    const assistMap = new Map<string, string>()
    for (const e of rawEvents) {
      if (e.event_type === 'assist' && e.player_id) {
        assistMap.set(`${e.team_id}:${e.minute}`, e.player_id)
      }
    }
    return rawEvents
      .filter(e => e.event_type === 'goal')
      .map(e => ({
        id:            e.id,
        scoringTeamId: e.team_id,
        scorerId:      e.player_id,
        assistId:      assistMap.get(`${e.team_id}:${e.minute}`) ?? null,
        minute:        e.minute,
        isOwnGoal:     e.description === 'own_goal',
      }))
  }, [rawEvents])

  // Score at the end of regulation, from the goal log. Used to tell whether
  // the game went to extra time even if nobody pressed the whistle.
  const levelAtRegEnd = useMemo(() => {
    let h = 0, a = 0
    for (const g of goals) {
      if (g.minute > league.match_length_minutes) continue
      if (g.scoringTeamId === homeTeam.id) h++
      else a++
    }
    return h === a
  }, [goals, league.match_length_minutes, homeTeam.id])

  // In extra time: the manager chose it, or regulation ended level with
  // extra time enabled (people often just play on without the whistle).
  const inOT =
    phase === 'overtime' ||
    (league.overtime_enabled && regTimeUp && levelAtRegEnd && !winScoreReached)

  const goldenGoalScored =
    inOT && league.overtime_type === 'GOLDEN_GOAL' && !level

  // A winner is decided — show the big "End Match" button.
  const readyToEnd =
    matchStatus !== 'ended' && (
      winScoreReached ||
      goldenGoalScored ||
      (!inOT && regTimeUp && !level) ||
      (inOT && otTimeUp && !level)
    )

  // Extra time is over and still level — straight to the decisive penalty.
  const penaltyPrompt =
    matchStatus !== 'ended' && !readyToEnd && inOT && otTimeUp && level && league.penalties_enabled

  const isStoppageTime =
    matchStatus === 'live' && phase !== 'penalties' && (inOT ? otTimeUp : regTimeUp)

  // ── On-mount DB fetch ─────────────────────────────────────────────────────────
  useEffect(() => {
    void (async () => {
      const [{ data: matchRow }, { data: eventRows }] = await Promise.all([
        supabase
          .from('matches')
          .select('home_score, away_score, status, played_at, paused_at, victory_condition')
          .eq('id', match.id)
          .single(),
        supabase
          .from('match_events')
          .select('*')
          .eq('match_id', match.id)
          .order('minute', { ascending: true }),
      ])

      if (matchRow) {
        setHomeScore(matchRow.home_score ?? 0)
        setAwayScore(matchRow.away_score ?? 0)
        setPlayedAt(matchRow.played_at)
        setPausedAt(matchRow.paused_at)
        if (matchRow.status === 'completed') {
          setMatchStatus('ended')
          setFinalVC(matchRow.victory_condition)
        } else if (matchRow.status === 'live') {
          setMatchStatus('live')
        } else if (matchRow.status === 'paused') {
          setMatchStatus('paused')
        }
      }
      if (eventRows) setRawEvents(eventRows)
    })()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [match.id])

  // ── Re-check a previously entered access code ───────────────────────────────
  useEffect(() => {
    const tournamentId = match.tournament_id
    if (isManager || !tournamentId || !getAccessCode(tournamentId)) return
    void (async () => {
      const { data: ok } = await supabase.rpc('has_tournament_access', { p_tournament_id: tournamentId })
      if (ok) setHasCode(true)
      else removeAccessCode(tournamentId)
    })()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [match.tournament_id, isManager])

  async function handleAccessCode(code: string): Promise<boolean> {
    const tournamentId = match.tournament_id
    if (!tournamentId) return false
    saveAccessCode(tournamentId, code)
    const { data: ok } = await supabase.rpc('has_tournament_access', { p_tournament_id: tournamentId })
    if (ok) {
      setHasCode(true)
      return true
    }
    removeAccessCode(tournamentId)
    return false
  }

  // ── Next scheduled match query (runs when match ends) ────────────────────────
  useEffect(() => {
    if (matchStatus !== 'ended' || !match.tournament_id) return
    if (nextMatchId !== null) return  // WC fast path already set it
    // Loading flag for the network lookup below.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNextMatchLoading(true)
    void (async () => {
      try {
        const { data } = await supabase
          .from('matches')
          .select('id')
          .eq('tournament_id', match.tournament_id!)
          .eq('status', 'scheduled')
          .order('match_date', { ascending: true })
          .limit(1)
          .maybeSingle()
        setNextMatchId(prev => prev ?? data?.id ?? null)
      } finally {
        setNextMatchLoading(false)
      }
    })()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchStatus])

  // ── Realtime: blindly overwrite state from DB payloads ───────────────────────
  useEffect(() => {
    const channel = supabase
      .channel(`match:${match.id}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'matches', filter: `id=eq.${match.id}` },
        (payload) => {
          const updated = payload.new as Match
          setHomeScore(updated.home_score ?? 0)
          setAwayScore(updated.away_score ?? 0)
          // A removed goal has no DELETE broadcast we can filter on, so
          // re-read the log when the score changes.
          void supabase
            .from('match_events')
            .select('*')
            .eq('match_id', match.id)
            .order('minute', { ascending: true })
            .then(({ data }) => { if (data) setRawEvents(data) })
          if (updated.status === 'live') {
            setPlayedAt(updated.played_at)
            setPausedAt(null)
            setMatchStatus('live')
          } else if (updated.status === 'paused') {
            setPausedAt(updated.paused_at)
            setMatchStatus('paused')
          } else if (updated.status === 'completed') {
            setMatchStatus('ended')
            setFinalVC(updated.victory_condition)
          }
        },
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'match_events', filter: `match_id=eq.${match.id}` },
        (payload) => {
          const newEvent = payload.new as MatchEvent
          setRawEvents(prev => {
            if (prev.some(e => e.id === newEvent.id)) return prev
            return [...prev, newEvent].sort((a, b) => a.minute - b.minute)
          })
        },
      )
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [match.id])

  // ── Handlers ──────────────────────────────────────────────────────────────────

  // Re-read the match from the DB — used when what this screen thinks is
  // happening turns out to be out of date (e.g. another phone kicked off).
  async function resyncMatch() {
    const { data: row } = await supabase
      .from('matches')
      .select('home_score, away_score, status, played_at, paused_at, victory_condition')
      .eq('id', match.id)
      .single()
    if (!row) return
    setHomeScore(row.home_score ?? 0)
    setAwayScore(row.away_score ?? 0)
    setPlayedAt(row.played_at)
    setPausedAt(row.paused_at)
    if (row.status === 'completed') { setMatchStatus('ended'); setFinalVC(row.victory_condition) }
    else if (row.status === 'live')   setMatchStatus('live')
    else if (row.status === 'paused') setMatchStatus('paused')
  }

  function writeErrorMessage(err: { message?: string } | null): string {
    const msg = err?.message ?? ''
    if (msg.includes('TOURNAMENT_LOCKED'))  return tErr('resultLocked')
    if (msg.includes('row-level security') || msg.includes('ACCESS_DENIED')) return t('accessCodeInvalid')
    return t('saveFailed')
  }

  async function handleKickOff() {
    setSaveError(null)
    const now = new Date().toISOString()
    // Only kick off a match that hasn't started — a phone with a stale page
    // must never restart the clock of a game that's already running.
    const { data, error } = await supabase
      .from('matches')
      .update({ status: 'live', played_at: now })
      .eq('id', match.id)
      .eq('status', 'scheduled')
      .select('id')
    if (error) { setSaveError(writeErrorMessage(error)); return }
    if ((data?.length ?? 0) === 0) { await resyncMatch(); return }
    setMatchStatus('live')
    setPlayedAt(now)
  }

  function currentMinute(): number {
    if (secondsElapsed > regSeconds) {
      return league.match_length_minutes + Math.max(1, Math.ceil((secondsElapsed - regSeconds) / 60))
    }
    return Math.max(1, Math.ceil(secondsElapsed / 60))
  }

  function openGoalModal() {
    setGoalMinute(currentMinute())
    setShowGoalModal(true)
  }

  async function handleGoalConfirm(sel: GoalSelection) {
    setShowGoalModal(false)
    setSaveError(null)

    const isHome   = sel.scoringTeamId === homeTeam.id
    const nextHome = isHome ? homeScore + 1 : homeScore
    const nextAway = isHome ? awayScore     : awayScore + 1
    const minute   = goalMinute

    const events: TablesInsert<'match_events'>[] = [{
      match_id:    match.id,
      event_type:  'goal',
      team_id:     sel.scoringTeamId,
      player_id:   sel.scorerId,
      minute,
      description: sel.isOwnGoal ? 'own_goal' : null,
    }]
    if (sel.assistId) {
      events.push({
        match_id:   match.id,
        event_type: 'assist',
        team_id:    sel.scoringTeamId,
        player_id:  sel.assistId,
        minute,
      })
    }

    const [{ error: evErr }, { error: matchErr }] = await Promise.all([
      supabase.from('match_events').insert(events),
      supabase.from('matches').update({ home_score: nextHome, away_score: nextAway }).eq('id', match.id),
    ])

    const firstErr = evErr ?? matchErr
    if (firstErr) {
      const msg = (firstErr as { message?: string }).message ?? ''
      setSaveError(
        msg.includes('TOURNAMENT_LOCKED')
          ? tErr('goalLocked')
          : msg.includes('row-level security')
            ? t('accessCodeInvalid')
            : tErr('goalFailed'),
      )
    }
  }

  // Undo a wrongly entered goal — live game only; finished games use Manual fix.
  async function handleRemoveGoal(goalId: string) {
    setSaveError(null)
    const { data, error } = await supabase.rpc('remove_live_goal', { p_goal_id: goalId })
    if (error) {
      setSaveError(error.message.includes('ACCESS_DENIED') ? t('accessCodeInvalid') : tErr('goalFailed'))
      return
    }
    const row = data?.[0]
    if (row) { setHomeScore(row.home_score); setAwayScore(row.away_score) }
    setRawEvents(prev => {
      const goal = prev.find(e => e.id === goalId)
      if (!goal) return prev
      const assist = prev.find(e =>
        e.event_type === 'assist' && e.team_id === goal.team_id && e.minute === goal.minute)
      return prev.filter(e => e.id !== goalId && e.id !== assist?.id)
    })
  }

  // Pause: snapshot current time as paused_at
  // Resume: shift played_at forward by the pause duration, clearing the gap
  async function handleTogglePause() {
    setSaveError(null)
    if (matchStatus === 'live') {
      const now = new Date().toISOString()
      const { data, error } = await supabase
        .from('matches').update({ status: 'paused', paused_at: now }).eq('id', match.id).select('id')
      if (error || (data?.length ?? 0) === 0) { setSaveError(writeErrorMessage(error)); await resyncMatch(); return }
      setMatchStatus('paused')
      setPausedAt(now)
    } else if (matchStatus === 'paused' && pausedAt && playedAt) {
      const pauseDurationMs = Date.now() - new Date(pausedAt).getTime()
      const newPlayedAt     = new Date(new Date(playedAt).getTime() + pauseDurationMs).toISOString()
      const { data, error } = await supabase
        .from('matches')
        .update({ status: 'live', played_at: newPlayedAt, paused_at: null })
        .eq('id', match.id)
        .select('id')
      if (error || (data?.length ?? 0) === 0) { setSaveError(writeErrorMessage(error)); await resyncMatch(); return }
      setMatchStatus('live')
      setPlayedAt(newPlayedAt)
      setPausedAt(null)
    }
  }

  function handleWhistle() {
    // At full time the regulation options (extra time / draw / who stays)
    // still apply; the extra-time options only once extra time is played out.
    const otOver = phase === 'overtime' || (inOT && otTimeUp)
    setEndReason({ kind: 'time_up', phase: otOver ? 'overtime' : 'regulation' })
  }

  async function handleEndMatch() {
    await handleEndDecision(inOT ? 'end_ot' : 'end_regular')
  }

  function handlePenaltyWinner(side: 'home' | 'away') {
    void handleEndDecision(side === 'home' ? 'penalties_home' : 'penalties_away')
  }

  // ── End match ─────────────────────────────────────────────────────────────────
  async function handleEndDecision(decision: EndDecision) {
    if (decision === 'enter_ot') {
      setPhase('overtime')
      setEndReason(null)
      return
    }
    if (decision === 'enter_penalties') {
      setPhase('penalties')
      setEndReason({ kind: 'penalties' })
      return
    }

    let vc: Enums<'victory_condition'> = 'REGULAR'
    let finalHome = homeScore
    let finalAway = awayScore

    if (decision === 'end_ot') {
      vc = 'OVERTIME'
    } else if (decision === 'penalties_home') {
      vc = 'PENALTIES'; finalHome = homeScore + 1
    } else if (decision === 'penalties_away') {
      vc = 'PENALTIES'; finalAway = awayScore + 1
    }

    let wcWinnerId: string | null = null
    if (isWinnerContinues) {
      if (decision === 'wc_keep_home' || decision === 'penalties_home') wcWinnerId = homeTeam.id
      else if (decision === 'wc_keep_away' || decision === 'penalties_away') wcWinnerId = awayTeam.id
      else if (finalHome > finalAway) wcWinnerId = homeTeam.id
      else if (finalAway > finalHome) wcWinnerId = awayTeam.id
    }

    setSaving(true)
    setSaveError(null)
    try {
      // WC: create next match BEFORE setting matchStatus='ended'.
      // This ensures nextMatchId is already populated when the useEffect fires,
      // preventing the race where the SELECT returns empty and falls back to
      // "End Tournament" while the INSERT is still in flight.
      if (wcWinnerId && match.tournament_id) {
        setNextMatchLoading(true)
        try {
          const { data: nextId, error: rpcErr } = await supabase.rpc('advance_wc_tournament', {
            p_match_id:  match.id,
            p_winner_id: wcWinnerId,
          })
          if (rpcErr || !nextId) {
            // Don't close the match without its follow-up game, or the
            // tournament gets stuck. Leave it open so they can try again.
            setSaveError(writeErrorMessage(rpcErr))
            return
          }
          setNextMatchId(nextId)
        } finally {
          setNextMatchLoading(false)
        }
      }

      const { error: saveErr } = await supabase.from('matches').update({
        status:            'completed',
        home_score:        finalHome,
        away_score:        finalAway,
        victory_condition: vc,
      }).eq('id', match.id)

      if (saveErr) {
        setSaveError(writeErrorMessage(saveErr))
        return
      }

      setEndReason(null)
      setFinalVC(vc)
      setMatchStatus('ended')
    } finally {
      setSaving(false)
    }
  }

  // ── Override save — refetch events + score after manual correction ───────────
  async function handleOverrideSave(newHome: number, newAway: number) {
    setHomeScore(newHome)
    setAwayScore(newAway)
    const { data: eventRows } = await supabase
      .from('match_events')
      .select('*')
      .eq('match_id', match.id)
      .order('minute', { ascending: true })
    if (eventRows) setRawEvents(eventRows)
    setOverrideOpen(false)
  }

  // ── Screens ───────────────────────────────────────────────────────────────────

  if (matchStatus === 'pre') {
    return (
      <PreMatch
        homeTeam={homeTeam}
        awayTeam={awayTeam}
        league={league}
        leagueId={match.league_id}
        onKickOff={canControl ? handleKickOff : undefined}
        accessGate={canControl ? null : <AccessCodeGate onSubmit={handleAccessCode} />}
      />
    )
  }

  if (matchStatus === 'ended') {
    return (
      <>
        <FinalScreen
          homeTeam={homeTeam}
          awayTeam={awayTeam}
          homeScore={homeScore}
          awayScore={awayScore}
          goals={goals}
          homePlayers={homePlayers}
          awayPlayers={awayPlayers}
          victoryCondition={finalVC}
          leagueId={match.league_id}
          nextMatchId={nextMatchId}
          nextMatchLoading={nextMatchLoading}
          isManager={isManager}
          onOpenOverride={() => setOverrideOpen(true)}
        />
        {overrideOpen && (
          <OverrideMatchModal
            match={match}
            homeTeam={homeTeam}
            awayTeam={awayTeam}
            homePlayers={homePlayers}
            awayPlayers={awayPlayers}
            onSave={handleOverrideSave}
            onClose={() => setOverrideOpen(false)}
          />
        )}
      </>
    )
  }

  // ── Live / Paused match ───────────────────────────────────────────────────────
  const timerRunning = matchStatus === 'live'

  return (
    <div className="flex flex-1 flex-col bg-zinc-950 px-4 pt-4 pb-10 gap-5">

      <Link
        href={`/league/${match.league_id}`}
        className="flex items-center gap-1.5 self-start text-sm font-semibold text-zinc-400 hover:text-white"
      >
        <span className="rtl:rotate-180">‹</span>
        {t('backToHome')}
      </Link>

      <Scoreboard
        homeTeam={homeTeam}
        awayTeam={awayTeam}
        homeScore={homeScore}
        awayScore={awayScore}
      />

      <LiveTimer
        seconds={secondsElapsed}
        phase={phase === 'penalties' || inOT ? 'overtime' : 'regulation'}
        running={timerRunning}
        isStoppageTime={isStoppageTime}
        onToggle={canControl && !readyToEnd && !penaltyPrompt ? () => { void handleTogglePause() } : undefined}
        onWhistle={!canControl || readyToEnd || penaltyPrompt || !timerRunning ? undefined : handleWhistle}
      />

      {saveError && (
        <p className="rounded-lg bg-rose-950/60 px-4 py-3 text-sm font-semibold text-rose-400 ring-1 ring-rose-800/50">
          {saveError}
        </p>
      )}

      {!canControl ? (
        <AccessCodeGate onSubmit={handleAccessCode} />
      ) : (
        <>
          {readyToEnd && (
            <button
              onClick={() => { void handleEndMatch() }}
              disabled={saving}
              className="w-full rounded-xl bg-rose-600 py-7 text-2xl font-black uppercase tracking-tight text-white transition-all active:scale-[0.97] active:bg-rose-700 disabled:opacity-50"
            >
              {saving ? '…' : t('endMatch')}
            </button>
          )}

          {penaltyPrompt && (
            <div className="rounded-xl bg-zinc-900 p-4">
              <p className="mb-1 text-center text-base font-black uppercase tracking-tight text-amber-400">
                {t('penaltyDecisive')}
              </p>
              <p className="mb-4 text-center text-xs text-zinc-400">{t('penaltyWhichTeam')}</p>
              <div className="flex gap-3">
                <button
                  onClick={() => handlePenaltyWinner('home')}
                  disabled={saving}
                  className="flex-1 rounded-xl bg-zinc-800 py-5 text-sm font-black text-white transition-all hover:bg-zinc-700 active:scale-[0.97] disabled:opacity-50"
                  style={homeTeam.color ? { borderInlineStart: `4px solid ${homeTeam.color}` } : undefined}
                >
                  {homeTeam.name}
                </button>
                <button
                  onClick={() => handlePenaltyWinner('away')}
                  disabled={saving}
                  className="flex-1 rounded-xl bg-zinc-800 py-5 text-sm font-black text-white transition-all hover:bg-zinc-700 active:scale-[0.97] disabled:opacity-50"
                  style={awayTeam.color ? { borderInlineStart: `4px solid ${awayTeam.color}` } : undefined}
                >
                  {awayTeam.name}
                </button>
              </div>
            </div>
          )}

          {/* Goal — always available while the game is on, even when paused
              or after time is up, so a late-recorded goal is never lost. */}
          <button
            onClick={openGoalModal}
            disabled={saving}
            className={
              readyToEnd || penaltyPrompt
                ? 'w-full rounded-xl bg-emerald-900/60 py-4 text-lg font-black uppercase tracking-tight text-emerald-200 ring-1 ring-emerald-700/50 transition-all active:scale-[0.97] disabled:opacity-40'
                : 'w-full rounded-xl bg-emerald-600 py-7 text-2xl font-black uppercase tracking-tight text-white transition-all active:scale-[0.97] active:bg-emerald-700 disabled:opacity-40'
            }
          >
            ⚽  {t('goalScored')}
          </button>

          {/* Finish now — for when the clock is wrong or the game ended early */}
          {!readyToEnd && !penaltyPrompt && (
            <button
              onClick={handleWhistle}
              disabled={saving}
              className="self-center px-4 py-2 text-sm font-bold text-zinc-400 underline underline-offset-4 hover:text-white disabled:opacity-40"
            >
              {t('finishNow')}
            </button>
          )}
        </>
      )}

      {goals.length > 0 && (
        <GoalLog
          goals={goals}
          homeTeam={homeTeam}
          awayTeam={awayTeam}
          homePlayers={homePlayers}
          awayPlayers={awayPlayers}
          onRemove={canControl ? handleRemoveGoal : undefined}
        />
      )}

      {showGoalModal && canControl && (
        <GoalModal
          homeTeam={homeTeam}
          awayTeam={awayTeam}
          homePlayers={homePlayers}
          awayPlayers={awayPlayers}
          onConfirm={handleGoalConfirm}
          onClose={() => setShowGoalModal(false)}
        />
      )}

      {endReason && canControl && (
        <EndMatchModal
          reason={endReason}
          homeTeam={homeTeam}
          awayTeam={awayTeam}
          homeScore={homeScore}
          awayScore={awayScore}
          league={league}
          saving={saving}
          onDecision={handleEndDecision}
          winnerContinuesMode={isWinnerContinues}
        />
      )}
    </div>
  )
}

// ── Sub-views ─────────────────────────────────────────────────────────────────

function PreMatch({
  homeTeam, awayTeam, league, leagueId, onKickOff, accessGate,
}: {
  homeTeam:   Team
  awayTeam:   Team
  league:     League
  leagueId:   string
  onKickOff?: () => void
  accessGate: React.ReactNode
}) {
  const t = useTranslations('match')

  return (
    <div className="flex flex-1 flex-col bg-zinc-950 px-5">
      <div className="pt-4 pb-0">
        <Link
          href={`/league/${leagueId}`}
          className="flex items-center gap-1.5 text-sm font-semibold text-zinc-400 hover:text-white"
        >
          <span className="rtl:rotate-180">‹</span>
          {t('backToHome')}
        </Link>
      </div>

      <div className="flex flex-1 flex-col items-center justify-center gap-8">
        <div className="flex w-full items-center justify-between gap-3">
          <TeamPill team={homeTeam} />
          <span className="shrink-0 text-3xl font-black text-zinc-500">{t('vs')}</span>
          <TeamPill team={awayTeam} />
        </div>

        <div className="flex w-full flex-col gap-2 rounded-xl bg-zinc-900 p-4 text-sm text-zinc-400">
          <Row label={t('duration')}   value={`${league.match_length_minutes} min`} />
          {league.win_score !== null && (
            <Row label={t('winScoreLabel')} value={t('firstToGoals', { n: league.win_score })} />
          )}
          <Row label={t('extraTimeLabel')} value={league.overtime_enabled ? `${league.overtime_length_minutes} min` : t('off')} />
          {league.overtime_enabled && (
            <Row
              label={t('otMode')}
              value={league.overtime_type === 'GOLDEN_GOAL' ? t('goldenGoal') : t('classic')}
            />
          )}
          <Row label={t('penalties')}  value={league.penalties_enabled ? t('enabled') : t('off')} />
        </div>

        {onKickOff ? (
          <button
            onClick={onKickOff}
            className="w-full rounded-xl bg-emerald-600 py-7 text-3xl font-black text-white transition-all active:scale-[0.97] active:bg-emerald-700"
          >
            ⚽  {t('kickOff')}
          </button>
        ) : accessGate}
      </div>
    </div>
  )
}

function FinalScreen({
  homeTeam, awayTeam, homeScore, awayScore, goals,
  homePlayers, awayPlayers, victoryCondition,
  leagueId, nextMatchId, nextMatchLoading,
  isManager, onOpenOverride,
}: {
  homeTeam:         Team
  awayTeam:         Team
  homeScore:        number
  awayScore:        number
  goals:            RecordedGoal[]
  homePlayers:      Player[]
  awayPlayers:      Player[]
  victoryCondition: Enums<'victory_condition'> | null
  leagueId:         string
  nextMatchId:      string | null
  nextMatchLoading: boolean
  isManager:        boolean
  onOpenOverride:   () => void
}) {
  const t = useTranslations('match')

  const vcLabel =
    victoryCondition === 'OVERTIME'  ? t('afterExtraTime')  :
    victoryCondition === 'PENALTIES' ? t('wonOnPenalties')  : null

  return (
    <div className="flex flex-1 flex-col bg-zinc-950 px-4 py-8 gap-6">
      <h1 className="text-center text-2xl font-black text-white">{t('fullTime')}</h1>

      <div className="flex items-center justify-center gap-6">
        <TeamPill team={homeTeam} />
        <div className="flex items-center gap-3">
          <span className="text-6xl font-black tabular-nums text-white">{homeScore}</span>
          <span className="text-4xl text-zinc-600">–</span>
          <span className="text-6xl font-black tabular-nums text-white">{awayScore}</span>
        </div>
        <TeamPill team={awayTeam} />
      </div>

      {vcLabel && (
        <p className="text-center text-sm font-semibold text-amber-400">{vcLabel}</p>
      )}

      {nextMatchLoading ? (
        <p className="text-center text-sm text-zinc-500">{t('wcCreatingNext')}</p>
      ) : nextMatchId ? (
        <Link
          href={`/match/${nextMatchId}`}
          className="block w-full rounded-xl bg-emerald-600 py-5 text-center text-xl font-black text-white transition-all active:scale-[0.97] active:bg-emerald-700"
        >
          {t('nextGame')} →
        </Link>
      ) : (
        <Link
          href={`/league/${leagueId}`}
          className="block w-full rounded-xl bg-zinc-700 py-5 text-center text-xl font-black text-white transition-all active:scale-[0.97] active:bg-zinc-600"
        >
          {t('endTournament')}
        </Link>
      )}

      {isManager && (
        <button
          onClick={onOpenOverride}
          className="w-full rounded-xl border border-zinc-700 py-3 text-sm font-bold text-zinc-500 transition-all hover:border-amber-700/60 hover:bg-amber-950/20 hover:text-amber-400 active:scale-[0.98]"
        >
          {t('manualFix')}
        </button>
      )}

      {goals.length > 0 ? (
        <GoalLog
          goals={goals}
          homeTeam={homeTeam}
          awayTeam={awayTeam}
          homePlayers={homePlayers}
          awayPlayers={awayPlayers}
        />
      ) : (
        <p className="text-center text-sm italic text-zinc-600">{t('noGoals')}</p>
      )}
    </div>
  )
}

function GoalLog({
  goals, homeTeam, awayTeam, homePlayers, awayPlayers, onRemove,
}: {
  goals:       RecordedGoal[]
  homeTeam:    Team
  awayTeam:    Team
  homePlayers: Player[]
  awayPlayers: Player[]
  // Live game only: lets whoever runs it undo a wrong goal.
  onRemove?:   (goalId: string) => Promise<void>
}) {
  const t          = useTranslations('match')
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [removing,  setRemoving]  = useState(false)
  const allPlayers = [...homePlayers, ...awayPlayers]

  const playerName = (id: string | null) =>
    id ? (allPlayers.find(p => p.id === id)?.full_name ?? '?') : null

  const teamFor = (id: string) => id === homeTeam.id ? homeTeam : awayTeam

  return (
    <div className="rounded-xl bg-zinc-900 p-4">
      <h3 className="mb-3 text-xs font-bold uppercase tracking-tight text-zinc-500">{t('goalLog')}</h3>
      <ul className="space-y-2">
        {goals.map(g => {
          const team = teamFor(g.scoringTeamId)
          const scorer = g.isOwnGoal ? `OG (${team.name})` : (playerName(g.scorerId) ?? team.name)
          return (
            <li key={g.id} className="flex items-baseline gap-2">
              <span className="text-base leading-none">⚽</span>
              <span className="shrink-0 font-black tabular-nums text-amber-400">
                {g.minute}&apos;
              </span>
              <span className="text-zinc-400">—</span>
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                {team.color && (
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: team.color }}
                  />
                )}
                <span className="truncate text-sm font-semibold text-white">{scorer}</span>
              </div>
              {g.assistId && (
                <span className="shrink-0 text-xs text-zinc-400">
                  ▶ {playerName(g.assistId)}
                </span>
              )}
              {onRemove && (
                confirmId === g.id ? (
                  <button
                    onClick={async () => {
                      setRemoving(true)
                      await onRemove(g.id)
                      setRemoving(false)
                      setConfirmId(null)
                    }}
                    disabled={removing}
                    className="shrink-0 rounded-md bg-rose-700 px-2 py-0.5 text-xs font-bold text-white disabled:opacity-50"
                  >
                    {removing ? '…' : t('removeGoalConfirm')}
                  </button>
                ) : (
                  <button
                    onClick={() => setConfirmId(g.id)}
                    aria-label={t('removeGoal')}
                    className="shrink-0 px-1.5 text-sm font-bold text-zinc-600 hover:text-rose-400"
                  >
                    ✕
                  </button>
                )
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

// ── Shared micro-components ───────────────────────────────────────────────────

function TeamPill({ team }: { team: Team }) {
  return (
    <div className="flex flex-1 flex-col items-center gap-1.5 min-w-0">
      {team.color && (
        <span
          className="h-5 w-5 rounded-full border-2 border-white/20"
          style={{ backgroundColor: team.color }}
        />
      )}
      <span className="truncate text-center text-sm font-black text-white">{team.name}</span>
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-zinc-500">{label}</span>
      <span className="font-semibold text-white">{value}</span>
    </div>
  )
}

// ── Phase persistence (per device, per match) ─────────────────────────────────

function phaseKey(matchId: string) { return `fl_phase_${matchId}` }

function readPhase(matchId: string): Phase {
  try {
    const v = localStorage.getItem(phaseKey(matchId))
    return v === 'overtime' || v === 'penalties' ? v : 'regulation'
  } catch {
    return 'regulation'
  }
}

function writePhase(matchId: string, p: Phase) {
  try { localStorage.setItem(phaseKey(matchId), p) } catch { /* storage blocked */ }
}
