import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import {
  buildWrappedStats,
  type WrappedGuessInput,
  type WrappedParticipantInput,
} from '#services/season_wrapped_stats'

const SEASON = { name: 'Brasileirão Série A 2026', year: 2026 }
const BASE_KICKOFF = DateTime.fromISO('2026-06-01T19:00:00Z')

interface GuessSpec {
  userId: string
  round: number
  home: string
  away: string
  final: [number, number]
  guess: [number, number]
  points: number
  isExact?: boolean
  multiplier?: number
  hoursBefore?: number
}

function guess(spec: GuessSpec): WrappedGuessInput {
  const kickoffAt = BASE_KICKOFF.plus({ days: spec.round * 7 })
  return {
    userId: spec.userId,
    roundNumber: spec.round,
    homeTeam: spec.home,
    awayTeam: spec.away,
    finalHome: spec.final[0],
    finalAway: spec.final[1],
    guessHome: spec.guess[0],
    guessAway: spec.guess[1],
    points: spec.points,
    isExact: spec.isExact ?? false,
    pointsMultiplier: spec.multiplier ?? 1,
    kickoffAt,
    createdAt: kickoffAt.minus({ hours: spec.hoursBefore ?? 1 }),
  }
}

function participant(
  userId: string,
  name: string,
  totalPoints: number,
  exactScoresCount: number
): WrappedParticipantInput {
  return { userId, name, emoji: '⚽', totalPoints, exactScoresCount }
}

const R10 = { round: 10, home: 'Flamengo', away: 'Palmeiras', final: [2, 1] as [number, number] }
const R11 = { round: 11, home: 'Coritiba', away: 'Palmeiras', final: [1, 3] as [number, number] }
const R13 = {
  round: 13,
  home: 'Botafogo',
  away: 'Santos',
  final: [1, 1] as [number, number],
  multiplier: 2,
}
const R14 = { round: 14, home: 'Bahia', away: 'Vasco', final: [0, 2] as [number, number] }

const MAIN_PARTICIPANTS = [
  participant('ana', 'Ana', 40, 5),
  participant('bia', 'Bia', 20, 1),
  participant('caio', 'Caio', 30, 4),
]

const MAIN_GUESSES: WrappedGuessInput[] = [
  guess({ ...R10, userId: 'ana', guess: [2, 1], points: 3, isExact: true, hoursBefore: 48 }),
  guess({ ...R10, userId: 'bia', guess: [1, 0], points: 1, hoursBefore: 10 }),
  guess({ ...R10, userId: 'caio', guess: [0, 2], points: 0 }),
  guess({ ...R11, userId: 'ana', guess: [0, 0], points: 0, hoursBefore: 24 }),
  guess({ ...R11, userId: 'bia', guess: [1, 1], points: 0, hoursBefore: 10 }),
  guess({ ...R11, userId: 'caio', guess: [1, 3], points: 3, isExact: true }),
  guess({ ...R13, userId: 'ana', guess: [1, 1], points: 6, isExact: true, hoursBefore: 24 }),
  guess({ ...R13, userId: 'bia', guess: [0, 0], points: 2, hoursBefore: 10 }),
  guess({ ...R13, userId: 'caio', guess: [2, 1], points: 0 }),
  guess({ ...R14, userId: 'ana', guess: [0, 1], points: 1, hoursBefore: 24 }),
  guess({ ...R14, userId: 'caio', guess: [0, 2], points: 3, isExact: true }),
]

function buildMain() {
  return buildWrappedStats({
    season: SEASON,
    participants: MAIN_PARTICIPANTS,
    guesses: MAIN_GUESSES,
  })
}

test.group('buildWrappedStats — temporada', () => {
  test('período rastreado ignora rounds sem nenhum palpite', ({ assert }) => {
    const stats = buildMain().get('ana')!
    assert.deepEqual(stats.season, {
      name: 'Brasileirão Série A 2026',
      year: 2026,
      firstTrackedRound: 10,
      lastRound: 14,
      trackedRoundsCount: 4,
      participantsCount: 3,
      championName: 'Ana',
      previousOrganizerName: 'Gualter',
    })
  })

  test('devolve um item por participante', ({ assert }) => {
    assert.sameMembers([...buildMain().keys()], ['ana', 'bia', 'caio'])
  })

  test('realWorld conta um jogo por round rastreado', ({ assert }) => {
    assert.deepEqual(buildMain().get('bia')!.realWorld, {
      outcomeDistribution: { home: 1, draw: 1, away: 2 },
      avgGoals: 2.8,
    })
  })
})

test.group('buildWrappedStats — participant', () => {
  test('marca desempate por exatos e posição dividida', ({ assert }) => {
    const result = buildWrappedStats({
      season: SEASON,
      participants: [
        participant('ana', 'Ana', 20, 3),
        participant('bia', 'Bia', 20, 1),
        participant('dani', 'Dani', 15, 2),
        participant('caio', 'Caio', 15, 2),
      ],
      guesses: [],
    })

    assert.deepEqual(result.get('ana')!.participant, {
      name: 'Ana',
      emoji: '⚽',
      finalPosition: 1,
      isChampion: true,
      totalPoints: 20,
      exactScoresTotal: 3,
      decidedByTiebreak: true,
      sharedPosition: false,
    })
    assert.include(result.get('bia')!.participant, {
      finalPosition: 2,
      isChampion: false,
      decidedByTiebreak: true,
      sharedPosition: false,
    })
    assert.include(result.get('caio')!.participant, {
      finalPosition: 3,
      decidedByTiebreak: false,
      sharedPosition: true,
    })
    assert.include(result.get('dani')!.participant, {
      finalPosition: 3,
      decidedByTiebreak: false,
      sharedPosition: true,
    })
    assert.equal(result.get('caio')!.season.championName, 'Ana')
  })

  test('título dividido une os campeões com " e "', ({ assert }) => {
    const result = buildWrappedStats({
      season: SEASON,
      participants: [
        participant('bia', 'Bia', 20, 2),
        participant('ana', 'Ana', 20, 2),
        participant('caio', 'Caio', 10, 0),
      ],
      guesses: [],
    })

    assert.equal(result.get('caio')!.season.championName, 'Ana e Bia')
    assert.isTrue(result.get('bia')!.participant.isChampion)
    assert.isTrue(result.get('ana')!.participant.sharedPosition)
  })
})

test.group('buildWrappedStats — tracked', () => {
  test('contagens do período rastreado', ({ assert }) => {
    const result = buildMain()
    assert.include(result.get('ana')!.tracked, {
      guessesCount: 4,
      roundsMissed: 0,
      points: 10,
      exactHits: 2,
      outcomeHits: 1,
      zeroes: 1,
    })
    assert.include(result.get('bia')!.tracked, {
      guessesCount: 3,
      roundsMissed: 1,
      points: 3,
      exactHits: 0,
      outcomeHits: 2,
      zeroes: 1,
    })
  })

  test('streaks seguem a ordem dos rounds e ignoram rounds sem palpite dele', ({ assert }) => {
    const match = { home: 'Flamengo', away: 'Palmeiras', final: [1, 0] as [number, number] }
    const result = buildWrappedStats({
      season: SEASON,
      participants: [participant('ana', 'Ana', 3, 1), participant('bia', 'Bia', 0, 0)],
      guesses: [
        guess({ ...match, round: 4, userId: 'ana', guess: [1, 0], points: 3, isExact: true }),
        guess({ ...match, round: 1, userId: 'ana', guess: [0, 0], points: 0 }),
        guess({ ...match, round: 2, userId: 'bia', guess: [0, 0], points: 0 }),
        guess({ ...match, round: 3, userId: 'ana', guess: [0, 0], points: 0 }),
        guess({ ...match, round: 5, userId: 'ana', guess: [0, 0], points: 0 }),
      ],
    })

    assert.include(result.get('ana')!.tracked, {
      longestZeroStreak: 2,
      longestScoringStreak: 1,
    })
  })

  test('médias de horas e gols com 1 casa decimal', ({ assert }) => {
    const match = { home: 'Flamengo', away: 'Palmeiras', final: [1, 1] as [number, number] }
    const result = buildWrappedStats({
      season: SEASON,
      participants: [participant('ana', 'Ana', 0, 0), participant('bia', 'Bia', 0, 0)],
      guesses: [
        guess({ ...match, round: 1, userId: 'ana', guess: [2, 1], points: 0, hoursBefore: 48 }),
        guess({ ...match, round: 2, userId: 'ana', guess: [0, 0], points: 0, hoursBefore: 24 }),
        guess({ ...match, round: 1, userId: 'bia', guess: [1, 1], points: 1, hoursBefore: 1 }),
        guess({ ...match, round: 2, userId: 'bia', guess: [2, 2], points: 1, hoursBefore: 2 }),
        guess({ ...match, round: 3, userId: 'bia', guess: [3, 1], points: 0, hoursBefore: 2 }),
      ],
    })

    assert.include(result.get('ana')!.tracked, { avgHoursBeforeKickoff: 36, avgGoalsGuessed: 1.5 })
    assert.include(result.get('bia')!.tracked, {
      avgHoursBeforeKickoff: 1.7,
      avgGoalsGuessed: 3.3,
    })
  })

  test('distribuição dos palpites por resultado', ({ assert }) => {
    assert.deepEqual(buildMain().get('ana')!.tracked.betDistribution, {
      home: 1,
      draw: 2,
      away: 1,
    })
  })

  test('mostRepeatedScore', ({ assert }) => {
    const match = { home: 'Flamengo', away: 'Palmeiras', final: [0, 0] as [number, number] }
    const result = buildWrappedStats({
      season: SEASON,
      participants: [
        participant('ana', 'Ana', 0, 0),
        participant('bia', 'Bia', 0, 0),
        participant('caio', 'Caio', 0, 0),
      ],
      guesses: [
        guess({ ...match, round: 1, userId: 'ana', guess: [2, 1], points: 0 }),
        guess({ ...match, round: 2, userId: 'ana', guess: [1, 0], points: 0 }),
        guess({ ...match, round: 3, userId: 'ana', guess: [2, 1], points: 0 }),
        guess({ ...match, round: 1, userId: 'bia', guess: [2, 1], points: 0 }),
        guess({ ...match, round: 2, userId: 'bia', guess: [1, 0], points: 0 }),
        guess({ ...match, round: 4, userId: 'caio', guess: [1, 0], points: 0 }),
        guess({ ...match, round: 3, userId: 'caio', guess: [3, 3], points: 0 }),
        guess({ ...match, round: 2, userId: 'caio', guess: [3, 3], points: 0 }),
        guess({ ...match, round: 1, userId: 'caio', guess: [1, 0], points: 0 }),
      ],
    })

    assert.deepEqual(result.get('ana')!.tracked.mostRepeatedScore, { score: '2x1', times: 2 })
    assert.isNull(result.get('bia')!.tracked.mostRepeatedScore)
    assert.deepEqual(result.get('caio')!.tracked.mostRepeatedScore, { score: '1x0', times: 2 })
  })

  test('highlights priorizam only_scorer > exact > double_round', ({ assert }) => {
    const result = buildMain()

    assert.deepEqual(result.get('caio')!.tracked.highlights, [
      {
        round: 11,
        match: 'Coritiba 1x3 Palmeiras',
        guess: '1x3',
        points: 3,
        kind: 'only_scorer',
      },
      { round: 14, match: 'Bahia 0x2 Vasco', guess: '0x2', points: 3, kind: 'exact' },
    ])
    assert.deepEqual(
      result.get('ana')!.tracked.highlights.map((h) => [h.round, h.kind]),
      [
        [10, 'exact'],
        [13, 'exact'],
      ]
    )
    assert.deepEqual(result.get('bia')!.tracked.highlights, [
      { round: 13, match: 'Botafogo 1x1 Santos', guess: '0x0', points: 2, kind: 'double_round' },
    ])
  })

  test('highlights têm no máximo 3', ({ assert }) => {
    const match = { home: 'Flamengo', away: 'Palmeiras', final: [1, 0] as [number, number] }
    const result = buildWrappedStats({
      season: SEASON,
      participants: [participant('ana', 'Ana', 12, 4)],
      guesses: [4, 3, 2, 1].map((round) =>
        guess({ ...match, round, userId: 'ana', guess: [1, 0], points: 3, isExact: true })
      ),
    })

    assert.deepEqual(
      result.get('ana')!.tracked.highlights.map((h) => h.round),
      [1, 2, 3]
    )
  })

  test('only_scorer exige ao menos 2 palpiteiros no round', ({ assert }) => {
    const match = { home: 'Flamengo', away: 'Palmeiras', final: [1, 0] as [number, number] }
    const result = buildWrappedStats({
      season: SEASON,
      participants: [participant('ana', 'Ana', 1, 0)],
      guesses: [
        guess({ ...match, round: 1, userId: 'ana', guess: [1, 0], points: 3, isExact: true }),
      ],
    })

    assert.deepEqual(
      result.get('ana')!.tracked.highlights.map((h) => h.kind),
      ['exact']
    )
  })

  test('lowlights: só ele zerou aparece; todos zeraram não aparece', ({ assert }) => {
    const allZero = { home: 'Grêmio', away: 'Inter', final: [3, 3] as [number, number] }
    const result = buildWrappedStats({
      season: SEASON,
      participants: MAIN_PARTICIPANTS,
      guesses: [
        ...MAIN_GUESSES,
        guess({ ...allZero, round: 15, userId: 'ana', guess: [1, 0], points: 0 }),
        guess({ ...allZero, round: 15, userId: 'bia', guess: [1, 0], points: 0 }),
        guess({ ...allZero, round: 15, userId: 'caio', guess: [1, 0], points: 0 }),
      ],
    })

    assert.deepEqual(result.get('caio')!.tracked.lowlights, [
      { round: 10, match: 'Flamengo 2x1 Palmeiras', guess: '0x2' },
      { round: 13, match: 'Botafogo 1x1 Santos', guess: '2x1' },
    ])
    assert.deepEqual(result.get('ana')!.tracked.lowlights, [])
  })
})

test.group('buildWrappedStats — groupRanks', () => {
  test('ranking de competição com empate dividindo posição', ({ assert }) => {
    const result = buildMain()

    assert.deepEqual(result.get('ana')!.groupRanks, {
      trackedPoints: 1,
      exactHits: 1,
      zeroes: 2,
      avgHoursBeforeKickoff: 1,
    })
    assert.deepEqual(result.get('bia')!.groupRanks, {
      trackedPoints: 3,
      exactHits: 3,
      zeroes: 2,
      avgHoursBeforeKickoff: 2,
    })
    assert.deepEqual(result.get('caio')!.groupRanks, {
      trackedPoints: 2,
      exactHits: 1,
      zeroes: 1,
      avgHoursBeforeKickoff: 3,
    })
  })
})

test.group('buildWrappedStats — sem palpites', () => {
  test('participante só com score recebe tracked zerado', ({ assert }) => {
    const result = buildWrappedStats({
      season: SEASON,
      participants: [...MAIN_PARTICIPANTS, participant('dani', 'Dani', 12, 2)],
      guesses: MAIN_GUESSES,
    })
    const dani = result.get('dani')!

    assert.deepEqual(dani.tracked, {
      guessesCount: 0,
      roundsMissed: 4,
      points: 0,
      exactHits: 0,
      outcomeHits: 0,
      zeroes: 0,
      longestZeroStreak: 0,
      longestScoringStreak: 0,
      avgHoursBeforeKickoff: 0,
      mostRepeatedScore: null,
      betDistribution: { home: 0, draw: 0, away: 0 },
      avgGoalsGuessed: 0,
      highlights: [],
      lowlights: [],
    })
    assert.deepEqual(dani.groupRanks, {
      trackedPoints: 4,
      exactHits: 3,
      zeroes: 4,
      avgHoursBeforeKickoff: 4,
    })
    assert.include(dani.participant, { finalPosition: 4, totalPoints: 12 })
  })
})
