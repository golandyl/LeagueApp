import type { createClient } from '@/lib/supabase/client'

type Client = ReturnType<typeof createClient>

const BUCKET   = 'player-photos'
const MAX_SIDE = 512

// Shrinks the picked image to a 512px square JPEG (centre crop) so uploads
// stay small and fast on mobile data.
async function toSquareJpeg(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  const side   = Math.min(bitmap.width, bitmap.height)
  const out    = Math.min(MAX_SIDE, side)
  const canvas = document.createElement('canvas')
  canvas.width = out
  canvas.height = out
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas not supported')
  ctx.drawImage(
    bitmap,
    (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side,
    0, 0, out, out,
  )
  bitmap.close()
  return await new Promise((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Could not read image'))), 'image/jpeg', 0.85),
  )
}

// Uploads a new photo and returns its public URL. Each upload gets a new
// file name so phones don't keep showing a cached old picture.
export async function uploadPlayerPhoto(
  supabase: Client,
  leagueId: string,
  playerId: string,
  file:     File,
): Promise<string> {
  const blob = await toSquareJpeg(file)
  const path = `${leagueId}/${playerId}-${Date.now()}.jpg`
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, {
    contentType: 'image/jpeg',
    upsert:      false,
  })
  if (error) throw error
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl
}

// Best-effort removal of a previous photo file.
export async function removePlayerPhoto(supabase: Client, photoUrl: string | null) {
  if (!photoUrl) return
  const marker = `/${BUCKET}/`
  const i = photoUrl.indexOf(marker)
  if (i === -1) return
  await supabase.storage.from(BUCKET).remove([photoUrl.slice(i + marker.length)])
}
