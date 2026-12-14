'use client'

import { useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import { rankPlayers, type PlayerStat, type RankedPlayer, type StatKey } from '@/lib/stats'

interface Props {
  stats: PlayerStat[]
  // 'season' ranks Win% only for players with 3+ nights; 'night' needs 3+ games.
  scope: 'season' | 'night'
}

const VISIBLE_ROWS = 15
const MIN_FOR_RATE = 3

// Columns always shown; the sorted stat gets its own column if it isn't one.
const FIXED_COLS: StatKey[] = ['w', 'goals', 'assists']

export function PlayerLeaderboard({ stats, scope }: Props) {
  const t = useTranslations('stats')
  const [sortKey, setSortKey] = useState<StatKey>('goals')
  const [showAll, setShowAll] = useState(false)

  const sortKeys: StatKey[] = scope === 'season'
    ? ['goals', 'assists', 'ga', 'w', 'winPct', 'nights']
    : ['goals', 'assists', 'ga', 'w', 'winPct']

  const qualifies = (s: PlayerStat) =>
    scope === 'season' ? s.nights >= MIN_FOR_RATE : s.gp >= MIN_FOR_RATE

  const { ranked, unranked } = useMemo(() => {
    if (sortKey !== 'winPct') return { ranked: rankPlayers(stats, sortKey), unranked: [] as PlayerStat[] }
    return {
      ranked:   rankPlayers(stats.filter(qualifies), 'winPct'),
      unranked: stats.filter(s => !qualifies(s) && s.gp > 0),
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stats, sortKey, scope])

  const leaders = useMemo(() => ({
    goals:   rankPlayers(stats, 'goals'),
    assists: rankPlayers(stats, 'assists'),
    w:       rankPlayers(stats, 'w'),
  }), [stats])

  if (stats.length === 0) {
    return <p className="py-10 text-center text-sm text-zinc-500">{t('noStats')}</p>
  }

  const extraCol = FIXED_COLS.includes(sortKey) ? null : sortKey
  const rows = showAll ? ranked : ranked.slice(0, VISIBLE_ROWS)
  const noGoalsLogged = leaders.goals.length === 0

  return (
    <div className="space-y-4">
      {/* Leader cards — #1 in each category */}
      <div className="grid grid-cols-3 gap-2">
        <LeaderCard icon="⚽" label={t('leaderGoals')}   top={leaders.goals} />
        <LeaderCard icon="🎯" label={t('leaderAssists')} top={leaders.assists} />
        <LeaderCard icon="👑" label={t('leaderWins')}    top={leaders.w} />
      </div>

      {noGoalsLogged && (
        <p className="text-center text-xs text-zinc-500">{t('noGoalsHint')}</p>
      )}

      {/* Sort chips */}
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
        {sortKeys.map(k => (
          <button
            key={k}
            onClick={() => { setSortKey(k); setShowAll(false) }}
            className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-bold transition-colors ${
              sortKey === k
                ? 'bg-amber-500 text-zinc-950'
                : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
            }`}
          >
            {t(`sort_${k}`)}
          </button>
        ))}
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-xl bg-zinc-900">
        <table className="w-full table-fixed text-sm tabular-nums">
          <thead>
            <tr className="border-b border-zinc-700 text-[10px] uppercase tracking-wider text-zinc-400">
              <th className="w-9 px-2 py-2.5 text-start">#</th>
              <th className="px-2 py-2.5 text-start">{t('colPlayer')}</th>
              <th className="w-10 px-1 py-2.5 text-center">{t('col_gp')}</th>
              {FIXED_COLS.map(k => (
                <th key={k} className={`w-10 px-1 py-2.5 text-center ${sortKey === k ? 'text-amber-400' : ''}`}>
                  {t(`col_${k}`)}
                </th>
              ))}
              {extraCol && (
                <th className="w-14 px-1 py-2.5 text-center text-amber-400">{t(`col_${extraCol}`)}</th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <Row key={r.stat.player_id} r={r} sortKey={sortKey} extraCol={extraCol} />
            ))}
          </tbody>
        </table>

        {ranked.length > VISIBLE_ROWS && (
          <button
            onClick={() => setShowAll(v => !v)}
            className="w-full border-t border-zinc-800 py-2.5 text-xs font-bold text-zinc-400 hover:text-white"
          >
            {showAll ? t('showLess') : t('showAll', { count: ranked.length })}
          </button>
        )}
      </div>

      {unranked.length > 0 && (
        <p className="text-center text-xs text-zinc-500">
          {t('notEnough', { count: unranked.length, min: MIN_FOR_RATE })}
        </p>
      )}
    </div>
  )
}

function formatValue(key: StatKey, r: RankedPlayer): string {
  if (key === 'winPct') return `${Math.round(r.value * 100)}%`
  return String(r.value)
}

function Row({ r, sortKey, extraCol }: { r: RankedPlayer; sortKey: StatKey; extraCol: StatKey | null }) {
  const s = r.stat
  const cell = (k: StatKey, v: number) => (
    <td key={k} className={`px-1 py-2.5 text-center ${
      sortKey === k ? 'font-black text-amber-400' : 'text-zinc-300'
    }`}>
      {v}
    </td>
  )
  return (
    <tr className="border-b border-zinc-800/70 last:border-0">
      <td className={`px-2 py-2.5 text-xs font-black ${r.rank === 1 ? 'text-amber-400' : 'text-zinc-500'}`}>
        {r.tied ? `=${r.rank}` : r.rank}
      </td>
      <td className="truncate px-2 py-2.5 font-bold text-white">{s.full_name}</td>
      <td className="px-1 py-2.5 text-center text-zinc-400">{s.gp}</td>
      {cell('w', s.w)}
      {cell('goals', s.goals)}
      {cell('assists', s.assists)}
      {extraCol && (
        <td className="px-1 py-2.5 text-center font-black text-amber-400">{formatValue(extraCol, r)}</td>
      )}
    </tr>
  )
}

function LeaderCard({ icon, label, top }: { icon: string; label: string; top: RankedPlayer[] }) {
  const t = useTranslations('stats')
  const firsts = top.filter(r => r.rank === 1)
  const leader = firsts[0]
  return (
    <div className="min-w-0 rounded-xl bg-zinc-900 p-3 text-center">
      <p className="text-lg leading-none">{icon}</p>
      <p className="mt-1 truncate text-[10px] font-bold uppercase tracking-wide text-zinc-500">{label}</p>
      {leader ? (
        <>
          <p className="mt-1.5 truncate text-sm font-black text-white">
            {leader.stat.full_name}
            {firsts.length > 1 && (
              <span className="ms-1 text-xs font-bold text-zinc-500">{t('tiedWith', { count: firsts.length - 1 })}</span>
            )}
          </p>
          <p className="text-lg font-black tabular-nums text-amber-400">{leader.value}</p>
        </>
      ) : (
        <p className="mt-2 text-sm text-zinc-600">—</p>
      )}
    </div>
  )
}
