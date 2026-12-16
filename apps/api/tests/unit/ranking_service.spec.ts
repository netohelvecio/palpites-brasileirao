import { test } from '@japa/runner'
import { assignPositions, sortRanking } from '#services/ranking_service'

test.group('RankingService', () => {
  test('ordena por pontos desc', ({ assert }) => {
    const r = sortRanking([
      { userId: 'a', name: 'A', emoji: '⚽', totalPoints: 10, exactScoresCount: 1 },
      { userId: 'b', name: 'B', emoji: '🐍', totalPoints: 20, exactScoresCount: 0 },
    ])
    assert.deepEqual(
      r.map((e) => e.userId),
      ['b', 'a']
    )
  })

  test('desempate por exactScoresCount desc', ({ assert }) => {
    const r = sortRanking([
      { userId: 'a', name: 'A', emoji: '⚽', totalPoints: 10, exactScoresCount: 1 },
      { userId: 'b', name: 'B', emoji: '🐍', totalPoints: 10, exactScoresCount: 3 },
    ])
    assert.deepEqual(
      r.map((e) => e.userId),
      ['b', 'a']
    )
  })

  test('estabilidade em empate total', ({ assert }) => {
    const r = sortRanking([
      { userId: 'a', name: 'A', emoji: '⚽', totalPoints: 10, exactScoresCount: 1 },
      { userId: 'b', name: 'B', emoji: '🐍', totalPoints: 10, exactScoresCount: 1 },
    ])
    assert.deepEqual(
      r.map((e) => e.userId),
      ['a', 'b']
    )
  })
})

const e = (userId: string, name: string, totalPoints: number, exactScoresCount: number) => ({
  userId,
  name,
  emoji: '⚽',
  totalPoints,
  exactScoresCount,
})

test.group('assignPositions', () => {
  test('posições sequenciais sem empate', ({ assert }) => {
    const r = assignPositions([e('a', 'A', 30, 1), e('b', 'B', 20, 1), e('c', 'C', 10, 1)])
    assert.deepEqual(
      r.map((x) => x.position),
      [1, 2, 3]
    )
  })

  test('empate só em pontos não divide posição', ({ assert }) => {
    const r = assignPositions(sortRanking([e('h', 'Helvécio', 24, 3), e('d', 'Davi', 24, 4)]))
    assert.deepEqual(
      r.map((x) => [x.name, x.position]),
      [
        ['Davi', 1],
        ['Helvécio', 2],
      ]
    )
  })

  test('empate total divide a posição e pula a seguinte, ordem alfabética no empate', ({
    assert,
  }) => {
    const r = assignPositions([
      e('g', 'Gualter', 23, 2),
      e('m', 'Marcelo', 18, 2),
      e('l', 'Lennon', 18, 2),
      e('b', 'Bruno', 13, 1),
    ])
    assert.deepEqual(
      r.map((x) => [x.name, x.position]),
      [
        ['Gualter', 1],
        ['Lennon', 2],
        ['Marcelo', 2],
        ['Bruno', 4],
      ]
    )
  })

  test('lista vazia', ({ assert }) => {
    assert.deepEqual(assignPositions([]), [])
  })
})
