'use client'

import { useState, useEffect, useMemo } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from '@/i18n/navigation'
import { createClient } from '@/lib/supabase/client'
import { TeamsPanel } from './TeamsPanel'
import { NightStats } from '@/components/stats/NightStats'
import { PeriodRecap } from '@/components/stats/PeriodRecap'
import type { Tables } from '@/types/database'

type Tournament = Tables<'tournaments'>
type Team       = Tables<'teams'>
type Match      = Tables<'matches'>
type Player     = Tables<'players'>
type MatchEvent = Tables<'match_events'>

interface TournamentWithCount extends Tournament {
  teamCount: number
}

interface ArchiveDetails {
  teams:       Team[]
  teamPlayers: { player_id: string; team_id: string }[]
  matches:     Match[]
  events:      MatchEvent[]
}

interface Props {
  leagueId: string
  players:  Player[]
}

export function HistoryPanel({ leagueId, players }: Props) {
  const t = useTranslations('dashboard')
  const tCommon = useTranslations('common')
  const [tournaments, setTournaments] = useState<TournamentWithCount[]>([])
  const [loading,     setLoading]     = useState(true)

  useEffect(() => {
    let cancelled = false
    async function load() {
      const supabase = createClient()
      const { data: tours } = await supabase
        .from('tournaments')
        .select('*')
        .eq('league_id', leagueId)
        .eq('status', 'completed')
        .order('created_at', { ascending: false })

      if (cancelled) return

      if (!tours || tours.length === 0) {
        setLoading(false)
        return
      }

      const ids = tours.map(t => t.id)
      const { data: teamRows } = await supabase
        .from('teams')
        .select('tournament_id')
        .in('tournament_id', ids)

      if (cancelled) return

      const countMap = new Map<string, number>()
      for (const row of teamRows ?? []) {
        countMap.set(row.tournament_id, (countMap.get(row.tournament_id) ?? 0) + 1)
      }

      setTournaments(tours.map(t => ({ ...t, teamCount: countMap.get(t.id) ?? 0 })))
      setLoading(false)
    }
    load()
    return () => { cancelled = true }
  }, [leagueId])

  if (loading) {
    return (
      <p className="py-8 text-center text-sm text-slate-500">{tCommon('loading')}</p>
    )
  }

  return (
    <div className="space-y-4">
      <h2 className="text-xs font-black uppercase tracking-widest text-slate-400">
        {t('archiveTitle')}
      </h2>
      {tournaments.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-500">{t('noHistory')}</p>
      ) : (
        groupByYearMonth(tournaments).map((y, yi) => (
          <PeriodGroup
            key={y.year}
            level="year"
            leagueId={leagueId}
            from={new Date(y.year, 0, 1)}
            to={new Date(y.year + 1, 0, 1)}
            nights={y.months.reduce((n, m) => n + m.tournaments.length, 0)}
            defaultOpen={yi === 0}
          >
            {y.months.map((m, mi) => (
              <PeriodGroup
                key={m.month}
                level="month"
                leagueId={leagueId}
                from={new Date(y.year, m.month, 1)}
                to={new Date(y.year, m.month + 1, 1)}
                nights={m.tournaments.length}
                defaultOpen={yi === 0 && mi === 0}
              >
                {m.tournaments.map(tour => (
                  <ArchiveCard
                    key={tour.id}
                    tournament={tour}
                    players={players}
                    onDeleted={() => setTournaments(prev => prev.filter(t => t.id !== tour.id))}
                  />
                ))}
              </PeriodGroup>
            ))}
          </PeriodGroup>
        ))
      )}
    </div>
  )
}

// Newest first: years, then months, then nights (the list is already sorted
// newest first). Months are 0-based, in the viewer's time zone.
function groupByYearMonth(tours: TournamentWithCount[]) {
  const years: { year: number; months: { month: number; tournaments: TournamentWithCount[] }[] }[] = []
  for (const tour of tours) {
    const d = new Date(tour.created_at)
    const year = d.getFullYear(), month = d.getMonth()
    let y = years.find(g => g.year === year)
    if (!y) { y = { year, months: [] }; years.push(y) }
    let m = y.months.find(g => g.month === month)
    if (!m) { m = { month, tournaments: [] }; y.months.push(m) }
    m.tournaments.push(tour)
  }
  return years
}

// A collapsible year or month with a recap button.
function PeriodGroup({
  level, leagueId, from, to, nights, defaultOpen, children,
}: {
  level:       'year' | 'month'
  leagueId:    string
  from:        Date
  to:          Date
  nights:      number
  defaultOpen: boolean
  children:    React.ReactNode
}) {
  const t      = useTranslations('recap')
  const locale = useLocale()
  const [open,      setOpen]      = useState(defaultOpen)
  const [showRecap, setShowRecap] = useState(false)

  const label = level === 'year'
    ? String(from.getFullYear())
    : new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(from)

  return (
    <section className={level === 'year' ? 'space-y-3' : 'space-y-2.5 ps-1'}>
      <div className="flex items-center gap-2">
        <button
          onClick={() => setOpen(o => !o)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2 text-start"
        >
          <span className={`text-xs text-slate-500 transition-transform ${open ? 'rotate-90' : 'rtl:rotate-180'}`}>›</span>
          <span className={level === 'year'
            ? 'text-xl font-black text-white'
            : 'text-sm font-black text-slate-200'}>
            {label}
          </span>
          <span className="text-xs text-slate-500">· {t('nightsCount', { count: nights })}</span>
        </button>
        <button
          onClick={() => { setShowRecap(r => !r); setOpen(true) }}
          className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-bold transition-colors ${
            showRecap ? 'bg-amber-500 text-zinc-950' : 'bg-slate-700 text-slate-200 hover:bg-slate-600'
          }`}
        >
          📊 {level === 'year' ? t('yearlyRecap') : t('monthlyRecap')}
        </button>
      </div>

      {showRecap && (
        <PeriodRecap leagueId={leagueId} from={from} to={to} periodLabel={label} nights={nights} />
      )}

      {open && <div className="space-y-3">{children}</div>}
    </section>
  )
}

function ArchiveCard({
  tournament,
  players,
  onDeleted,
}: {
  tournament: TournamentWithCount
  players:    Player[]
  onDeleted:  () => void
}) {
  const t       = useTranslations('dashboard')
  const tCommon = useTranslations('common')
  const router  = useRouter()
  const supabase = useMemo(() => createClient(), [])

  const [expanded,         setExpanded]         = useState(false)
  const [details,          setDetails]          = useState<ArchiveDetails | null>(null)
  const [loading,          setLoading]          = useState(false)
  const [error,            setError]            = useState<string | null>(null)
  const [deleteConfirming, setDeleteConfirming] = useState(false)
  const [deleting,         setDeleting]         = useState(false)
  const [deleteError,      setDeleteError]      = useState<string | null>(null)

  async function handleToggle() {
    if (expanded) { setExpanded(false); return }
    setExpanded(true)
    if (details) return

    setLoading(true)
    const [
      { data: teams, error: teamsErr },
      { data: tp },
      { data: matches },
    ] = await Promise.all([
      supabase.from('teams').select('*').eq('tournament_id', tournament.id),
      supabase.from('team_players').select('player_id, team_id').eq('tournament_id', tournament.id),
      supabase.from('matches').select('*').eq('tournament_id', tournament.id).order('created_at'),
    ])
    setLoading(false)

    if (teamsErr || !teams) {
      setError(t('archiveLoadError'))
      return
    }
    const matchIds = (matches ?? []).map(m => m.id)
    const { data: events } = matchIds.length > 0
      ? await supabase.from('match_events').select('*').in('match_id', matchIds).order('minute')
      : { data: [] as MatchEvent[] }
    setDetails({ teams, teamPlayers: tp ?? [], matches: matches ?? [], events: events ?? [] })
  }

  async function handleDelete() {
    setDeleting(true)
    setDeleteError(null)
    const { error: rpcErr } = await supabase.rpc('admin_delete_tournament', {
      p_tournament_id: tournament.id,
    })
    if (rpcErr) {
      setDeleteError(rpcErr.message)
      setDeleting(false)
      return
    }
    onDeleted()
    router.refresh()
  }

  const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(
    new Date(tournament.created_at),
  )

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-700/60 bg-slate-800">
      <button
        onClick={handleToggle}
        className="flex w-full items-center gap-3 px-4 py-4 text-start transition-colors hover:bg-slate-700/30"
      >
        <div className="min-w-0 flex-1">
          <p className="font-bold text-white">{tournament.name}</p>
          <p className="mt-0.5 text-xs text-slate-400">
            {date} · {t('teamsCount', { count: tournament.teamCount })}
          </p>
        </div>
        <svg
          className={[
            'h-4 w-4 shrink-0 text-slate-500 transition-transform',
            expanded ? 'rotate-90' : 'rtl:rotate-180',
          ].join(' ')}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          aria-hidden="true"
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 18l6-6-6-6" />
        </svg>
      </button>

      {expanded && (
        <div className="border-t border-slate-700/60 px-4 pb-5 pt-4 space-y-6">
          {loading && (
            <p className="py-4 text-center text-sm text-slate-500">{tCommon('loading')}</p>
          )}
          {error && (
            <p className="text-sm font-medium text-rose-400">{error}</p>
          )}
          {details && (
            <>
              <section className="space-y-3">
                <h3 className="text-xs font-black uppercase tracking-widest text-slate-400">
                  {t('archiveNightStats')}
                </h3>
                <NightStats leagueId={tournament.league_id} tournament={tournament} />
              </section>

              <section className="space-y-3">
                <h3 className="text-xs font-black uppercase tracking-widest text-slate-400">
                  {t('archiveRosters')}
                </h3>
                <TeamsPanel
                  tournament={tournament}
                  teams={details.teams}
                  players={players}
                  teamPlayers={details.teamPlayers}
                  readOnly
                />
              </section>

              <section className="space-y-3">
                <h3 className="text-xs font-black uppercase tracking-widest text-slate-400">
                  {t('archiveMatchResults')}
                </h3>
                <ArchiveMatchList matches={details.matches} teams={details.teams} events={details.events} players={players} />
              </section>

              {/* ── Delete tournament ──────────────────────────────────────── */}
              <section className="border-t border-slate-700/40 pt-4">
                {!deleteConfirming ? (
                  <button
                    onClick={() => { setDeleteConfirming(true); setDeleteError(null) }}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-900/50 py-2.5 text-sm font-bold text-rose-500 transition-all hover:bg-rose-950/30 hover:text-rose-400 active:scale-[0.98]"
                  >
                    <TrashIcon />
                    {t('deleteTournament')}
                  </button>
                ) : (
                  <div className="rounded-xl border border-rose-900/50 bg-rose-950/20 p-4 space-y-3">
                    <p className="text-sm leading-snug text-zinc-300">
                      {t('deleteTournamentDesc')}
                    </p>
                    {deleteError && (
                      <p className="text-xs font-medium text-rose-400">{deleteError}</p>
                    )}
                    <div className="flex gap-2">
                      <button
                        onClick={() => { setDeleteConfirming(false); setDeleteError(null) }}
                        disabled={deleting}
                        className="flex-1 rounded-lg bg-zinc-800 py-2.5 text-sm font-bold text-zinc-300 transition-colors hover:bg-zinc-700 disabled:opacity-50"
                      >
                        {tCommon('cancel')}
                      </button>
                      <button
                        onClick={handleDelete}
                        disabled={deleting}
                        className="flex-1 rounded-lg bg-rose-700 py-2.5 text-sm font-bold text-white transition-colors hover:bg-rose-600 disabled:opacity-40"
                      >
                        {deleting ? t('finishing') : t('deleteTournamentConfirm')}
                      </button>
                    </div>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function ArchiveMatchList({
  matches, teams, events, players,
}: {
  matches: Match[]
  teams:   Team[]
  events:  MatchEvent[]
  players: Player[]
}) {
  const t  = useTranslations('dashboard')
  const tM = useTranslations('match')
  const [openId, setOpenId] = useState<string | null>(null)
  const teamsMap   = new Map(teams.map(t => [t.id, t]))
  const playerName = (id: string | null) =>
    id ? (players.find(p => p.id === id)?.full_name ?? '?') : null

  if (matches.length === 0) {
    return <p className="py-4 text-center text-sm text-slate-500">{t('noMatches')}</p>
  }

  return (
    <div className="space-y-1.5">
      {matches.map((m, i) => {
        const home = teamsMap.get(m.home_team_id)
        const away = teamsMap.get(m.away_team_id)
        const open = openId === m.id
        const mine = events.filter(e => e.match_id === m.id)
        const goals = mine.filter(e => e.event_type === 'goal')
        // Assists are stored as separate rows; pair each with its goal by team + minute.
        const assists = mine.filter(e => e.event_type === 'assist')
        const used = new Set<string>()
        const rows = goals.map(g => {
          const a = assists.find(x => !used.has(x.id) && x.team_id === g.team_id && x.minute === g.minute)
          if (a) used.add(a.id)
          return { goal: g, assistId: a?.player_id ?? null }
        })
        // A penalties win is stored as the drawn score +1, so take that off.
        const expectedGoals = m.home_score == null || m.away_score == null ? null
          : m.home_score + m.away_score - (m.victory_condition === 'PENALTIES' ? 1 : 0)
        const vc =
          m.victory_condition === 'OVERTIME'  ? tM('afterExtraTime') :
          m.victory_condition === 'PENALTIES' ? tM('wonOnPenalties') : null

        return (
          <div key={m.id} className="overflow-hidden rounded-xl bg-slate-700/50">
            <button
              onClick={() => setOpenId(open ? null : m.id)}
              aria-expanded={open}
              className="flex w-full items-center gap-2 px-3 py-2.5 text-start hover:bg-slate-700/80"
            >
              <span className="w-5 shrink-0 text-[10px] font-bold text-slate-500">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate text-sm font-semibold text-white">
                {home?.name ?? t('unknown')}
              </span>
              <span className="shrink-0 text-sm font-black tabular-nums text-white" dir="ltr">
                {m.home_score ?? '–'} – {m.away_score ?? '–'}
              </span>
              <span className="min-w-0 flex-1 truncate text-end text-sm font-semibold text-white">
                {away?.name ?? t('unknown')}
              </span>
              <span className={`shrink-0 text-xs text-slate-500 transition-transform ${open ? 'rotate-90' : 'rtl:rotate-180'}`}>›</span>
            </button>

            {open && (
              <div className="space-y-1.5 border-t border-slate-600/50 px-3 py-2.5">
                {vc && <p className="text-[11px] font-bold text-amber-400">{vc}</p>}
                {expectedGoals !== null && expectedGoals !== rows.length && (
                  <p className="text-[11px] font-bold text-rose-400">
                    ⚠️ {t('goalsMismatch', { logged: rows.length, score: expectedGoals })}
                  </p>
                )}
                {rows.length === 0 ? (
                  <p className="text-xs italic text-slate-500">{tM('noGoals')}</p>
                ) : (
                  <ul className="space-y-1.5">
                    {rows.map(({ goal: g, assistId }) => {
                      const team = teamsMap.get(g.team_id)
                      const isOwn = g.description === 'own_goal'
                      const scorer = isOwn
                        ? `OG (${team?.name ?? ''})`
                        : (playerName(g.player_id) ?? `? (${team?.name ?? ''})`)
                      return (
                        <li key={g.id} className="flex items-center gap-2 text-sm">
                          <span className="w-7 shrink-0 font-black tabular-nums text-amber-400">{g.minute}&apos;</span>
                          {team?.color && (
                            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: team.color }} />
                          )}
                          <span className={`min-w-0 flex-1 truncate font-semibold ${
                            !isOwn && !g.player_id ? 'text-rose-300' : 'text-white'
                          }`}>
                            ⚽ {scorer}
                          </span>
                          {assistId && (
                            <span className="shrink-0 truncate text-xs text-slate-300">🎯 {playerName(assistId)}</span>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

function TrashIcon() {
  return (
    <svg
      className="h-3.5 w-3.5 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      aria-hidden="true"
    >
      <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
    </svg>
  )
}
