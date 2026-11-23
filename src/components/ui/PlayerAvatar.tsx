// Player photo, or their initials on a coloured circle when there's no photo.

const PALETTE = ['#0EA5E9', '#8B5CF6', '#F97316', '#10B981', '#EC4899', '#EAB308', '#6366F1', '#14B8A6']

function initials(name: string): string {
  return name.trim().split(/\s+/).map(w => w[0] ?? '').join('').toUpperCase().slice(0, 2)
}

function colorFor(name: string): string {
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return PALETTE[h % PALETTE.length]
}

export function PlayerAvatar({
  name, photoUrl, size = 36, className = '',
}: {
  name:      string
  photoUrl?: string | null
  size?:     number
  className?: string
}) {
  const style = { width: size, height: size }
  if (photoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={photoUrl}
        alt={name}
        style={style}
        className={`shrink-0 rounded-full object-cover ring-1 ring-white/10 ${className}`}
      />
    )
  }
  return (
    <span
      style={{ ...style, backgroundColor: colorFor(name), fontSize: Math.round(size * 0.38) }}
      className={`flex shrink-0 items-center justify-center rounded-full font-black text-white ring-1 ring-white/10 ${className}`}
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  )
}
