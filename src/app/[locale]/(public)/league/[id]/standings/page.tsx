import { notFound } from 'next/navigation'
import { getTranslations, setRequestLocale } from 'next-intl/server'
import { createClient } from '@/lib/supabase/server'
import { Link } from '@/i18n/navigation'
import { LeagueStatsView } from '@/components/stats/LeagueStatsView'

interface Props {
  params: Promise<{ locale: string; id: string }>
}

// ── Page ────────────────────────────────────────────────────────────────────

export default async function StandingsPage({ params }: Props) {
  const { id: leagueId, locale } = await params
  setRequestLocale(locale)
  const t        = await getTranslations('standings')
  const supabase = await createClient()

  const { data: league } = await supabase
    .from('leagues')
    .select('id, name, signup_status, signup_date')
    .eq('id', leagueId)
    .single()

  if (!league) notFound()

  const signupOpen = league.signup_status === 'open'
  const formattedSignupDate = league.signup_date
    ? new Intl.DateTimeFormat(locale, {
        weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC',
      }).format(new Date(league.signup_date + 'T12:00:00Z'))
    : null

  return (
    <main className="flex-1 bg-zinc-950 text-white">
      {signupOpen && (
        <SignupBanner
          leagueId={leagueId}
          formattedDate={formattedSignupDate}
          liveLabel={formattedSignupDate
            ? t('signupBannerLive', { date: formattedSignupDate })
            : t('signupBannerLiveNoDate')}
          ctaLabel={t('signupBannerCta')}
        />
      )}
      <div className="bg-zinc-900 px-5 py-6 shadow-lg">
        <h1 className="text-2xl font-black">{league.name}</h1>
      </div>

      <div className="mx-auto max-w-3xl px-4 py-6">
        <LeagueStatsView leagueId={leagueId} />
      </div>
    </main>
  )
}

// ── SignupBanner ─────────────────────────────────────────────────────────────

function SignupBanner({
  leagueId,
  liveLabel,
  ctaLabel,
}: {
  leagueId:      string
  formattedDate: string | null
  liveLabel:     string
  ctaLabel:      string
}) {
  return (
    <div className="border-b border-emerald-500/30 bg-emerald-950/40">
      <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-4 py-3.5">
        <div className="flex items-center gap-2.5">
          <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-400" aria-hidden="true" />
          <p className="text-sm font-black text-emerald-400">{liveLabel}</p>
        </div>
        <Link
          href={`/manager-dashboard/${leagueId}?tab=signup`}
          className="shrink-0 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-black text-white transition-all hover:bg-emerald-500 active:scale-95"
        >
          {ctaLabel}
        </Link>
      </div>
    </div>
  )
}
