import { test } from '@japa/runner'
import { seasonClosedMessage } from '#integrations/whatsapp/templates/season_closed'

const r = (
  position: number,
  name: string,
  emoji: string,
  totalPoints: number,
  exactScoresCount: number
) => ({ userId: name, name, emoji, totalPoints, exactScoresCount, position })

test.group('templates/season_closed', () => {
  test('ranking real de 2026: campeão no desempate, pódio e empate no 4º', ({ assert }) => {
    const text = seasonClosedMessage({
      seasonName: 'Brasileirão Série A 2026',
      nextYear: 2027,
      ranking: [
        r(1, 'Davi', '🤴🏽', 24, 4),
        r(2, 'Helvécio', '🥶', 24, 3),
        r(3, 'Gualter', '🫪', 23, 2),
        r(4, 'Lennon', '🤤', 18, 2),
        r(4, 'Marcelo', '🤡', 18, 2),
        r(6, 'Froydeh', '🤫', 18, 1),
        r(7, 'Bruno', '🍆', 13, 1),
      ],
    })
    assert.equal(
      text,
      '🏆 FIM DE TEMPORADA — Brasileirão Série A 2026 🏆\n\n' +
        '👑 CAMPEÃO: Davi 🤴🏽\n24 pts · 4 placares exatos\nLevou no desempate! 🔥\n\n' +
        '🥈 Helvécio 🥶 — 24 pts (3 exatos)\n🥉 Gualter 🫪 — 23 pts (2 exatos)\n\n' +
        'Classificação final:\n4. Lennon 🤤 — 18 pts (2 exatos)\n4. Marcelo 🤡 — 18 pts (2 exatos)\n' +
        '6. Froydeh 🤫 — 18 pts (1 exato)\n7. Bruno 🍆 — 13 pts (1 exato)\n\n' +
        'Temporada encerrada. Até 2027! 👋'
    )
  })

  test('sem empate em pontos no topo não mostra linha de desempate', ({ assert }) => {
    const text = seasonClosedMessage({
      seasonName: 'S',
      nextYear: 2027,
      ranking: [r(1, 'A', '⚽', 30, 1), r(2, 'B', '🐍', 20, 5)],
    })
    assert.notInclude(text, 'desempate')
  })

  test('empate total no 1º: título dividido, sem 🥈, 🥉 na posição 3', ({ assert }) => {
    const text = seasonClosedMessage({
      seasonName: 'S',
      nextYear: 2027,
      ranking: [r(1, 'Ana', '🦊', 24, 4), r(1, 'Davi', '🤴🏽', 24, 4), r(3, 'Bia', '🐺', 20, 1)],
    })
    assert.include(text, '👑 CAMPEÕES: Ana 🦊 e Davi 🤴🏽\n24 pts · 4 placares exatos')
    assert.notInclude(text, '🥈')
    assert.include(text, '🥉 Bia 🐺 — 20 pts (1 exato)')
    assert.notInclude(text, 'desempate')
  })

  test('três campeões empatados listam com vírgula e "e"', ({ assert }) => {
    const text = seasonClosedMessage({
      seasonName: 'S',
      nextYear: 2027,
      ranking: [r(1, 'A', '⚽', 10, 2), r(1, 'B', '🐍', 10, 2), r(1, 'C', '🦊', 10, 2)],
    })
    assert.include(text, '👑 CAMPEÕES: A ⚽, B 🐍 e C 🦊\n10 pts · 2 placares exatos')
  })

  test('menos de 4 participantes omite a classificação final', ({ assert }) => {
    const text = seasonClosedMessage({
      seasonName: 'S',
      nextYear: 2027,
      ranking: [r(1, 'A', '⚽', 3, 1), r(2, 'B', '🐍', 1, 0)],
    })
    assert.notInclude(text, 'Classificação final')
    assert.notInclude(text, '🥉')
    assert.include(text, '🥈 B 🐍 — 1 pt (0 exatos)')
  })
})
