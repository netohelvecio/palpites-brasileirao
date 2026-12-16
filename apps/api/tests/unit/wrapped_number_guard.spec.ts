import { test } from '@japa/runner'
import { findInventedNumbers } from '#services/wrapped_number_guard'
import type { WrappedStats } from '#services/season_wrapped_stats'

function buildStats(): WrappedStats {
  return {
    season: {
      name: 'Brasileirão Série A 2026',
      year: 2026,
      firstTrackedRound: 5,
      lastRound: 38,
      trackedRoundsCount: 34,
      participantsCount: 10,
      championName: 'Ana',
      previousOrganizerName: 'Gualter',
    },
    participant: {
      name: 'Bia',
      emoji: '🦊',
      finalPosition: 3,
      isChampion: false,
      totalPoints: 42,
      exactScoresTotal: 6,
      decidedByTiebreak: false,
      sharedPosition: false,
    },
    tracked: {
      guessesCount: 30,
      roundsMissed: 4,
      points: 11,
      exactHits: 2,
      outcomeHits: 8,
      zeroes: 20,
      longestZeroStreak: 9,
      longestScoringStreak: 3,
      avgHoursBeforeKickoff: 22.7,
      mostRepeatedScore: { score: '2x1', times: 7 },
      betDistribution: { home: 18, draw: 4, away: 8 },
      avgGoalsGuessed: 2.6,
      highlights: [
        { round: 12, match: 'Coritiba 1x3 Palmeiras', guess: '1x3', points: 3, kind: 'exact' },
      ],
      lowlights: [],
    },
    realWorld: {
      outcomeDistribution: { home: 15, draw: 10, away: 9 },
      avgGoals: 2.4,
    },
    groupRanks: {
      trackedPoints: 5,
      exactHits: 4,
      zeroes: 1,
      avgHoursBeforeKickoff: 2,
    },
  }
}

test.group('findInventedNumbers', () => {
  test('aprova números e placares que estão nos stats', ({ assert }) => {
    assert.deepEqual(findInventedNumbers('você fez 11 pts e chutou 2x1 7 vezes', buildStats()), [])
  })

  test('aceita decimal com vírgula', ({ assert }) => {
    assert.deepEqual(findInventedNumbers('palpitou 22,7 horas antes do jogo', buildStats()), [])
  })

  test('reprova percentual inventado', ({ assert }) => {
    assert.deepEqual(findInventedNumbers('acertou 47% dos jogos', buildStats()), [47])
  })

  test('aceita o ano da temporada e o seguinte', ({ assert }) => {
    assert.deepEqual(findInventedNumbers('foi um 2026 duro, até 2027', buildStats()), [])
  })

  test('aceita o valor absoluto de um stat negativo', ({ assert }) => {
    const stats = buildStats()
    stats.tracked.avgHoursBeforeKickoff = -3.5

    assert.deepEqual(findInventedNumbers('palpitou 3,5 horas depois do apito', stats), [])
  })

  test('lista cada número inventado uma vez', ({ assert }) => {
    assert.deepEqual(findInventedNumbers('99 e 99 e 98', buildStats()), [99, 98])
  })
})
