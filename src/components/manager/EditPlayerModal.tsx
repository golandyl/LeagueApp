'use client'

import { useState, useEffect } from 'react'
import { useTranslations, useLocale } from 'next-intl'
import { createClient } from '@/lib/supabase/client'
import type { Tables } from '@/types/database'
import { VerifiedBadge } from '@/components/ui/VerifiedBadge'
import { PlayerAvatar } from '@/components/ui/PlayerAvatar'
import { uploadPlayerPhoto, removePlayerPhoto } from '@/lib/player-photos'
import { openWhatsApp, ratingPageUrl, toWhatsAppNumber } from '@/lib/whatsapp'

export interface CommunityRating {
  rater_count:        number
  avg_rating:         number | null
  community_position: Tables<'players'>['position'] | null
  in_use:             boolean
}

type Player = Tables<'players'>

const POSITIONS = ['GK', 'DEF', 'MID', 'FWD'] as const
const STAMINAS  = ['Low', 'Med', 'High'] as const
type Position = typeof POSITIONS[number]
type Stamina  = typeof STAMINAS[number]

interface Props {
  player:         Player
  community?:     CommunityRating
  onSave:         (updated: Player) => void
  onDelete:       (id: string) => void
  onClose:        () => void
  onPhotoChange?: (playerId: string, photoUrl: string | null) => void
}

export function EditPlayerModal({ player, community, onSave, onDelete, onClose, onPhotoChange }: Props) {
  const t       = useTranslations('players')
  const tCommon = useTranslations('common')
  const locale  = useLocale()

  const [name,     setName]     = useState(player.full_name)
  const [rating,   setRating]   = useState(player.rating)
  const [position, setPosition] = useState<Position>(player.position as Position)
  const [stamina,  setStamina]  = useState<Stamina>(player.stamina as Stamina)

  // Dedicated goalkeepers are always rated like a ghost GK (pinned in the DB too).
  function choosePosition(next: Position) {
    setPosition(next)
    if (next === 'GK') { setRating(5); setStamina('Med') }
  }
  const [phone,        setPhone]        = useState(player.phone ?? '')
  const [photoUrl,     setPhotoUrl]     = useState<string | null>(player.photo_url ?? null)
  const [photoBusy,    setPhotoBusy]    = useState(false)
  const [codeBusy,     setCodeBusy]     = useState(false)
  const [isVip,        setIsVip]        = useState(player.is_vip ?? false)
  const [isVerified,   setIsVerified]   = useState(player.is_verified ?? false)
  const [saving,       setSaving]       = useState(false)
  const [deleting,     setDeleting]     = useState(false)
  const [error,        setError]        = useState<string | null>(null)
  const [deleteError,  setDeleteError]  = useState<string | null>(null)

  useEffect(() => {
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setSaving(true)

    const cleanPhone = phone.trim() || null
    const supabase = createClient()
    const { error: updateError } = await supabase
      .from('players')
      .update({ full_name: name.trim(), rating, position, stamina, is_vip: isVip, is_verified: isVerified, phone: cleanPhone })
      .eq('id', player.id)

    setSaving(false)
    if (updateError) {
      setError(updateError.message)
      return
    }

    onSave({ ...player, full_name: name.trim(), rating, position, stamina, is_vip: isVip, is_verified: isVerified, phone: cleanPhone, photo_url: photoUrl })
  }

  // ── Photo — saved straight away, independent of the form's Save button ──────
  async function handlePhotoPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setError(null)
    setPhotoBusy(true)
    const supabase = createClient()
    try {
      const url = await uploadPlayerPhoto(supabase, player.league_id, player.id, file)
      const { error: upErr } = await supabase.from('players').update({ photo_url: url }).eq('id', player.id)
      if (upErr) throw upErr
      await removePlayerPhoto(supabase, photoUrl)
      setPhotoUrl(url)
      onPhotoChange?.(player.id, url)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('photoFailed'))
    } finally {
      setPhotoBusy(false)
    }
  }

  async function handlePhotoRemove() {
    setError(null)
    setPhotoBusy(true)
    const supabase = createClient()
    const { error: upErr } = await supabase.from('players').update({ photo_url: null }).eq('id', player.id)
    if (upErr) { setError(upErr.message); setPhotoBusy(false); return }
    await removePlayerPhoto(supabase, photoUrl)
    setPhotoUrl(null)
    onPhotoChange?.(player.id, null)
    setPhotoBusy(false)
  }

  // ── Personal code — sent over WhatsApp so only the real player gets it ──────
  async function handleSendCode(regenerate: boolean) {
    if (regenerate && !window.confirm(t('newCodeConfirm', { name: player.full_name }))) return
    setError(null)
    setCodeBusy(true)
    const supabase = createClient()
    const { data: code, error: rpcErr } = regenerate
      ? await supabase.rpc('regenerate_player_code', { p_player_id: player.id })
      : await supabase.rpc('get_player_code', { p_player_id: player.id })
    setCodeBusy(false)
    if (rpcErr || !code) { setError(rpcErr?.message ?? tCommon('error')); return }
    openWhatsApp(
      t('codeMessage', { name: player.full_name.split(' ')[0], code, url: ratingPageUrl(locale, player.league_id) }),
      phone,
    )
  }

  async function handleDelete() {
    if (!window.confirm(t('deleteConfirm', { name: player.full_name }))) return
    setDeleteError(null)
    setDeleting(true)

    const supabase = createClient()
    const { error: deleteErr } = await supabase
      .from('players')
      .delete()
      .eq('id', player.id)

    setDeleting(false)

    if (deleteErr) {
      const isFkViolation = (deleteErr as { code?: string }).code === '23503'
      setDeleteError(isFkViolation ? t('deleteError') : deleteErr.message)
      return
    }

    onDelete(player.id)
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-5"
      onClick={onClose}
    >
      <div
        className="max-h-[92dvh] w-full max-w-sm overflow-y-auto rounded-3xl bg-slate-800 shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 pt-6 pb-4">
          <h2 className="text-lg font-black text-white">{t('editPlayer')}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={tCommon('cancel')}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-700 hover:text-white"
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
              <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
            </svg>
          </button>
        </div>

        <div className="h-px bg-slate-700/60 mx-6" />

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-4 px-6 py-5">
          <input
            type="text"
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder={t('fullName')}
            required
            autoFocus
            className="w-full rounded-xl bg-slate-700 px-4 py-3 text-sm text-white placeholder:text-slate-500 outline-none focus:ring-2 focus:ring-sky-500"
          />

          {/* Photo */}
          <div className="flex items-center gap-4 rounded-xl bg-slate-700/60 px-4 py-3">
            <PlayerAvatar name={name || player.full_name} photoUrl={photoUrl} size={56} />
            <div className="flex min-w-0 flex-1 flex-wrap gap-2">
              <label className={`cursor-pointer rounded-lg bg-slate-600 px-3 py-2 text-xs font-bold text-white transition-all hover:bg-slate-500 active:scale-95 ${photoBusy ? 'pointer-events-none opacity-50' : ''}`}>
                {photoBusy ? t('uploading') : photoUrl ? t('changePhoto') : t('uploadPhoto')}
                <input type="file" accept="image/*" className="hidden" onChange={e => { void handlePhotoPick(e) }} />
              </label>
              {photoUrl && (
                <button
                  type="button"
                  onClick={() => { void handlePhotoRemove() }}
                  disabled={photoBusy}
                  className="rounded-lg px-3 py-2 text-xs font-bold text-slate-400 hover:text-red-300 disabled:opacity-50"
                >
                  {t('removePhoto')}
                </button>
              )}
            </div>
          </div>

          {/* Phone — manager-only, used for WhatsApp */}
          <div>
            <p className="mb-1 text-xs font-bold uppercase tracking-wide text-slate-400">{t('phone')}</p>
            <input
              type="tel"
              inputMode="tel"
              value={phone}
              onChange={e => setPhone(e.target.value)}
              placeholder="050-1234567"
              maxLength={30}
              dir="ltr"
              className="w-full rounded-xl bg-slate-700 px-4 py-3 text-sm text-white placeholder:text-slate-500 outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>

          {/* Personal code */}
          <div className="space-y-2 rounded-xl bg-slate-700/60 px-4 py-3">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-400">{t('personalCode')}</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => { void handleSendCode(false) }}
                disabled={codeBusy}
                className="flex-1 rounded-lg bg-[#25D366] px-3 py-2.5 text-xs font-black text-white transition-all active:scale-95 disabled:opacity-50"
              >
                {codeBusy ? '…' : t('sendCode')}
              </button>
              <button
                type="button"
                onClick={() => { void handleSendCode(true) }}
                disabled={codeBusy}
                className="rounded-lg bg-slate-600 px-3 py-2.5 text-xs font-bold text-white transition-all hover:bg-slate-500 active:scale-95 disabled:opacity-50"
              >
                {t('newCode')}
              </button>
            </div>
            {!toWhatsAppNumber(phone) && (
              <p className="text-[11px] text-slate-400">{t('noPhoneHint')}</p>
            )}
          </div>

          {/* Players' (team) rating, for comparison */}
          {community && position !== 'GK' && (
            <p className="rounded-xl bg-slate-700/40 px-4 py-2.5 text-xs text-slate-300">
              👥 {t('teamRating')}:{' '}
              {community.rater_count > 0
                ? <>
                    <span className="font-black text-white">{community.avg_rating}</span>
                    {' · '}{t('raterCount', { n: community.rater_count })}
                    {community.community_position ? ` · ${community.community_position}` : ''}
                    {community.in_use && <span className="ms-1 font-bold text-emerald-400">✓ {t('inUse')}</span>}
                  </>
                : t('notRatedYet')}
            </p>
          )}

          <div className="grid grid-cols-3 gap-2">
            <div>
              <p className="mb-1 text-xs font-bold uppercase tracking-wide text-slate-400">{t('rating')}</p>
              <input
                type="number"
                value={rating}
                onChange={e => setRating(Number(e.target.value))}
                min={1} max={10}
                disabled={position === 'GK'}
                required
                className="w-full rounded-xl bg-slate-700 px-3 py-3 text-center text-sm text-white outline-none disabled:opacity-50 focus:ring-2 focus:ring-sky-500"
              />
            </div>
            <div>
              <p className="mb-1 text-xs font-bold uppercase tracking-wide text-slate-400">{t('position')}</p>
              <select
                value={position}
                onChange={e => choosePosition(e.target.value as Position)}
                className="w-full rounded-xl bg-slate-700 px-3 py-3 text-sm text-white outline-none disabled:opacity-50 focus:ring-2 focus:ring-sky-500"
              >
                {POSITIONS.map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            <div>
              <p className="mb-1 text-xs font-bold uppercase tracking-wide text-slate-400">{t('stamina')}</p>
              <select
                value={stamina}
                onChange={e => setStamina(e.target.value as Stamina)}
                disabled={position === 'GK'}
                className="w-full rounded-xl bg-slate-700 px-3 py-3 text-sm text-white outline-none disabled:opacity-50 focus:ring-2 focus:ring-sky-500"
              >
                {STAMINAS.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          </div>
          {position === 'GK' && (
            <p className="text-xs text-amber-400">🧤 {t('gkHint')}</p>
          )}

          {/* VIP toggle */}
          <div className="flex items-center justify-between rounded-xl bg-slate-700/60 px-4 py-3">
            <span className="text-sm font-bold text-slate-300">{t('vipToggle')}</span>
            <button
              type="button"
              onClick={() => setIsVip(v => !v)}
              role="switch"
              aria-checked={isVip}
              className={[
                'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors',
                isVip ? 'bg-amber-500' : 'bg-slate-600',
              ].join(' ')}
            >
              <span className={[
                'pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow ring-0 transition-transform',
                isVip ? 'translate-x-5 rtl:-translate-x-5' : 'translate-x-0',
              ].join(' ')} />
            </button>
          </div>

          {/* Verified toggle (insurance form signed) */}
          <div className="flex items-center justify-between rounded-xl bg-slate-700/60 px-4 py-3">
            <span className="flex items-center gap-1.5 text-sm font-bold text-slate-300">
              <VerifiedBadge />
              {t('verifiedToggle')}
            </span>
            <button
              type="button"
              onClick={() => setIsVerified(v => !v)}
              role="switch"
              aria-checked={isVerified}
              className={[
                'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors',
                isVerified ? 'bg-sky-500' : 'bg-slate-600',
              ].join(' ')}
            >
              <span className={[
                'pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow ring-0 transition-transform',
                isVerified ? 'translate-x-5 rtl:-translate-x-5' : 'translate-x-0',
              ].join(' ')} />
            </button>
          </div>

          {error && (
            <p className="rounded-xl bg-red-900/40 px-4 py-2 text-sm text-red-300">{error}</p>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-xl bg-slate-700 py-3 text-sm font-bold text-slate-300 active:bg-slate-600"
            >
              {tCommon('cancel')}
            </button>
            <button
              type="submit"
              disabled={saving || deleting}
              className="flex-1 rounded-xl bg-sky-600 py-3 text-sm font-black text-white transition-all active:bg-sky-700 disabled:opacity-60"
            >
              {saving ? tCommon('saving') : t('updatePlayer')}
            </button>
          </div>

          {/* Destructive zone */}
          <div className="border-t border-slate-700/60 pt-1">
            {deleteError && (
              <p className="mb-3 rounded-xl bg-red-900/40 px-4 py-2 text-sm text-red-300">
                {deleteError}
              </p>
            )}
            <button
              type="button"
              onClick={handleDelete}
              disabled={saving || deleting}
              className="w-full rounded-xl border border-red-900/40 py-2.5 text-sm font-black text-red-500/80 transition-all hover:border-red-700/60 hover:bg-red-950/30 hover:text-red-400 active:scale-[0.98] disabled:opacity-40"
            >
              {deleting ? t('deleting') : t('deletePlayer')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
