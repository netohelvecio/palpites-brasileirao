import type { DateTime } from 'luxon'
import { assignPositions, sortRanking, type RankedEntry } from '#services/ranking_service'

export const PREVIOUS_ORGANIZER_NAME = 'Gualter'

const MAX_HIGHLIGHTS = 3
const MAX_LOWLIGHTS = 2

export interface WrappedGuessInput {
  userId: string
  roundNumber: number
  homeTeam: string
  awayTeam: string
  finalHome: number
  finalAway: number
  guessHome: number
  guessAway: number
  points: number
  isExact: boolean
  pointsMultiplier: number
  kickoffAt: DateTime
  createdAt: DateTime
}

export interface WrappedParticipantInput {
  userId: string
  name: string
  emoji: string
  totalPoints: number
  exactScoresCount: number
}

export interface WrappedSeasonInput {
  name: string
  year: number
}

export interface OutcomeDistribution {
  home: number
  draw: number
  away: number
}

export type WrappedHighlightKind = 'exact' | 'only_scorer' | 'double_round'

export interface WrappedHighlight {
  round: number
  match: string
  guess: string
  points: number
  kind: WrappedHighlightKind
}

export interface WrappedLowlight {
  round: number
  match: string
  guess: string
}

export interface WrappedTrackedStats {
  guessesCount: number
  roundsMissed: number
  points: number
  exactHits: number
  outcomeHits: number
  zeroes: number
  longestZeroStreak: number
  longestScoringStreak: number
  avgHoursBeforeKickoff: number
  mostRepeatedScore: { score: string; times: number } | null
  betDistribution: OutcomeDistribution
  avgGoalsGuessed: number
  highlights: WrappedHighlight[]
  lowlights: WrappedLowlight[]
}

export interface WrappedStats {
  season: {
    name: string
    year: number
    firstTrackedRound: number
    lastRound: number
    trackedRoundsCount: number
    participantsCount: number
    championName: string
    previousOrganizerName: typeof PREVIOUS_ORGANIZER_NAME
  }
  participant: {
    name: string
    emoji: string
    finalPosition: number
    isChampion: boolean
    totalPoints: number
    exactScoresTotal: number
    decidedByTiebreak: boolean
    sharedPosition: boolean
  }
  tracked: WrappedTrackedStats
  realWorld: {
    outcomeDistribution: OutcomeDistribution
    avgGoals: number
  }
  groupRanks: {
    trackedPoints: number
    exactHits: number
    zeroes: number
    avgHoursBeforeKickoff: number
  }
}

export interface BuildWrappedStatsInput {
  season: WrappedSeasonInput
  participants: WrappedParticipantInput[]
  guesses: WrappedGuessInput[]
}

const HIGHLIGHT_PRIORITY: WrappedHighlightKind[] = ['only_scorer', 'exact', 'double_round']

function roundToOneDecimal(value: number): number {
  return Math.round(value * 10) / 10
}

function average(values: number[]): number {
  if (values.length === 0) return 0
  return roundToOneDecimal(values.reduce((sum, value) => sum + value, 0) / values.length)
}

function outcomeOf(home: number, away: number): keyof OutcomeDistribution {
  if (home > away) return 'home'
  if (home < away) return 'away'
  return 'draw'
}

function distributionOf(scores: Array<[number, number]>): OutcomeDistribution {
  const distribution: OutcomeDistribution = { home: 0, draw: 0, away: 0 }
  for (const [home, away] of scores) distribution[outcomeOf(home, away)]++
  return distribution
}

function matchLabel(guess: WrappedGuessInput): string {
  return `${guess.homeTeam} ${guess.finalHome}x${guess.finalAway} ${guess.awayTeam}`
}

function guessLabel(guess: WrappedGuessInput): string {
  return `${guess.guessHome}x${guess.guessAway}`
}

function byRound(a: WrappedGuessInput, b: WrappedGuessInput): number {
  return a.roundNumber - b.roundNumber
}

function competitionRank(values: number[], value: number): number {
  return 1 + values.filter((other) => other > value).length
}

function longestStreak(guesses: WrappedGuessInput[], matches: (g: WrappedGuessInput) => boolean) {
  let longest = 0
  let current = 0
  for (const guess of guesses) {
    current = matches(guess) ? current + 1 : 0
    longest = Math.max(longest, current)
  }
  return longest
}

function hoursBeforeKickoff(guess: WrappedGuessInput): number {
  return guess.kickoffAt.diff(guess.createdAt, 'hours').hours
}

function mostRepeatedScore(guesses: WrappedGuessInput[]): WrappedTrackedStats['mostRepeatedScore'] {
  const counts = new Map<string, number>()
  for (const guess of guesses) {
    const score = guessLabel(guess)
    counts.set(score, (counts.get(score) ?? 0) + 1)
  }
  let best: { score: string; times: number } | null = null
  for (const [score, times] of counts) {
    if (!best || times > best.times) best = { score, times }
  }
  return best && best.times >= 2 ? best : null
}

function groupByRound(guesses: WrappedGuessInput[]): Map<number, WrappedGuessInput[]> {
  const rounds = new Map<number, WrappedGuessInput[]>()
  for (const guess of [...guesses].sort(byRound)) {
    rounds.set(guess.roundNumber, [...(rounds.get(guess.roundNumber) ?? []), guess])
  }
  return rounds
}

function othersInRound(
  guess: WrappedGuessInput,
  rounds: Map<number, WrappedGuessInput[]>
): WrappedGuessInput[] {
  return (rounds.get(guess.roundNumber) ?? []).filter((other) => other.userId !== guess.userId)
}

function highlightKindOf(
  guess: WrappedGuessInput,
  rounds: Map<number, WrappedGuessInput[]>
): WrappedHighlightKind | null {
  if (guess.points <= 0) return null
  const others = othersInRound(guess, rounds)
  if (others.length > 0 && others.every((other) => other.points === 0)) return 'only_scorer'
  if (guess.isExact) return 'exact'
  if (guess.pointsMultiplier > 1) return 'double_round'
  return null
}

function highlightsFor(
  guesses: WrappedGuessInput[],
  rounds: Map<number, WrappedGuessInput[]>
): WrappedHighlight[] {
  return guesses
    .flatMap((guess) => {
      const kind = highlightKindOf(guess, rounds)
      if (!kind) return []
      return [
        {
          round: guess.roundNumber,
          match: matchLabel(guess),
          guess: guessLabel(guess),
          points: guess.points,
          kind,
        },
      ]
    })
    .sort(
      (a, b) =>
        HIGHLIGHT_PRIORITY.indexOf(a.kind) - HIGHLIGHT_PRIORITY.indexOf(b.kind) || a.round - b.round
    )
    .slice(0, MAX_HIGHLIGHTS)
}

function lowlightsFor(
  guesses: WrappedGuessInput[],
  rounds: Map<number, WrappedGuessInput[]>
): WrappedLowlight[] {
  return guesses
    .filter((guess) => {
      if (guess.points !== 0) return false
      const others = othersInRound(guess, rounds)
      return others.length > 0 && others.every((other) => other.points > 0)
    })
    .slice(0, MAX_LOWLIGHTS)
    .map((guess) => ({
      round: guess.roundNumber,
      match: matchLabel(guess),
      guess: guessLabel(guess),
    }))
}

function trackedStats(
  guesses: WrappedGuessInput[],
  rounds: Map<number, WrappedGuessInput[]>
): WrappedTrackedStats {
  return {
    guessesCount: guesses.length,
    roundsMissed: rounds.size - guesses.length,
    points: guesses.reduce((sum, guess) => sum + guess.points, 0),
    exactHits: guesses.filter((guess) => guess.isExact).length,
    outcomeHits: guesses.filter((guess) => guess.points > 0 && !guess.isExact).length,
    zeroes: guesses.filter((guess) => guess.points === 0).length,
    longestZeroStreak: longestStreak(guesses, (guess) => guess.points === 0),
    longestScoringStreak: longestStreak(guesses, (guess) => guess.points > 0),
    avgHoursBeforeKickoff: average(guesses.map(hoursBeforeKickoff)),
    mostRepeatedScore: mostRepeatedScore(guesses),
    betDistribution: distributionOf(guesses.map((guess) => [guess.guessHome, guess.guessAway])),
    avgGoalsGuessed: average(guesses.map((guess) => guess.guessHome + guess.guessAway)),
    highlights: highlightsFor(guesses, rounds),
    lowlights: lowlightsFor(guesses, rounds),
  }
}

function realWorldStats(rounds: Map<number, WrappedGuessInput[]>): WrappedStats['realWorld'] {
  const matches = [...rounds.values()].map(([guess]) => guess)
  return {
    outcomeDistribution: distributionOf(matches.map((match) => [match.finalHome, match.finalAway])),
    avgGoals: average(matches.map((match) => match.finalHome + match.finalAway)),
  }
}

function participantStats(entry: RankedEntry, ranked: RankedEntry[]): WrappedStats['participant'] {
  const others = ranked.filter((other) => other.userId !== entry.userId)
  return {
    name: entry.name,
    emoji: entry.emoji,
    finalPosition: entry.position,
    isChampion: entry.position === 1,
    totalPoints: entry.totalPoints,
    exactScoresTotal: entry.exactScoresCount,
    decidedByTiebreak: others.some(
      (other) => other.totalPoints === entry.totalPoints && other.position !== entry.position
    ),
    sharedPosition: others.some((other) => other.position === entry.position),
  }
}

function groupRanksFor(
  tracked: WrappedTrackedStats,
  allTracked: WrappedTrackedStats[]
): WrappedStats['groupRanks'] {
  const rankBy = (pick: (stats: WrappedTrackedStats) => number) =>
    competitionRank(allTracked.map(pick), pick(tracked))
  return {
    trackedPoints: rankBy((stats) => stats.points),
    exactHits: rankBy((stats) => stats.exactHits),
    zeroes: rankBy((stats) => stats.zeroes),
    avgHoursBeforeKickoff: rankBy((stats) => stats.avgHoursBeforeKickoff),
  }
}

function seasonStats(
  season: WrappedSeasonInput,
  ranked: RankedEntry[],
  rounds: Map<number, WrappedGuessInput[]>
): WrappedStats['season'] {
  const roundNumbers = [...rounds.keys()]
  return {
    name: season.name,
    year: season.year,
    firstTrackedRound: roundNumbers.length > 0 ? Math.min(...roundNumbers) : 0,
    lastRound: roundNumbers.length > 0 ? Math.max(...roundNumbers) : 0,
    trackedRoundsCount: roundNumbers.length,
    participantsCount: ranked.length,
    championName: ranked
      .filter((entry) => entry.position === 1)
      .map((entry) => entry.name)
      .join(' e '),
    previousOrganizerName: PREVIOUS_ORGANIZER_NAME,
  }
}

export function buildWrappedStats(input: BuildWrappedStatsInput): Map<string, WrappedStats> {
  const rounds = groupByRound(input.guesses)
  const ranked = assignPositions(sortRanking(input.participants))
  const season = seasonStats(input.season, ranked, rounds)
  const realWorld = realWorldStats(rounds)
  const sortedGuesses = [...input.guesses].sort(byRound)
  const trackedByUser = new Map(
    ranked.map((entry) => [
      entry.userId,
      trackedStats(
        sortedGuesses.filter((guess) => guess.userId === entry.userId),
        rounds
      ),
    ])
  )
  const allTracked = [...trackedByUser.values()]

  return new Map(
    ranked.map((entry) => {
      const tracked = trackedByUser.get(entry.userId)!
      return [
        entry.userId,
        {
          season,
          participant: participantStats(entry, ranked),
          tracked,
          realWorld,
          groupRanks: groupRanksFor(tracked, allTracked),
        },
      ]
    })
  )
}
