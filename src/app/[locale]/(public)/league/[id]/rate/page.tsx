import { notFound } from 'next/navigation'
import { setRequestLocale } from 'next-intl/server'
import { createClient } from '@/lib/supabase/server'
import { RateArena } from './rate-arena'

interface Props {
  params: Promise<{ locale: string; id: string }>
}

// Players rate each other here, identified by the personal code the
// manager sent them on WhatsApp. All checks happen in the database.
export default async function RatePage({ params }: Props) {
  const { locale, id: leagueId } = await params
  setRequestLocale(locale)

  const supabase = await createClient()
  const { data: league } = await supabase
    .from('leagues')
    .select('id, name')
    .eq('id', leagueId)
    .single()

  if (!league) notFound()

  return <RateArena leagueId={league.id} leagueName={league.name} />
}
