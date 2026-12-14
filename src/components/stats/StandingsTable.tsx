'use client'

import { useTranslations } from 'next-intl'
import type { StandingRow } from '@/lib/stats'

// Team table for one night. Points come from the league's own settings.
export function StandingsTable({ rows }: { rows: StandingRow[] }) {
  const t = useTranslations('standings')

  if (rows.length === 0) {
    return <p className="py-6 text-center text-sm text-zinc-500">{t('noMatches')}</p>
  }

  return (
    <div className="overflow-x-auto rounded-xl bg-zinc-900">
      <table className="w-full text-sm tabular-nums">
        <thead>
          <tr className="border-b border-zinc-700 text-[10px] uppercase tracking-wider text-zinc-400">
            <th className="px-3 py-3 text-start">#</th>
            <th className="px-3 py-3 text-start">{t('colTeam')}</th>
            <th className="px-2 py-3 text-center">{t('colGP')}</th>
            <th className="px-2 py-3 text-center">{t('colW')}</th>
            <th className="px-2 py-3 text-center">{t('colD')}</th>
            <th className="px-2 py-3 text-center">{t('colL')}</th>
            <th className="hidden px-2 py-3 text-center sm:table-cell">{t('colGF')}</th>
            <th className="hidden px-2 py-3 text-center sm:table-cell">{t('colGA')}</th>
            <th className="px-2 py-3 text-center">{t('colGD')}</th>
            <th className="px-2 py-3 text-center font-black text-white">{t('colPts')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr
              key={row.team.id}
              className={`border-b border-zinc-700/50 last:border-0 ${i === 0 ? 'bg-emerald-900/20' : ''}`}
            >
              <td className="px-3 py-3 text-zinc-500">{i + 1}</td>
              <td className="px-3 py-3">
                <div className="flex items-center gap-2">
                  {row.team.color && (
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: row.team.color }} />
                  )}
                  <span className="whitespace-nowrap font-bold text-white">{row.team.name}</span>
                </div>
              </td>
              <td className="px-2 py-3 text-center text-zinc-300">{row.gp}</td>
              <td className="px-2 py-3 text-center text-emerald-400">{row.w}</td>
              <td className="px-2 py-3 text-center text-zinc-400">{row.d}</td>
              <td className="px-2 py-3 text-center text-red-400">{row.l}</td>
              <td className="hidden px-2 py-3 text-center text-zinc-300 sm:table-cell">{row.gf}</td>
              <td className="hidden px-2 py-3 text-center text-zinc-300 sm:table-cell">{row.ga}</td>
              <td className={`px-2 py-3 text-center font-semibold ${
                row.gd > 0 ? 'text-emerald-400' : row.gd < 0 ? 'text-red-400' : 'text-zinc-400'
              }`}>
                {row.gd > 0 ? `+${row.gd}` : row.gd}
              </td>
              <td className="px-2 py-3 text-center text-base font-black text-white">{row.pts}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
