'use client'

import { useLocale, useTranslations } from 'next-intl'
import type { FunStats } from '@/lib/fun-stats'

const MEDALS = ['🥇', '🥈', '🥉']

// Big numbers strip — sits at the top of a period.
export function BigNumbers({ fun }: { fun: FunStats }) {
  const t = useTranslations('fun')
  if (fun.games === 0) return null
  const tiles: [string, string][] = [
    [String(fun.games),                 t('games')],
    [String(fun.goals),                 t('goals')],
    [fun.goalsPerGame.toFixed(1),       t('perGame')],
    [String(fun.goldenGoals),           t('goldenGoals')],
    [String(fun.shootouts),             t('shootouts')],
    [`${Math.round(fun.cleanSheetPct * 100)}%`, t('cleanSheets')],
  ]
  return (
    <div className="grid grid-cols-3 gap-2">
      {tiles.map(([value, label]) => (
        <div key={label} className="rounded-xl bg-zinc-900 px-2 py-3 text-center">
          <p className="text-xl font-black tabular-nums text-white">{value}</p>
          <p className="mt-0.5 truncate text-[10px] font-bold uppercase tracking-wide text-zinc-500">{label}</p>
        </div>
      ))}
    </div>
  )
}

// Awards and records for a period.
export function FunAwards({ fun }: { fun: FunStats }) {
  const t      = useTranslations('fun')
  const locale = useLocale()
  const date = (iso: string) =>
    new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(iso))

  const cards: React.ReactNode[] = []

  if (fun.goldenGoalKing.length > 0) cards.push(
    <Card key="gg" icon="⚡" title={t('goldenGoalKing')}
      lines={fun.goldenGoalKing.map((r, i) => [MEDALS[i], r.name, String(r.count)])} />)

  if (fun.braces.length > 0) cards.push(
    <Card key="br" icon="✌️" title={t('braces')} hint={t('bracesHint')}
      lines={fun.braces.map((r, i) => [MEDALS[i], r.name, String(r.count)])} />)

  if (fun.bestNight.length > 0) cards.push(
    <Card key="bn" icon="🔥" title={t('bestNight')}
      lines={fun.bestNight.map((r, i) => [MEDALS[i], `${r.name} · ${date(r.night.created_at)}`, t('goalsN', { count: r.goals })])} />)

  if (fun.kingOfHill) cards.push(
    <div key="kh" className="rounded-xl bg-zinc-900 p-3">
      <p className="text-xs font-black text-white">👑 {t('kingOfHill')}</p>
      <p className="mt-1.5 flex items-center gap-1.5 text-sm font-bold text-zinc-200">
        {fun.kingOfHill.team.color && (
          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: fun.kingOfHill.team.color }} />
        )}
        {t('kingOfHillLine', { count: fun.kingOfHill.count, date: date(fun.kingOfHill.night.created_at) })}
      </p>
      <p className="mt-1 text-xs text-zinc-400">{fun.kingOfHill.players.join(' · ')}</p>
    </div>)

  if (fun.assistDuos.length > 0) cards.push(
    <Card key="ad" icon="🤝" title={t('assistDuos')}
      lines={fun.assistDuos.map((r, i) => [MEDALS[i], `${r.assister} → ${r.scorer}`, String(r.count)])} />)

  if (fun.teammates.length > 0) cards.push(
    <Card key="tm" icon="💪" title={t('teammates')} hint={t('teammatesHint', { min: fun.teammates[0].min })}
      lines={fun.teammates.map((r, i) => [MEDALS[i], `${r.a} + ${r.b}`, `${Math.round(100 * r.w / r.gp)}% (${r.w}/${r.gp})`])} />)

  if (fun.ironMan.everyNight.length > 0 || fun.ironMan.longestRun.length > 0) cards.push(
    <div key="im" className="rounded-xl bg-zinc-900 p-3">
      <p className="text-xs font-black text-white">🦾 {t('ironMan')}</p>
      {fun.ironMan.everyNight.length > 0 ? (
        <>
          <p className="mt-1.5 text-xs text-zinc-400">{t('everyNight', { count: fun.ironMan.everyNight.length })}</p>
          <p className="mt-1 text-sm font-semibold text-zinc-200">{fun.ironMan.everyNight.join(' · ')}</p>
        </>
      ) : (
        <ul className="mt-1.5 space-y-1">
          {fun.ironMan.longestRun.map((r, i) => (
            <li key={r.id} className="flex items-center gap-1.5 text-sm">
              <span>{MEDALS[i]}</span>
              <span className="min-w-0 flex-1 truncate font-semibold text-zinc-200">{r.name}</span>
              <span className="shrink-0 font-black text-amber-400">{t('nightsInRow', { count: r.count })}</span>
            </li>
          ))}
        </ul>
      )}
    </div>)

  if (cards.length === 0) return null
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-black uppercase tracking-tight text-zinc-400">{t('awardsTitle')}</h3>
      <div className="grid gap-2 sm:grid-cols-2">{cards}</div>
    </section>
  )
}

function Card({ icon, title, hint, lines }: {
  icon: string; title: string; hint?: string; lines: [string, string, string][]
}) {
  return (
    <div className="min-w-0 rounded-xl bg-zinc-900 p-3">
      <p className="text-xs font-black text-white">{icon} {title}</p>
      {hint && <p className="text-[10px] text-zinc-500">{hint}</p>}
      <ul className="mt-1.5 space-y-1">
        {lines.map(([medal, name, value]) => (
          <li key={name} className="flex items-center gap-1.5 text-sm">
            <span className="shrink-0">{medal}</span>
            <span className="min-w-0 flex-1 truncate font-semibold text-zinc-200">{name}</span>
            <span className="shrink-0 font-black tabular-nums text-amber-400">{value}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
