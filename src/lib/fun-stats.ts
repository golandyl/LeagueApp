// Fun stats for a period (season, month, year or one night): big numbers,
// golden-goal king, braces, best night, duos, King of the Hill and Iron man.
//
// Goal minutes and the order goals were entered are NOT used: goals are often
// logged after the game, so only "which game, which team, who" is trusted.
// Match order within a night (created_at) is reliable — Winner Continues
// creates each match after the previous one ends.

import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Tables } from '@/types/database'
import type { DateRange } from '@/lib/stats'

type Client     = SupabaseClient<Database>
type Match      = Tables<'matches'>
type MatchEvent = Tables<'match_events'>
type Team       = Tables<'teams'>

interface Night { id: string; name: string; created_at: string }

export interface FunData {
  nights:      Night[]           // oldest first
  matches:     Match[]           // completed only
  events:      MatchEvent[]
  teams:       Team[]
  teamPlayers: { player_id: string; team_id: string; tournament_id: string }[]
  names:       Map<string, string>
  goldenGoal:  boolean           // league plays golden-goal overtime
}

export interface Counted { id: string; name: string; count: number }

export interface FunStats {
  games: number
  goals: number
  goalsPerGame: number
  goldenGoals: number
  shootouts: number
  cleanSheetPct: number
  busiestNight: { night: Night; games: number; goals: number } | null
  goldenGoalKing: Counted[]
  braces: Counted[]
  bestNight: { id: string; name: string; goals: number; night: Night }[]
  assistDuos: { assister: string; scorer: string; count: number }[]
  teammates: { a: string; b: string; w: number; gp: number; min: number }[]
  kingOfHill: { team: Team; count: number; night: Night; players: string[] } | null
  ironMan: { everyNight: string[]; longestRun: Counted[] }
}

// ── Loading ──────────────────────────────────────────────────────────────────

// PostgREST returns at most 1000 rows per request: page through everything.
async function fetchAll<T>(query: (from: number, to: number) => PromiseLike<{ data: T[] | null }>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data } = await query(from, from + 999)
    out.push(...(data ?? []))
    if (!data || data.length < 1000) return out
  }
}

export async function loadFunData(
  supabase: Client,
  leagueId: string,
  opts: { range?: DateRange; tournamentId?: string } = {},
): Promise<FunData> {
  let tq = supabase.from('tournaments').select('id, name, created_at').eq('league_id', leagueId)
  if (opts.tournamentId) tq = tq.eq('id', opts.tournamentId)
  if (opts.range) tq = tq.gte('created_at', opts.range.from.toISOString()).lt('created_at', opts.range.to.toISOString())

  const [{ data: tours }, { data: league }, players] = await Promise.all([
    tq.order('created_at'),
    supabase.from('leagues').select('overtime_type').eq('id', leagueId).maybeSingle(),
    // Names only — never rating/stamina.
    fetchAll<{ id: string; full_name: string; is_ghost: boolean }>((a, b) =>
      supabase.from('players').select('id, full_name, is_ghost').eq('league_id', leagueId).range(a, b)),
  ])
  const nightIds = (tours ?? []).map(t => t.id)
  const empty: FunData = {
    nights: [], matches: [], events: [], teams: [], teamPlayers: [],
    names: new Map(), goldenGoal: league?.overtime_type === 'GOLDEN_GOAL',
  }
  if (nightIds.length === 0) return empty

  const [matches, teams, teamPlayers] = await Promise.all([
    fetchAll<Match>((a, b) => supabase.from('matches').select('*')
      .in('tournament_id', nightIds).eq('status', 'completed').order('created_at').range(a, b)),
    fetchAll<Team>((a, b) => supabase.from('teams').select('*').in('tournament_id', nightIds).range(a, b)),
    fetchAll<FunData['teamPlayers'][number]>((a, b) => supabase.from('team_players')
      .select('player_id, team_id, tournament_id').in('tournament_id', nightIds).range(a, b)),
    Promise.resolve([] as MatchEvent[]),
  ])
  // One night: ask for its few games directly. Longer periods: every event in
  // the league (joined through matches), filtered below.
  const events = matches.length <= 60
    ? (matches.length === 0 ? [] : await fetchAll<MatchEvent>((a, b) => supabase.from('match_events')
        .select('*').in('match_id', matches.map(m => m.id)).range(a, b)))
    : await fetchAll<MatchEvent>((a, b) => supabase.from('match_events')
        .select('*, matches!inner(league_id)').eq('matches.league_id', leagueId).range(a, b))

  const matchIds = new Set(matches.map(m => m.id))
  const ghosts   = new Set(players.filter(p => p.is_ghost).map(p => p.id))
  const playedNights = new Set(matches.map(m => m.tournament_id))

  return {
    nights:      (tours ?? []).filter(t => playedNights.has(t.id)),
    matches:     matches.filter(m => m.home_score != null && m.away_score != null),
    events:      events.filter(e => matchIds.has(e.match_id)),
    teams,
    teamPlayers: teamPlayers.filter(tp => !ghosts.has(tp.player_id)),
    names:       new Map(players.filter(p => !p.is_ghost).map(p => [p.id, p.full_name])),
    goldenGoal:  league?.overtime_type === 'GOLDEN_GOAL',
  }
}

// ── Computing ────────────────────────────────────────────────────────────────

const isOwnGoal = (e: MatchEvent) => e.description === 'own_goal'

function ranked(counts: Map<string, number>, names: Map<string, string>, top = 3): Counted[] {
  return [...counts.entries()]
    .filter(([id, n]) => n > 0 && names.has(id))
    .map(([id, count]) => ({ id, name: names.get(id)!, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, top)
}

const bump = (m: Map<string, number>, k: string, by = 1) => m.set(k, (m.get(k) ?? 0) + by)

export function computeFunStats(d: FunData): FunStats {
  const nightById = new Map(d.nights.map(n => [n.id, n]))
  const teamById  = new Map(d.teams.map(t => [t.id, t]))
  const eventsByMatch = new Map<string, MatchEvent[]>()
  for (const e of d.events) {
    const list = eventsByMatch.get(e.match_id) ?? []
    list.push(e); eventsByMatch.set(e.match_id, list)
  }
  const rosters = new Map<string, string[]>()   // team_id → players
  for (const tp of d.teamPlayers) {
    const list = rosters.get(tp.team_id) ?? []
    list.push(tp.player_id); rosters.set(tp.team_id, list)
  }

  let goals = 0, goldenGoals = 0, shootouts = 0, cleanSheets = 0
  const nightGames = new Map<string, number>(), nightGoals = new Map<string, number>()
  const golden = new Map<string, number>(), braces = new Map<string, number>()
  const playerNightGoals = new Map<string, number>()   // `${player}|${night}`
  const duo = new Map<string, number>()                // `${assister}|${scorer}`
  const pairW = new Map<string, number>(), pairGp = new Map<string, number>()

  for (const m of d.matches) {
    const night = m.tournament_id!
    const evs   = eventsByMatch.get(m.id) ?? []
    const goalEvs = evs.filter(e => e.event_type === 'goal')
    const homeGoals = goalEvs.filter(e => e.team_id === m.home_team_id).length
    const awayGoals = goalEvs.length - homeGoals

    goals += goalEvs.length
    bump(nightGames, night); bump(nightGoals, night, goalEvs.length)
    if (m.victory_condition === 'PENALTIES') shootouts++
    if (homeGoals === 0 || awayGoals === 0) cleanSheets++

    // A shootout is a draw for results; otherwise the higher score won.
    const winner =
      m.victory_condition === 'PENALTIES' || m.home_score === m.away_score ? null
        : m.home_score! > m.away_score! ? m.home_team_id : m.away_team_id

    // Golden goal: only when it's certain who scored it — the winner scored
    // once in the game, or every one of their goals was by the same player.
    if (m.victory_condition === 'OVERTIME' && d.goldenGoal && winner) {
      goldenGoals++
      const wg = goalEvs.filter(e => e.team_id === winner)
      const scorers = new Set(wg.map(e => isOwnGoal(e) ? null : e.player_id))
      const only = scorers.size === 1 ? [...scorers][0] : null
      if (only) bump(golden, only)
    }

    // Per-player goals in this game → braces and best night.
    const perPlayer = new Map<string, number>()
    for (const e of goalEvs) if (e.player_id && !isOwnGoal(e)) bump(perPlayer, e.player_id)
    for (const [p, n] of perPlayer) {
      if (n >= 2) bump(braces, p)
      bump(playerNightGoals, `${p}|${night}`, n)
    }

    // Assist → scorer: the app saves a goal and its assist in one insert, so
    // they share team, minute and created_at.
    for (const a of evs.filter(e => e.event_type === 'assist' && e.player_id)) {
      const g = goalEvs.find(x => x.team_id === a.team_id && x.minute === a.minute && x.created_at === a.created_at)
        ?? goalEvs.find(x => x.team_id === a.team_id && x.minute === a.minute)
      if (g?.player_id && !isOwnGoal(g) && g.player_id !== a.player_id) bump(duo, `${a.player_id}|${g.player_id}`)
    }

    // Teammates: every pair on each side.
    for (const side of [m.home_team_id, m.away_team_id]) {
      const roster = (rosters.get(side) ?? []).filter(p => d.names.has(p)).sort()
      for (let i = 0; i < roster.length; i++) {
        for (let j = i + 1; j < roster.length; j++) {
          const key = `${roster[i]}|${roster[j]}`
          bump(pairGp, key)
          if (winner === side) bump(pairW, key)
        }
      }
    }
  }

  // Busiest night = most goals (then most games).
  let busiestNight: FunStats['busiestNight'] = null
  for (const n of d.nights) {
    const g = nightGoals.get(n.id) ?? 0, games = nightGames.get(n.id) ?? 0
    if (!busiestNight || g > busiestNight.goals || (g === busiestNight.goals && games > busiestNight.games)) {
      busiestNight = { night: n, games, goals: g }
    }
  }

  const bestNight = [...playerNightGoals.entries()]
    .map(([k, goals]) => {
      const [id, nightId] = k.split('|')
      return { id, name: d.names.get(id) ?? '', goals, night: nightById.get(nightId)! }
    })
    .filter(r => r.name && r.night && r.goals >= 2)
    .sort((a, b) => b.goals - a.goals || a.night.created_at.localeCompare(b.night.created_at))
    .slice(0, 3)

  const assistDuos = [...duo.entries()]
    .map(([k, count]) => {
      const [a, s] = k.split('|')
      return { assister: d.names.get(a) ?? '', scorer: d.names.get(s) ?? '', count }
    })
    .filter(r => r.assister && r.scorer && r.count >= 2)
    .sort((x, y) => y.count - x.count)
    .slice(0, 3)

  // Pairs need at least half the games of the pair that played together most,
  // so one lucky night can't top it.
  const mostTogether = Math.max(0, ...pairGp.values())
  const minTogether  = Math.max(4, Math.ceil(mostTogether / 2))
  const teammates = [...pairGp.entries()]
    .filter(([, gp]) => gp >= minTogether)
    .map(([k, gp]) => {
      const [a, b] = k.split('|')
      return { a: d.names.get(a)!, b: d.names.get(b)!, w: pairW.get(k) ?? 0, gp, min: minTogether }
    })
    .filter(r => r.w > 0)
    .sort((x, y) => y.w / y.gp - x.w / x.gp || y.gp - x.gp)
    .slice(0, 3)

  // King of the Hill: most games in a row on the pitch in one night.
  let kingOfHill: FunStats['kingOfHill'] = null
  const byNight = new Map<string, Match[]>()
  for (const m of d.matches) {
    const list = byNight.get(m.tournament_id!) ?? []
    list.push(m); byNight.set(m.tournament_id!, list)
  }
  for (const [nightId, ms] of byNight) {
    ms.sort((a, b) => a.created_at.localeCompare(b.created_at))
    let prev = new Map<string, number>()
    for (const m of ms) {
      const cur = new Map<string, number>()
      for (const t of [m.home_team_id, m.away_team_id]) {
        const run = (prev.get(t) ?? 0) + 1
        cur.set(t, run)
        const team = teamById.get(t), night = nightById.get(nightId)
        if (team && night && run > (kingOfHill?.count ?? 0)) {
          kingOfHill = {
            team, count: run, night,
            players: (rosters.get(t) ?? []).map(p => d.names.get(p)).filter((n): n is string => !!n),
          }
        }
      }
      prev = cur
    }
  }
  if (kingOfHill && kingOfHill.count < 3) kingOfHill = null

  // Iron man: played every night of the period, and longest run of nights in a row.
  const nightsOf = new Map<string, Set<string>>()
  for (const tp of d.teamPlayers) {
    if (!d.names.has(tp.player_id) || !nightById.has(tp.tournament_id)) continue
    const set = nightsOf.get(tp.player_id) ?? new Set<string>()
    set.add(tp.tournament_id); nightsOf.set(tp.player_id, set)
  }
  const everyNight = d.nights.length >= 3
    ? [...nightsOf.entries()].filter(([, s]) => s.size === d.nights.length).map(([p]) => d.names.get(p)!).sort()
    : []
  const runs = new Map<string, number>()
  for (const [p, set] of nightsOf) {
    let run = 0, best = 0
    for (const n of d.nights) { run = set.has(n.id) ? run + 1 : 0; best = Math.max(best, run) }
    runs.set(p, best)
  }

  return {
    games: d.matches.length,
    goals,
    goalsPerGame: d.matches.length ? goals / d.matches.length : 0,
    goldenGoals,
    shootouts,
    cleanSheetPct: d.matches.length ? cleanSheets / d.matches.length : 0,
    busiestNight: busiestNight && busiestNight.games > 0 && d.nights.length > 1 ? busiestNight : null,
    goldenGoalKing: ranked(golden, d.names),
    braces: ranked(braces, d.names),
    bestNight,
    assistDuos,
    teammates,
    kingOfHill,
    ironMan: {
      everyNight,
      longestRun: d.nights.length >= 3 ? ranked(runs, d.names).filter(r => r.count >= 2) : [],
    },
  }
}
