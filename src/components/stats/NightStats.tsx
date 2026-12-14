'use client'

import { useEffect, useMemo, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { createClient } from '@/lib/supabase/client'
import { openWhatsApp } from '@/lib/whatsapp'
import {
  buildNightSummary, loadLeagueConfig, loadNight, rankPlayers, topN,
  type LeagueStatsConfig, type NightData, type RankedPlayer,
} from '@/lib/stats'
import { StandingsTable } from './StandingsTable'
import { PlayerLeaderboard } from './PlayerLeaderboard'

type TournamentRef = NightData['tournament']

// Loads one night's numbers and builds the WhatsApp summary up front, so the
// Post tap opens WhatsApp straight away (phones block window.open after an await).
export function useNightSummary(leagueId: string, tournament: TournamentRef | null) {
  const locale  = useLocale()
  const t       = useTranslations('summary')
  const tColors = useTranslations('colors')
  const supabase = useMemo(() => createClient(), [])

  const [league, setLeague] = useState<LeagueStatsConfig | null>(null)
  const [night,  setNight]  = useState<NightData | null>(null)
  const [loading, setLoading] = useState(true)

  const tournamentId = tournament?.id
  useEffect(() => {
    if (!tournament) return
    let cancelled = false
    void (async () => {
      setLoading(true)
      const cfg = await loadLeagueConfig(supabase, leagueId)
      if (cancelled || !cfg) { setLoading(false); return }
      const data = await loadNight(supabase, cfg, tournament)
      if (cancelled) return
      setLeague(cfg)
      setNight(data)
      setLoading(false)
    })()
    return () => { cancelled = true }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leagueId, tournamentId, supabase])

  const text = useMemo(() => {
    if (!league || !night) return null
    return buildNightSummary({
      leagueName:   league.name,
      night,
      locale,
      standingsUrl: `${window.location.origin}/${locale}/league/${leagueId}/standings`,
      t:       (k, v) => t(k, v),
      tColors: (k, v) => tColors(k, v),
    })
  }, [league, night, locale, leagueId, t, tColors])

  return { league, night, text, loading }
}

// "📤 Post on WhatsApp" with a small "Copy text" link underneath.
export function PostSummaryButtons({ text }: { text: string | null }) {
  const t = useTranslations('stats')
  const [copied, setCopied] = useState(false)
  return (
    <div className="space-y-1.5">
      <button
        onClick={() => { if (text) openWhatsApp(text) }}
        disabled={!text}
        className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 py-3 text-sm font-black text-white transition-colors hover:bg-emerald-500 active:scale-[0.98] disabled:opacity-50"
      >
        {t('postWhatsApp')}
      </button>
      <button
        onClick={() => {
          if (!text) return
          void navigator.clipboard.writeText(text).then(() => setCopied(true))
        }}
        disabled={!text}
        className="w-full py-1 text-xs font-semibold text-zinc-500 hover:text-zinc-300 disabled:opacity-50"
      >
        {copied ? t('copied') : t('copyText')}
      </button>
    </div>
  )
}

// Full stats for one night: champion, team table, top 3s, highlights and
// the player table. Used in History.
export function NightStats({ leagueId, tournament }: { leagueId: string; tournament: TournamentRef }) {
  const tCommon = useTranslations('common')
  const { night, text, loading } = useNightSummary(leagueId, tournament)

  if (loading) return <p className="py-4 text-center text-sm text-zinc-500">{tCommon('loading')}</p>
  if (!night)  return null

  return (
    <div className="space-y-4">
      <NightSummaryBody night={night} />
      <PlayerLeaderboard stats={night.players} scope="night" />
      <PostSummaryButtons text={text} />
    </div>
  )
}

// Champion banner, team table, top-3 lists and fun facts.
export function NightSummaryBody({ night }: { night: NightData }) {
  const t    = useTranslations('stats')
  const tSum = useTranslations('summary')
  const champ = night.standings[0]
  const scorers = topN(rankPlayers(night.players, 'goals'), 3)
  const assists = topN(rankPlayers(night.players, 'assists'), 3)
  const f = night.facts

  return (
    <div className="space-y-4">
      {champ && (
        <div className="flex items-center gap-3 rounded-xl bg-amber-500/10 px-4 py-3 ring-1 ring-amber-500/30">
          <span className="text-2xl">👑</span>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-bold uppercase tracking-wide text-amber-400/80">{tSum('champions')}</p>
            <p className="flex items-center gap-2 truncate text-lg font-black text-white">
              {champ.team.color && (
                <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: champ.team.color }} />
              )}
              {champ.team.name}
            </p>
          </div>
          <span className="shrink-0 text-sm font-black text-amber-400">{tSum('pts', { count: champ.pts })}</span>
        </div>
      )}

      <StandingsTable rows={night.standings} />

      {(scorers.length > 0 || assists.length > 0) && (
        <div className="grid grid-cols-2 gap-2">
          <Podium title={`⚽ ${tSum('topScorer')}`} rows={scorers} />
          <Podium title={`🎯 ${tSum('topAssister')}`} rows={assists} />
        </div>
      )}

      {(f.longestRun || f.biggestWin || f.goldenGoals > 0 || night.fun.braces.length > 0) && (
        <ul className="space-y-1 rounded-xl bg-zinc-900 px-4 py-3 text-sm text-zinc-300">
          <li className="pb-1 text-[10px] font-bold uppercase tracking-wide text-zinc-500">{t('highlights')}</li>
          {f.longestRun && <li>🔥 {tSum('factRun', { team: f.longestRun.team.name, count: f.longestRun.count })}</li>}
          {f.biggestWin && (
            <li>💥 {tSum('factBiggest', { winner: f.biggestWin.winner.name, loser: f.biggestWin.loser.name, margin: f.biggestWin.margin })}</li>
          )}
          {f.goldenGoals > 0 && <li>⚡ {tSum('factGolden', { count: f.goldenGoals })}</li>}
          {night.fun.goldenGoalKing.length > 0 && (
            <li>⚡ {tSum('goldenGoalBy', { names: night.fun.goldenGoalKing.map(r => r.name).join(', ') })}</li>
          )}
          {night.fun.braces.length > 0 && (
            <li>✌️ {tSum('braceBy', { names: night.fun.braces.map(r => r.name).join(', ') })}</li>
          )}
        </ul>
      )}
    </div>
  )
}

const MEDALS = ['🥇', '🥈', '🥉']

function Podium({ title, rows }: { title: string; rows: RankedPlayer[] }) {
  return (
    <div className="min-w-0 rounded-xl bg-zinc-900 p-3">
      <p className="mb-2 truncate text-xs font-black text-white">{title}</p>
      {rows.length === 0 ? (
        <p className="text-xs text-zinc-600">—</p>
      ) : (
        <ol className="space-y-1.5">
          {rows.map(r => (
            <li key={r.stat.player_id} className="flex items-center gap-1.5 text-sm">
              <span className="shrink-0">{MEDALS[r.rank - 1] ?? '▫️'}</span>
              <span className="min-w-0 flex-1 truncate font-semibold text-zinc-200">{r.stat.full_name}</span>
              <span className="shrink-0 font-black tabular-nums text-amber-400">{r.value}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
