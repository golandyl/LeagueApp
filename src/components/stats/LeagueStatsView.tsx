'use client'

import { useEffect, useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import { createClient } from '@/lib/supabase/client'
import {
  latestPlayedTournament, loadLeagueConfig, loadNight, loadPlayerStats, pointsKeyValues,
  type LeagueStatsConfig, type NightData, type PlayerStat,
} from '@/lib/stats'
import { computeFunStats, loadFunData, type FunStats } from '@/lib/fun-stats'
import { PlayerLeaderboard } from './PlayerLeaderboard'
import { BigNumbers, FunAwards } from './FunStatsPanel'
import { NightSummaryBody } from './NightStats'

type Scope = 'season' | 'night'

// Season (every night summed) vs. the last night played. Shared by the
// manager Stats tab and the public standings page.
export function LeagueStatsView({ leagueId }: { leagueId: string }) {
  const t       = useTranslations('stats')
  const tCommon = useTranslations('common')
  const supabase = useMemo(() => createClient(), [])

  const [scope,   setScope]   = useState<Scope>('season')
  const [loading, setLoading] = useState(true)
  const [league,  setLeague]  = useState<LeagueStatsConfig | null>(null)
  const [season,  setSeason]  = useState<PlayerStat[]>([])
  const [night,   setNight]   = useState<NightData | null>(null)
  const [fun,     setFun]     = useState<FunStats | null>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      setLoading(true)
      const [cfg, seasonStats, last, funData] = await Promise.all([
        loadLeagueConfig(supabase, leagueId),
        loadPlayerStats(supabase, leagueId, null),
        latestPlayedTournament(supabase, leagueId),
        loadFunData(supabase, leagueId),
      ])
      const nightData = cfg && last ? await loadNight(supabase, cfg, last) : null
      if (cancelled) return
      setLeague(cfg)
      setSeason(seasonStats)
      setNight(nightData)
      setFun(computeFunStats(funData))
      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [leagueId, supabase])

  if (loading) return <p className="py-12 text-center text-sm text-zinc-500">{tCommon('loading')}</p>
  if (!league || (season.length === 0 && !night)) {
    return <p className="py-12 text-center text-sm text-zinc-500">{t('noStats')}</p>
  }

  const nightDate = night
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(night.tournament.created_at))
    : null

  return (
    <div className="space-y-5">
      {/* Season | Last night */}
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-zinc-900 p-1">
        {(['season', 'night'] as const).map(s => (
          <button
            key={s}
            onClick={() => setScope(s)}
            disabled={s === 'night' && !night}
            className={`rounded-lg py-2 text-sm font-black transition-colors disabled:opacity-40 ${
              scope === s ? 'bg-zinc-700 text-white' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {s === 'season' ? t('season') : t('lastNight')}
          </button>
        ))}
      </div>

      {scope === 'season' ? (
        <>
          <p className="text-xs text-zinc-500">{t('seasonHint')}</p>
          {fun && <BigNumbers fun={fun} />}
          <PlayerLeaderboard stats={season} scope="season" />
          {fun && <FunAwards fun={fun} />}
        </>
      ) : night && (
        <>
          <p className="text-xs font-bold text-zinc-500">{night.tournament.name} · {nightDate}</p>
          <NightSummaryBody night={night} />
          <PlayerLeaderboard stats={night.players} scope="night" />
          <p className="text-center text-xs text-zinc-600">{t('pointsKey', pointsKeyValues(league))}</p>
        </>
      )}
    </div>
  )
}
