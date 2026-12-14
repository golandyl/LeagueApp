'use client'

import { useEffect, useMemo, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { createClient } from '@/lib/supabase/client'
import {
  buildRecapSummary, loadLeagueConfig, loadPlayerStats,
  type LeagueStatsConfig, type PlayerStat,
} from '@/lib/stats'
import { computeFunStats, loadFunData, type FunStats } from '@/lib/fun-stats'
import { PlayerLeaderboard } from './PlayerLeaderboard'
import { BigNumbers, FunAwards } from './FunStatsPanel'
import { PostSummaryButtons } from './NightStats'

interface Props {
  leagueId:    string
  from:        Date
  to:          Date
  periodLabel: string   // e.g. "December 2026" or "2026"
  nights:      number
}

// Monthly / yearly recap: every night in the period added up, with a
// WhatsApp post ready to send.
export function PeriodRecap({ leagueId, from, to, periodLabel, nights }: Props) {
  const locale   = useLocale()
  const t        = useTranslations('recap')
  const tSum     = useTranslations('summary')
  const tCommon  = useTranslations('common')
  const supabase = useMemo(() => createClient(), [])

  const [league,  setLeague]  = useState<LeagueStatsConfig | null>(null)
  const [stats,   setStats]   = useState<PlayerStat[]>([])
  const [fun,     setFun]     = useState<FunStats | null>(null)
  const [loading, setLoading] = useState(true)

  const fromIso = from.toISOString(), toIso = to.toISOString()
  useEffect(() => {
    let cancelled = false
    void (async () => {
      const range = { from: new Date(fromIso), to: new Date(toIso) }
      const [cfg, rows, funData] = await Promise.all([
        loadLeagueConfig(supabase, leagueId),
        loadPlayerStats(supabase, leagueId, null, range),
        loadFunData(supabase, leagueId, { range }),
      ])
      if (cancelled) return
      setLeague(cfg)
      setStats(rows)
      setFun(computeFunStats(funData))
      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [leagueId, fromIso, toIso, supabase])

  const text = useMemo(() => {
    if (!league) return null
    return buildRecapSummary({
      leagueName:   league.name,
      periodLabel,
      nights,
      players:      stats,
      fun,
      standingsUrl: `${window.location.origin}/${locale}/league/${leagueId}/standings`,
      t:    (k, v) => t(k, v),
      tSum: (k, v) => tSum(k, v),
    })
  }, [league, periodLabel, nights, stats, fun, locale, leagueId, t, tSum])

  if (loading) return <p className="py-4 text-center text-sm text-zinc-500">{tCommon('loading')}</p>

  const goals = stats.reduce((n, p) => n + p.goals, 0)

  return (
    <div className="space-y-4 rounded-2xl bg-zinc-950/60 p-3 ring-1 ring-amber-500/20">
      <p className="text-center text-sm font-black text-white">
        📅 {t('title', { period: periodLabel })}
      </p>
      {fun ? <BigNumbers fun={fun} /> : <p className="text-center text-xs text-zinc-400">{t('totals', { nights, goals })}</p>}
      <PlayerLeaderboard stats={stats} scope="season" />
      {fun && <FunAwards fun={fun} />}
      <PostSummaryButtons text={text} />
    </div>
  )
}
