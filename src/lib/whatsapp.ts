// WhatsApp click-to-chat links. The site can't send messages itself — these
// open WhatsApp with the text ready, and the manager taps send.

// Digits only, in international format. Local Israeli numbers (05X…) get the
// 972 country code; numbers typed with + or 00 keep theirs.
export function toWhatsAppNumber(phone: string | null | undefined): string | null {
  if (!phone) return null
  let digits = phone.trim().replace(/[^\d+]/g, '')
  if (digits.startsWith('+')) digits = digits.slice(1)
  else if (digits.startsWith('00')) digits = digits.slice(2)
  else if (digits.startsWith('0')) digits = '972' + digits.slice(1)
  digits = digits.replace(/\D/g, '')
  return digits.length >= 8 ? digits : null
}

export function openWhatsApp(text: string, phone?: string | null) {
  const number = toWhatsAppNumber(phone)
  const url = number
    ? `https://wa.me/${number}?text=${encodeURIComponent(text)}`
    : `https://wa.me/?text=${encodeURIComponent(text)}`
  window.open(url, '_blank', 'noopener,noreferrer')
}

export function ratingPageUrl(locale: string, leagueId: string): string {
  return `${window.location.origin}/${locale}/league/${leagueId}/rate`
}
