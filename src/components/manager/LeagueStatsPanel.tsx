'use client'

import { LeagueStatsView } from '@/components/stats/LeagueStatsView'

export function LeagueStatsPanel({ leagueId }: { leagueId: string }) {
  return <LeagueStatsView leagueId={leagueId} />
}
