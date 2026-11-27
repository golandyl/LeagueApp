'use client'

import { useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { useRouter } from '@/i18n/navigation'
import { EditPlayerModal, type CommunityRating } from './EditPlayerModal'
import { VerifiedBadge } from '@/components/ui/VerifiedBadge'
import { PlayerAvatar } from '@/components/ui/PlayerAvatar'
import { createClient } from '@/lib/supabase/client'
import type { Tables } from '@/types/database'

type Player = Tables<'players'>

const POSITION_ORDER: Record<string, number> = { GK: 0, DEF: 1, MID: 2, FWD: 3 }

interface Props {
  leagueId?:  string
  players:    Player[]
  isManager?: boolean
  // Bumped by the parent when the rating source changes, to refetch.
  ratingsVersion?: number
  focusPlayerId?:  string
}

export function PlayerList({ leagueId, players: initialPlayers, isManager = false, ratingsVersion = 0, focusPlayerId }: Props) {
  const t      = useTranslations('players')
  const router = useRouter()

  const [players, setPlayers] = useState<Player[]>(initialPlayers)
  const [editing, setEditing] = useState<Player | null>(
    () => (isManager && focusPlayerId ? initialPlayers.find(p => p.id === focusPlayerId) ?? null : null),
  )

  // Players' (team) ratings — manager only
  const [community, setCommunity] = useState<Map<string, CommunityRating>>(() => new Map())
  useEffect(() => {
    if (!isManager || !leagueId) return
    void (async () => {
      const { data } = await createClient().rpc('get_community_ratings', { p_league_id: leagueId })
      if (!data) return
      setCommunity(new Map(data.map(r => [r.player_id, {
        rater_count:        r.rater_count,
        avg_rating:         r.avg_rating,
        community_position: r.community_position,
        in_use:             r.uses_community,
      }])))
    })()
  }, [isManager, leagueId, ratingsVersion])

  function handlePhotoChange(playerId: string, photoUrl: string | null) {
    setPlayers(prev => prev.map(p => (p.id === playerId ? { ...p, photo_url: photoUrl } : p)))
  }

  // Take fresh server data after router.refresh()
  const [seenInitial, setSeenInitial] = useState(initialPlayers)
  if (initialPlayers !== seenInitial) {
    setSeenInitial(initialPlayers)
    setPlayers(initialPlayers)
  }

  const sorted = players
    .slice()
    .sort(
      (a, b) =>
        b.rating - a.rating ||
        (POSITION_ORDER[a.position] ?? 9) - (POSITION_ORDER[b.position] ?? 9),
    )

  function handleSave(updated: Player) {
    setPlayers(prev => prev.map(p => (p.id === updated.id ? updated : p)))
    setEditing(null)
    // Sync the RSC so stale initialPlayers don't restore old data on tab remount.
    router.refresh()
  }

  // One-tap verify / unverify from the roster.
  async function handleToggleVerified(player: Player) {
    const next = !player.is_verified
    setPlayers(prev => prev.map(p => (p.id === player.id ? { ...p, is_verified: next } : p)))
    const { error } = await createClient()
      .from('players')
      .update({ is_verified: next })
      .eq('id', player.id)
    if (error) {
      setPlayers(prev => prev.map(p => (p.id === player.id ? { ...p, is_verified: !next } : p)))
      return
    }
    router.refresh()
  }

  function handleDelete(id: string) {
    setPlayers(prev => prev.filter(p => p.id !== id))
    setEditing(null)
    // Sync the RSC so the deleted player can't reappear when the tab remounts.
    router.refresh()
  }

  return (
    <>
      <div className="mb-4 divide-y divide-zinc-800/60 rounded-xl bg-zinc-900 overflow-hidden">
        {sorted.map(p => (
          <div key={p.id} className="flex items-center gap-3 px-4 py-3">
            {isManager && (
              <span className="w-6 shrink-0 text-center text-sm font-black text-emerald-500">
                {p.rating}
              </span>
            )}

            <PlayerAvatar name={p.full_name} photoUrl={p.photo_url} size={32} />

            <div className="min-w-0 flex-1 flex items-center gap-1.5">
              <p className="truncate text-sm font-bold text-white">{p.full_name}</p>
              {isManager ? (
                <button
                  onClick={() => { void handleToggleVerified(p) }}
                  aria-label={p.is_verified ? t('unmarkVerified') : t('markVerified')}
                  title={p.is_verified ? t('unmarkVerified') : t('markVerified')}
                  className="shrink-0 rounded-full transition-transform active:scale-90"
                >
                  <VerifiedBadge muted={!p.is_verified} />
                </button>
              ) : p.is_verified && (
                <VerifiedBadge />
              )}
              {isManager && (community.get(p.id)?.rater_count ?? 0) > 0 && (
                <span
                  className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-black tabular-nums ${
                    community.get(p.id)!.in_use ? 'bg-emerald-500/20 text-emerald-300' : 'bg-zinc-800 text-zinc-400'
                  }`}
                  title={t('teamRating')}
                >
                  👥 {community.get(p.id)!.avg_rating}
                </span>
              )}
              {p.is_vip && (
                <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-black tracking-wide text-amber-400">
                  VIP
                </span>
              )}
            </div>

            {isManager && (
              <span className="shrink-0 rounded bg-zinc-800 px-2 py-0.5 text-xs font-bold text-zinc-300">
                {p.position}
              </span>
            )}

            {isManager && (
              <span className="shrink-0 text-xs text-zinc-500">{p.stamina}</span>
            )}

            {isManager && (
              <button
                onClick={() => setEditing(p)}
                aria-label={t('editPlayer')}
                className="shrink-0 rounded-full p-1.5 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-zinc-200 active:scale-90"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-3.5 w-3.5"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d="M13.586 3.586a2 2 0 112.828 2.828l-.793.793-2.828-2.828.793-.793zM11.379 5.793L3 14.172V17h2.828l8.38-8.379-2.83-2.828z" />
                </svg>
              </button>
            )}
          </div>
        ))}
      </div>

      {editing && isManager && (
        <EditPlayerModal
          player={editing}
          community={community.get(editing.id)}
          onPhotoChange={handlePhotoChange}
          onSave={handleSave}
          onDelete={handleDelete}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  )
}
