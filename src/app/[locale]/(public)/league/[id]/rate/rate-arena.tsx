'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Link } from '@/i18n/navigation'
import { createClient } from '@/lib/supabase/client'
import { normalizeAccessCode } from '@/lib/access-codes'
import { PlayerAvatar } from '@/components/ui/PlayerAvatar'
import { openWhatsApp, toWhatsAppNumber } from '@/lib/whatsapp'

type Position = 'DEF' | 'MID' | 'FWD'
const POSITIONS: Position[] = ['DEF', 'MID', 'FWD']
const POS_COLOR: Record<Position, string> = { DEF: '#38BDF8', MID: '#A78BFA', FWD: '#FB7185' }

interface QueueItem {
  player_id:    string
  full_name:    string
  photo_url:    string | null
  games_played: number
  my_rating:    number | null
  my_position:  Position | null
}

// ── Remember the personal code on this phone ──────────────────────────────────
const memoryCodes = new Map<string, string>()
function codeKey(leagueId: string) { return `fl_player_code_${leagueId}` }
function loadCode(leagueId: string): string | null {
  try { return localStorage.getItem(codeKey(leagueId)) ?? memoryCodes.get(leagueId) ?? null }
  catch { return memoryCodes.get(leagueId) ?? null }
}
function storeCode(leagueId: string, code: string | null) {
  if (code) memoryCodes.set(leagueId, code); else memoryCodes.delete(leagueId)
  try {
    if (code) localStorage.setItem(codeKey(leagueId), code)
    else localStorage.removeItem(codeKey(leagueId))
  } catch { /* storage blocked — memory copy still works for this visit */ }
}

interface RateArenaProps {
  leagueId:        string
  leagueName:      string
  locale:          string
  managerWhatsapp: string | null
  players:         { id: string; full_name: string }[]
}

export function RateArena({ leagueId, leagueName, locale, managerWhatsapp, players }: RateArenaProps) {
  const t        = useTranslations('ratings')
  const supabase = useMemo(() => createClient(), [])

  const [code,    setCode]    = useState<string | null>(null)
  const [me,      setMe]      = useState<string | null>(null)
  const [queue,   setQueue]   = useState<QueueItem[] | null>(null)
  const [booting, setBooting] = useState(true)

  const login = useCallback(async (raw: string): Promise<boolean> => {
    const clean = normalizeAccessCode(raw)
    if (!clean) return false
    const { data } = await supabase.rpc('rater_login', { p_league_id: leagueId, p_code: clean })
    const row = data?.[0]
    if (!row) return false
    const { data: q } = await supabase.rpc('get_rating_queue', { p_league_id: leagueId, p_code: clean })
    storeCode(leagueId, clean)
    setCode(clean)
    setMe(row.full_name)
    setQueue((q ?? []) as QueueItem[])
    return true
  }, [supabase, leagueId])

  useEffect(() => {
    const saved = loadCode(leagueId)
    void (async () => {
      if (saved && !(await login(saved))) storeCode(leagueId, null)
      setBooting(false)
    })()
  }, [leagueId, login])

  function logout() {
    storeCode(leagueId, null)
    setCode(null); setMe(null); setQueue(null)
  }

  return (
    <main className="flex flex-1 flex-col bg-zinc-950 px-4 pb-10 pt-4 text-white">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col gap-5">
        <div className="flex items-center justify-between gap-3">
          <Link
            href={`/manager-dashboard/${leagueId}`}
            className="flex items-center gap-1.5 text-sm font-semibold text-zinc-400 hover:text-white"
          >
            <span className="rtl:rotate-180">‹</span>
            {leagueName}
          </Link>
          {me && (
            <button onClick={logout} className="text-xs font-semibold text-zinc-500 underline underline-offset-4 hover:text-zinc-300">
              {t('notMe', { name: me })}
            </button>
          )}
        </div>

        {booting ? (
          <p className="py-16 text-center text-sm text-zinc-500">…</p>
        ) : !code || !queue ? (
          <CodeLogin
            onSubmit={login}
            players={players}
            onAskForCode={toWhatsAppNumber(managerWhatsapp) ? (p) => {
              const link = `${window.location.origin}/${locale}/manager-dashboard/${leagueId}?tab=roster&player=${p.id}`
              openWhatsApp(t('askMessage', { name: p.full_name, link }), managerWhatsapp)
            } : undefined}
          />
        ) : (
          <RatingGame leagueId={leagueId} code={code} me={me ?? ''} queue={queue} setQueue={setQueue} onInvalidCode={logout} />
        )}
      </div>
    </main>
  )
}

// ── Code entry ────────────────────────────────────────────────────────────────

function CodeLogin({
  onSubmit, players, onAskForCode,
}: {
  onSubmit:      (code: string) => Promise<boolean>
  players:       { id: string; full_name: string }[]
  onAskForCode?: (player: { id: string; full_name: string }) => void
}) {
  const t = useTranslations('ratings')
  const [asking,   setAsking]   = useState(false)
  const [askId,    setAskId]    = useState('')
  const [asked,    setAsked]    = useState(false)
  const [value,    setValue]    = useState('')
  const [checking, setChecking] = useState(false)
  const [invalid,  setInvalid]  = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!value.trim()) return
    setChecking(true); setInvalid(false)
    const ok = await onSubmit(value)
    setChecking(false)
    if (!ok) setInvalid(true)
  }

  return (
    <form onSubmit={submit} className="mt-8 space-y-4 rounded-2xl bg-zinc-900 p-6 text-center ring-1 ring-zinc-800">
      <p className="text-5xl" aria-hidden="true">⭐</p>
      <h1 className="text-xl font-black">{t('loginTitle')}</h1>
      <p className="text-sm text-zinc-400">{t('loginHint')}</p>
      <input
        value={value}
        onChange={e => { setValue(e.target.value.toUpperCase()); setInvalid(false) }}
        placeholder="ABC123"
        maxLength={6}
        autoCapitalize="characters"
        autoComplete="off"
        spellCheck={false}
        dir="ltr"
        className="w-full rounded-xl bg-zinc-800 px-3 py-4 text-center font-mono text-2xl font-bold tracking-[0.35em] text-white placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-emerald-500"
      />
      <button
        type="submit"
        disabled={checking || !value.trim()}
        className="w-full rounded-xl bg-emerald-600 py-4 text-base font-black text-white transition-all active:scale-[0.98] disabled:opacity-40"
      >
        {checking ? '…' : t('loginButton')}
      </button>
      {invalid && <p className="text-sm font-semibold text-rose-400">{t('loginInvalid')}</p>}

      {/* No code yet — message the manager on WhatsApp */}
      {onAskForCode && (
        <div className="border-t border-zinc-800 pt-4">
          {!asking ? (
            <button
              type="button"
              onClick={() => setAsking(true)}
              className="text-sm font-bold text-emerald-400 underline underline-offset-4"
            >
              {t('noCode')}
            </button>
          ) : asked ? (
            <p className="text-sm text-zinc-300">✅ {t('askSent')}</p>
          ) : (
            <div className="space-y-3 text-start">
              <p className="text-xs text-zinc-400">{t('whoAreYou')}</p>
              <select
                value={askId}
                onChange={e => setAskId(e.target.value)}
                className="w-full rounded-xl bg-zinc-800 px-3 py-3 text-sm text-white outline-none focus:ring-2 focus:ring-emerald-500 [color-scheme:dark]"
              >
                <option value="" disabled>—</option>
                {players.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}
              </select>
              <button
                type="button"
                disabled={!askId}
                onClick={() => {
                  const p = players.find(x => x.id === askId)
                  if (!p) return
                  onAskForCode(p)
                  setAsked(true)
                }}
                className="w-full rounded-xl bg-[#25D366] py-3.5 text-sm font-black text-white transition-all active:scale-[0.98] disabled:opacity-40"
              >
                {t('askButton')}
              </button>
            </div>
          )}
        </div>
      )}
    </form>
  )
}

// ── The rating "game" ─────────────────────────────────────────────────────────

function RatingGame({
  leagueId, code, me, queue, setQueue, onInvalidCode,
}: {
  leagueId:      string
  code:          string
  me:            string
  queue:         QueueItem[]
  setQueue:      React.Dispatch<React.SetStateAction<QueueItem[] | null>>
  onInvalidCode: () => void
}) {
  const t        = useTranslations('ratings')
  const supabase = useMemo(() => createClient(), [])

  const firstUnrated = queue.findIndex(q => q.my_rating === null)
  const [index,    setIndex]    = useState(firstUnrated === -1 ? queue.length : firstUnrated)
  const [rating,   setRating]   = useState<number | null>(null)
  const [position, setPosition] = useState<Position | null>(null)
  const [saving,   setSaving]   = useState(false)
  const [error,    setError]    = useState<string | null>(null)
  const [flash,    setFlash]    = useState(false)

  const current    = queue[index] ?? null
  const ratedCount = queue.filter(q => q.my_rating !== null).length
  const done       = index >= queue.length

  // Load this player's existing vote (if any) whenever we move.
  const [seenIndex, setSeenIndex] = useState(-1)
  if (seenIndex !== index) {
    setSeenIndex(index)
    setRating(current?.my_rating ?? null)
    setPosition(current?.my_position ?? null)
    setError(null)
  }

  const unchanged = current !== null && rating === current.my_rating && position === current.my_position

  function go(next: number) {
    setIndex(Math.max(0, Math.min(queue.length, next)))
  }

  async function saveAndNext() {
    if (!current) return
    if (unchanged) { go(index + 1); return }
    if (rating === null || position === null) { setError(t('pickBoth')); return }
    setSaving(true); setError(null)
    const { error: rpcErr } = await supabase.rpc('save_peer_rating', {
      p_league_id: leagueId, p_code: code, p_ratee_id: current.player_id, p_rating: rating, p_position: position,
    })
    setSaving(false)
    if (rpcErr) {
      if (rpcErr.message.includes('INVALID_CODE')) { onInvalidCode(); return }
      setError(t('saveFailed'))
      return
    }
    setQueue(prev => prev?.map(q => q.player_id === current.player_id ? { ...q, my_rating: rating, my_position: position } : q) ?? prev)
    setFlash(true)
    setTimeout(() => setFlash(false), 700)
    go(index + 1)
  }

  if (queue.length === 0) {
    return <p className="py-16 text-center text-sm text-zinc-500">{t('nobodyToRate')}</p>
  }

  return (
    <>
      {/* Progress */}
      <div>
        <div className="mb-1.5 flex items-baseline justify-between text-xs font-bold">
          <span className="text-zinc-400">{t('ratingAs', { name: me })}</span>
          <span className="flex items-baseline gap-3">
            {ratedCount > 0 && !done && (
              <button onClick={() => go(queue.length)} className="text-emerald-400 underline underline-offset-4">
                🏆 {t('myRanking')}
              </button>
            )}
            <span className={`tabular-nums transition-colors ${flash ? 'text-emerald-300' : 'text-zinc-400'}`}>
              {flash ? '✓ ' : ''}{t('progress', { done: ratedCount, total: queue.length })}
            </span>
          </span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-zinc-800">
          <div
            className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-lime-400 transition-all duration-500"
            style={{ width: `${(ratedCount / queue.length) * 100}%` }}
          />
        </div>
      </div>

      {done ? (
        <div className="space-y-4 rounded-2xl bg-zinc-900 p-8 text-center ring-1 ring-zinc-800">
          <p className="text-6xl" aria-hidden="true">🏆</p>
          <h2 className="text-2xl font-black">{ratedCount === queue.length ? t('allDone') : t('reachedEnd')}</h2>
          <p className="text-sm text-zinc-400">{t('doneHint', { n: ratedCount })}</p>
          {ratedCount > 0 && <MyRanking queue={queue} onPick={go} />}
          {ratedCount < queue.length && (
            <button
              onClick={() => go(queue.findIndex(q => q.my_rating === null))}
              className="w-full rounded-xl bg-emerald-600 py-4 font-black text-white active:scale-[0.98]"
            >
              {t('rateRemaining', { n: queue.length - ratedCount })}
            </button>
          )}
          <button
            onClick={() => go(0)}
            className="w-full rounded-xl bg-zinc-800 py-3.5 text-sm font-bold text-zinc-200 active:scale-[0.98]"
          >
            {t('reviewMine')}
          </button>
        </div>
      ) : current && (
        <div key={current.player_id} className="animate-[fadeIn_.25s_ease-out] space-y-5 rounded-2xl bg-zinc-900 p-5 ring-1 ring-zinc-800">
          {/* Player card */}
          <div className="flex flex-col items-center gap-2 pt-1 text-center">
            <PlayerAvatar name={current.full_name} photoUrl={current.photo_url} size={128} className="ring-4 ring-zinc-800" />
            <h2 className="mt-1 text-2xl font-black leading-tight">{current.full_name}</h2>
            <p className="text-xs font-semibold text-zinc-500">
              {t('gamesPlayed', { n: current.games_played })} · {index + 1}/{queue.length}
              {current.my_rating !== null && <span className="ms-1 text-emerald-400">· ✓ {t('rated')}</span>}
            </p>
          </div>

          {/* Rating 1-10 */}
          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-tight text-zinc-400">{t('howGood')}</p>
            <div className="grid grid-cols-5 gap-2">
              {Array.from({ length: 10 }, (_, i) => i + 1).map(n => (
                <button
                  key={n}
                  onClick={() => setRating(n)}
                  aria-pressed={rating === n}
                  className={[
                    'rounded-xl py-3.5 text-lg font-black tabular-nums transition-all active:scale-90',
                    rating === n
                      ? 'scale-105 bg-amber-400 text-zinc-950 shadow-lg shadow-amber-500/30'
                      : 'bg-zinc-800 text-zinc-200 hover:bg-zinc-700',
                  ].join(' ')}
                >
                  {n}
                </button>
              ))}
            </div>
            <div className="mt-1 flex justify-between px-1 text-[10px] font-semibold text-zinc-600">
              <span>{t('scaleLow')}</span><span>{t('scaleHigh')}</span>
            </div>
          </div>

          {/* Position */}
          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-tight text-zinc-400">{t('bestPosition')}</p>
            <div className="grid grid-cols-3 gap-2">
              {POSITIONS.map(p => (
                <button
                  key={p}
                  onClick={() => setPosition(p)}
                  aria-pressed={position === p}
                  className="rounded-xl py-3 text-sm font-black transition-all active:scale-95"
                  style={position === p
                    ? { backgroundColor: POS_COLOR[p], color: '#09090b' }
                    : { backgroundColor: `${POS_COLOR[p]}1f`, color: POS_COLOR[p] }}
                >
                  {t(`pos_${p}`)}
                </button>
              ))}
            </div>
          </div>

          {error && <p className="text-center text-sm font-semibold text-rose-400">{error}</p>}

          {/* Navigation */}
          <div className="flex gap-2">
            <button
              onClick={() => go(index - 1)}
              disabled={index === 0 || saving}
              aria-label={t('back')}
              className="rounded-xl bg-zinc-800 px-4 py-4 text-sm font-bold text-zinc-300 active:scale-95 disabled:opacity-30"
            >
              <span className="inline-block rtl:rotate-180">←</span>
            </button>
            <button
              onClick={() => go(index + 1)}
              disabled={saving}
              className="rounded-xl bg-zinc-800 px-4 py-4 text-sm font-bold text-zinc-400 active:scale-95 disabled:opacity-30"
            >
              {t('skip')}
            </button>
            <button
              onClick={() => { void saveAndNext() }}
              disabled={saving}
              className="flex-1 rounded-xl bg-emerald-600 py-4 text-base font-black text-white transition-all active:scale-[0.97] disabled:opacity-50"
            >
              {saving ? '…' : unchanged && current.my_rating !== null ? t('next') : t('saveNext')}
            </button>
          </div>
        </div>
      )}

      {/* Jump to anyone */}
      <div>
        <p className="mb-2 text-xs font-bold uppercase tracking-tight text-zinc-500">{t('everyone')}</p>
        <div className="grid grid-cols-5 gap-2 sm:grid-cols-6">
          {queue.map((q, i) => (
            <button
              key={q.player_id}
              onClick={() => go(i)}
              className={`relative flex flex-col items-center gap-1 rounded-xl p-1.5 transition-colors ${i === index ? 'bg-zinc-800 ring-1 ring-emerald-500/60' : 'hover:bg-zinc-900'}`}
            >
              <PlayerAvatar name={q.full_name} photoUrl={q.photo_url} size={40} className={q.my_rating === null ? 'opacity-60' : ''} />
              {q.my_rating !== null && (
                <span className="absolute end-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-500 px-1 text-[9px] font-black text-zinc-950">
                  {q.my_rating}
                </span>
              )}
              <span className="w-full truncate text-center text-[10px] font-semibold text-zinc-400">{q.full_name.split(' ')[0]}</span>
            </button>
          ))}
        </div>
      </div>
    </>
  )
}

// ── "My ranking" — the rater's own league table, private to them ─────────────
// Groups everyone they rated by score, best first, so it's easy to spot
// "wait, I put him above him?" and tap to change it.

function MyRanking({ queue, onPick }: { queue: QueueItem[]; onPick: (index: number) => void }) {
  const t = useTranslations('ratings')

  const tiers = useMemo(() => {
    const byScore = new Map<number, { item: QueueItem; index: number }[]>()
    queue.forEach((item, index) => {
      if (item.my_rating === null) return
      const list = byScore.get(item.my_rating) ?? []
      list.push({ item, index })
      byScore.set(item.my_rating, list)
    })
    return [...byScore.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([score, list]) => ({ score, list: list.sort((a, b) => a.item.full_name.localeCompare(b.item.full_name)) }))
  }, [queue])

  const medal = (i: number) => (i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : '')

  return (
    <div className="space-y-2 text-start">
      <div className="flex items-baseline justify-between">
        <p className="text-sm font-black text-white">🏆 {t('myRanking')}</p>
        <p className="text-[11px] text-zinc-500">🔒 {t('onlyYou')}</p>
      </div>
      <p className="text-[11px] text-zinc-500">{t('tapToChange')}</p>
      <div className="space-y-1.5">
        {tiers.map(({ score, list }, i) => (
          <div key={score} className="flex items-start gap-3 rounded-xl bg-zinc-800/60 p-2.5">
            <div className="flex w-10 shrink-0 flex-col items-center pt-1">
              <span className="text-2xl font-black tabular-nums leading-none text-amber-400">{score}</span>
              <span className="mt-0.5 h-4 text-sm leading-none">{medal(i)}</span>
            </div>
            <div className="flex min-w-0 flex-1 flex-wrap gap-2">
              {list.map(({ item, index }) => (
                <button
                  key={item.player_id}
                  onClick={() => onPick(index)}
                  className="flex w-14 flex-col items-center gap-1 rounded-lg p-1 transition-colors hover:bg-zinc-700 active:scale-95"
                >
                  <PlayerAvatar name={item.full_name} photoUrl={item.photo_url} size={36} />
                  <span className="w-full truncate text-center text-[10px] font-semibold text-zinc-300">
                    {item.full_name.split(' ')[0]}
                  </span>
                  {item.my_position && (
                    <span className="text-[9px] font-black" style={{ color: POS_COLOR[item.my_position] }}>
                      {item.my_position}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
