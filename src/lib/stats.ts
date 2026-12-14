// Shared stats logic: team standings (using the league's own points
// settings), player leaderboards with shared ranks, a night's fun facts and
// the end-of-night WhatsApp summary. Used by the manager Stats tab, the
// public standings page, History and the Finish-tournament button.

import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Tables } from '@/types/database'
import { findBibColor } from '@/lib/bib-colors'

type Match  = Tables<'matches'>
type Team   = Tables<'teams'>
type League = Tables<'leagues'>
type Client = SupabaseClient<Database>

export type PointsConfig = Pick<League,
  'points_regular_win' | 'points_ot_win' | 'points_draw' | 'points_loss'>

export interface StandingRow {
  team: Team
  gp: number; w: number; d: number; l: number
  gf: number; ga: number; gd: number; pts: number
}

export interface PlayerStat {
  player_id: string
  full_name: string
  photo_url: string | null
  gp: number; w: number; d: number; l: number
  goals: number; assists: number; nights: number
}

export type StatKey = 'goals' | 'assists' | 'ga' | 'w' | 'winPct' | 'nights'

export interface RankedPlayer {
  stat:  PlayerStat
  value: number
  rank:  number   // shared rank: tied players get the same number
  tied:  boolean
}

// ── Matches ──────────────────────────────────────────────────────────────────

function isFinished(m: Match): m is Match & { home_score: number; away_score: number } {
  return m.status === 'completed' && m.home_score != null && m.away_score != null
}

// A penalties win is stored as the drawn score +1 for the winner; strip that
// so goal tallies show real goals.
function realGoals(m: Match & { home_score: number; away_score: number }) {
  let hg = m.home_score, ag = m.away_score
  if (m.victory_condition === 'PENALTIES') {
    if (hg > ag) hg -= 1; else ag -= 1
  }
  return { hg, ag }
}

function winPoints(m: Match, cfg: PointsConfig): number {
  return m.victory_condition === 'OVERTIME' ? cfg.points_ot_win : cfg.points_regular_win
}

// The winning side, or null for a draw. A penalty shootout counts as a draw:
// it only decides who stays on the pitch (Winner Continues), not points.
function winnerOf(m: Match & { home_score: number; away_score: number }): string | null {
  if (m.victory_condition === 'PENALTIES') return null
  if (m.home_score > m.away_score) return m.home_team_id
  if (m.away_score > m.home_score) return m.away_team_id
  return null
}

export function buildStandings(teams: Team[], matches: Match[], cfg: PointsConfig): StandingRow[] {
  const map = new Map<string, StandingRow>()
  for (const t of teams) {
    map.set(t.id, { team: t, gp: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, gd: 0, pts: 0 })
  }
  for (const m of matches) {
    if (!isFinished(m)) continue
    const home = map.get(m.home_team_id)
    const away = map.get(m.away_team_id)
    if (!home || !away) continue

    const { hg, ag } = realGoals(m)
    home.gp++; away.gp++
    home.gf += hg; home.ga += ag
    away.gf += ag; away.ga += hg
    home.gd = home.gf - home.ga
    away.gd = away.gf - away.ga

    const winner = winnerOf(m)
    if (winner === m.home_team_id) {
      home.w++; away.l++
      home.pts += winPoints(m, cfg); away.pts += cfg.points_loss
    } else if (winner === m.away_team_id) {
      away.w++; home.l++
      away.pts += winPoints(m, cfg); home.pts += cfg.points_loss
    } else {
      home.d++; away.d++
      home.pts += cfg.points_draw; away.pts += cfg.points_draw
    }
  }
  return [...map.values()]
    .filter(r => r.gp > 0)
    .sort((a, b) =>
      b.pts - a.pts || b.gd - a.gd || b.gf - a.gf || a.team.name.localeCompare(b.team.name))
}

// ── Player leaderboards ──────────────────────────────────────────────────────

export function statValue(s: PlayerStat, key: StatKey): number {
  switch (key) {
    case 'goals':   return s.goals
    case 'assists': return s.assists
    case 'ga':      return s.goals + s.assists
    case 'w':       return s.w
    case 'nights':  return s.nights
    case 'winPct':  return s.gp > 0 ? s.w / s.gp : 0
  }
}

// Sorted by the stat, ties share a rank. Within a tie, fewer games first
// (did it quicker), then name. Players at zero are left out.
export function rankPlayers(stats: PlayerStat[], key: StatKey): RankedPlayer[] {
  const rows = stats
    .map(stat => ({ stat, value: statValue(stat, key) }))
    .filter(r => r.value > 0)
    .sort((a, b) =>
      b.value - a.value ||
      a.stat.gp - b.stat.gp ||
      a.stat.full_name.localeCompare(b.stat.full_name))

  const out: RankedPlayer[] = []
  rows.forEach((r, i) => {
    const prev = out[i - 1]
    const rank = prev && prev.value === r.value ? prev.rank : i + 1
    out.push({ ...r, rank, tied: false })
  })
  for (const r of out) r.tied = out.filter(o => o.rank === r.rank).length > 1
  return out
}

// Top N by rank, keeping everyone tied at the cut-off (capped at max).
export function topN(ranked: RankedPlayer[], n: number, max = n + 1): RankedPlayer[] {
  return ranked.filter(r => r.rank <= n).slice(0, max)
}

// ── Night fun facts ──────────────────────────────────────────────────────────

export interface NightFacts {
  longestRun:  { team: Team; count: number } | null
  biggestWin:  { winner: Team; loser: Team; margin: number } | null
  goldenGoals: number
}

export function nightFacts(teams: Team[], matches: Match[], league: Pick<League, 'overtime_type'>): NightFacts {
  const byId = new Map(teams.map(t => [t.id, t]))
  const done = matches
    .filter(isFinished)
    .sort((a, b) => a.created_at.localeCompare(b.created_at))

  let longestRun: NightFacts['longestRun'] = null
  let biggestWin: NightFacts['biggestWin'] = null
  let runTeam: string | null = null
  let run = 0
  let goldenGoals = 0

  for (const m of done) {
    const winnerId = winnerOf(m)

    if (winnerId && winnerId === runTeam) run++
    else { runTeam = winnerId; run = winnerId ? 1 : 0 }
    if (runTeam && run > (longestRun?.count ?? 0)) {
      const team = byId.get(runTeam)
      if (team) longestRun = { team, count: run }
    }

    const { hg, ag } = realGoals(m)
    const margin = Math.abs(hg - ag)
    if (winnerId && margin > (biggestWin?.margin ?? 0)) {
      const loserId = winnerId === m.home_team_id ? m.away_team_id : m.home_team_id
      const winner = byId.get(winnerId), loser = byId.get(loserId)
      if (winner && loser) biggestWin = { winner, loser, margin }
    }

    if (m.victory_condition === 'OVERTIME' && league.overtime_type === 'GOLDEN_GOAL') goldenGoals++
  }

  return {
    longestRun: longestRun && longestRun.count >= 3 ? longestRun : null,
    biggestWin: biggestWin && biggestWin.margin >= 2 ? biggestWin : null,
    goldenGoals,
  }
}

// ── Loading ──────────────────────────────────────────────────────────────────

export async function loadPlayerStats(
  supabase: Client, leagueId: string, tournamentId: string | null,
): Promise<PlayerStat[]> {
  const { data } = await supabase.rpc('league_player_stats', {
    p_league_id: leagueId,
    ...(tournamentId ? { p_tournament_id: tournamentId } : {}),
  })
  return (data ?? []) as PlayerStat[]
}

export interface NightData {
  tournament: Pick<Tables<'tournaments'>, 'id' | 'name' | 'created_at'>
  teams:      Team[]
  matches:    Match[]
  standings:  StandingRow[]
  players:    PlayerStat[]
  facts:      NightFacts
}

export async function loadNight(
  supabase: Client,
  league: PointsConfig & Pick<League, 'id' | 'overtime_type'>,
  tournament: NightData['tournament'],
): Promise<NightData> {
  const [{ data: teams }, { data: matches }, players] = await Promise.all([
    supabase.from('teams').select('*').eq('tournament_id', tournament.id),
    supabase.from('matches').select('*').eq('tournament_id', tournament.id),
    loadPlayerStats(supabase, league.id, tournament.id),
  ])
  const t = teams ?? [], m = matches ?? []
  return {
    tournament, teams: t, matches: m, players,
    standings: buildStandings(t, m, league),
    facts:     nightFacts(t, m, league),
  }
}

// The most recent tournament that has at least one finished match — an
// empty draft or a freshly started night never blanks the board.
export async function latestPlayedTournament(supabase: Client, leagueId: string) {
  const { data: m } = await supabase
    .from('matches')
    .select('tournament_id')
    .eq('league_id', leagueId)
    .eq('status', 'completed')
    .not('tournament_id', 'is', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (!m?.tournament_id) return null
  const { data: t } = await supabase
    .from('tournaments')
    .select('id, name, created_at')
    .eq('id', m.tournament_id)
    .maybeSingle()
  return t
}

// ── WhatsApp summary ─────────────────────────────────────────────────────────

type T = (key: string, values?: Record<string, string | number>) => string

function teamLabel(team: Team, tColors: T): string {
  const bib = findBibColor(team.color)
  if (!bib) return team.name
  const colorName = tColors(bib.key)
  return team.name.trim().toLowerCase() === colorName.toLowerCase() || team.name === bib.key
    ? `${bib.emoji} ${colorName}`
    : `${bib.emoji} ${team.name}`
}

const MEDALS = ['🥇', '🥈', '🥉']

function podium(ranked: RankedPlayer[]): string {
  return topN(ranked, 3)
    .map(r => `${MEDALS[r.rank - 1] ?? '▫️'} ${r.stat.full_name} ${r.value}`)
    .join(' · ')
}

// WhatsApp formatting: *bold*, emojis, no monospace or aligned columns (they
// break in RTL). Stays short so the champion shows before "Read more".
export function buildNightSummary(opts: {
  leagueName:   string
  night:        NightData
  locale:       string
  standingsUrl: string
  t:            T   // 'summary' namespace
  tColors:      T
}): string {
  const { leagueName, night, locale, standingsUrl, t, tColors } = opts
  const date = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'numeric' })
    .format(new Date(night.tournament.created_at))

  const lines: string[] = [`🏆 *${leagueName} · ${date}*`]

  const champ = night.standings[0]
  if (champ) {
    lines.push(`👑 ${t('champions')}: *${teamLabel(champ.team, tColors)}* (${t('pts', { count: champ.pts })})`)
  }

  if (night.standings.length > 0) {
    lines.push('', `📊 *${t('table')}*`)
    night.standings.slice(0, 5).forEach((r, i) => {
      lines.push(`${i + 1}. ${teamLabel(r.team, tColors)}: ${t('record', { w: r.w, d: r.d, l: r.l })} · ${r.pts}`)
    })
  }

  const scorers = rankPlayers(night.players, 'goals')
  const assists = rankPlayers(night.players, 'assists')
  if (scorers.length > 0) lines.push('', `⚽ *${t('topScorer')}*`, podium(scorers))
  if (assists.length > 0) lines.push(`🎯 *${t('topAssister')}*`, podium(assists))

  const f = night.facts
  const facts: string[] = []
  if (f.longestRun) facts.push(`🔥 ${t('factRun', { team: teamLabel(f.longestRun.team, tColors), count: f.longestRun.count })}`)
  if (f.biggestWin) facts.push(`💥 ${t('factBiggest', {
    winner: teamLabel(f.biggestWin.winner, tColors),
    loser:  teamLabel(f.biggestWin.loser, tColors),
    margin: f.biggestWin.margin,
  })}`)
  if (f.goldenGoals > 0) facts.push(`⚡ ${t('factGolden', { count: f.goldenGoals })}`)
  if (facts.length > 0) lines.push('', ...facts)

  lines.push('', `📈 ${t('seasonTable')}: ${standingsUrl}`, t('signOff'))
  return lines.join('\n')
}

export function pointsKeyValues(cfg: PointsConfig) {
  return {
    win:  cfg.points_regular_win,
    ot:   cfg.points_ot_win,
    draw: cfg.points_draw,
    loss: cfg.points_loss,
  }
}

export type LeagueStatsConfig = PointsConfig & Pick<League, 'id' | 'name' | 'overtime_type'>

export async function loadLeagueConfig(supabase: Client, leagueId: string): Promise<LeagueStatsConfig | null> {
  const { data } = await supabase
    .from('leagues')
    .select('id, name, overtime_type, points_regular_win, points_ot_win, points_draw, points_loss')
    .eq('id', leagueId)
    .maybeSingle()
  return data
}
