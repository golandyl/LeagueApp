'use client'

import { useState, useEffect, useMemo } from 'react'
import { useTranslations } from 'next-intl'
import { useRouter } from '@/i18n/navigation'
import { createClient } from '@/lib/supabase/client'
import { TeamsPanel } from './TeamsPanel'
import { NightStats } from '@/components/stats/NightStats'
import type { Tables } from '@/types/database'

type Tournament = Tables<'tournaments'>
type Team       = Tables<'teams'>
type Match      = Tables<'matches'>
type Player     = Tables<'players'>

interface TournamentWithCount extends Tournament {
  teamCount: number
}

interface ArchiveDetails {
  teams:       Team[]
  teamPlayers: { player_id: string; team_id: string }[]
  matches:     Match[]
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
        tournaments.map(tour => (
          <ArchiveCard
            key={tour.id}
            tournament={tour}
            players={players}
            onDeleted={() => setTournaments(prev => prev.filter(t => t.id !== tour.id))}
          />
        ))
      )}
    </div>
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
    setDetails({ teams, teamPlayers: tp ?? [], matches: matches ?? [] })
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
                <ArchiveMatchList matches={details.matches} teams={details.teams} />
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

function ArchiveMatchList({ matches, teams }: { matches: Match[]; teams: Team[] }) {
  const t = useTranslations('dashboard')
  const teamsMap = new Map(teams.map(t => [t.id, t]))

  if (matches.length === 0) {
    return <p className="py-4 text-center text-sm text-slate-500">{t('noMatches')}</p>
  }

  return (
    <div className="space-y-1.5">
      {matches.map(m => {
        const home = teamsMap.get(m.home_team_id)
        const away = teamsMap.get(m.away_team_id)
        return (
          <div
            key={m.id}
            className="flex items-center gap-2 rounded-xl bg-slate-700/50 px-3 py-2.5"
          >
            <span className="min-w-0 flex-1 truncate text-sm font-semibold text-white">
              {home?.name ?? t('unknown')}
            </span>
            <span className="shrink-0 text-sm font-black tabular-nums text-white">
              {m.home_score ?? '–'}{' '}–{' '}{m.away_score ?? '–'}
            </span>
            <span className="min-w-0 flex-1 truncate text-end text-sm font-semibold text-white">
              {away?.name ?? t('unknown')}
            </span>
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
