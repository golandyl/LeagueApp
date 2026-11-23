'use client'

import { useEffect, useState } from 'react'
import { useTranslations, useLocale } from 'next-intl'
import { createClient } from '@/lib/supabase/client'
import { openWhatsApp, ratingPageUrl } from '@/lib/whatsapp'

type Source = 'auto' | 'manager' | 'community'
const SOURCES: Source[] = ['auto', 'manager', 'community']

interface Props {
  leagueId: string
  onChange?: () => void
}

// Manager-only: which ratings team balancing uses, plus the link players
// open (with their personal code) to rate each other.
export function RatingSettingsCard({ leagueId, onChange }: Props) {
  const t      = useTranslations('ratings')
  const locale = useLocale()

  const [source, setSource] = useState<Source | null>(null)
  const [error,  setError]  = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    void (async () => {
      const { data } = await createClient().from('leagues').select('rating_source').eq('id', leagueId).single()
      setSource((data?.rating_source as Source | undefined) ?? 'auto')
    })()
  }, [leagueId])

  async function choose(next: Source) {
    if (next === source) return
    const prev = source
    setSource(next)
    setError(null)
    const { error: upErr } = await createClient().from('leagues').update({ rating_source: next }).eq('id', leagueId)
    if (upErr) { setSource(prev); setError(upErr.message); return }
    onChange?.()
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(ratingPageUrl(locale, leagueId))
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch { /* clipboard blocked */ }
  }

  return (
    <div className="space-y-3 rounded-xl bg-zinc-900 px-5 py-4 ring-1 ring-zinc-800">
      <p className="text-xs font-bold uppercase tracking-tight text-zinc-500">⭐ {t('cardTitle')}</p>

      <div>
        <p className="mb-1.5 text-xs text-zinc-400">{t('sourceLabel')}</p>
        <div className="flex gap-0.5 rounded-xl bg-zinc-950/60 p-0.5" role="radiogroup">
          {SOURCES.map(s => (
            <button
              key={s}
              role="radio"
              aria-checked={source === s}
              onClick={() => { void choose(s) }}
              disabled={source === null}
              className={[
                'flex-1 rounded-lg py-2 text-xs font-bold transition-colors',
                source === s ? 'bg-zinc-800 text-white shadow-sm' : 'text-zinc-500 hover:text-zinc-300',
              ].join(' ')}
            >
              {t(`source_${s}`)}
            </button>
          ))}
        </div>
        {source && <p className="mt-1.5 text-[11px] leading-snug text-zinc-500">{t(`sourceHelp_${source}`)}</p>}
      </div>

      <div className="flex gap-2 border-t border-zinc-800 pt-3">
        <button
          onClick={() => openWhatsApp(t('shareMessage', { url: ratingPageUrl(locale, leagueId) }))}
          className="flex-1 rounded-lg bg-[#25D366] px-3 py-2.5 text-xs font-black text-white transition-all active:scale-95"
        >
          {t('shareLink')}
        </button>
        <button
          onClick={() => { void copyLink() }}
          className="rounded-lg bg-zinc-800 px-3 py-2.5 text-xs font-bold text-zinc-200 transition-all hover:bg-zinc-700 active:scale-95"
        >
          {copied ? t('copied') : t('copyLink')}
        </button>
      </div>
      <p className="text-[11px] text-zinc-500">{t('codesHint')}</p>
      {error && <p className="text-xs font-semibold text-rose-400">{error}</p>}
    </div>
  )
}
