import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import WhatsAppClient from '#integrations/whatsapp/whatsapp_client'
import SeasonCloserService from '#services/season_closer_service'
import { SeasonFactory } from '#factories/season_factory'
import { RoundFactory } from '#factories/round_factory'
import { ScoreFactory } from '#factories/score_factory'
import { UserFactory } from '#factories/user_factory'
import { FakeWhatsAppClient } from '#tests/helpers/whatsapp_mock'

async function withFakeWhatsApp<T>(run: (fake: FakeWhatsAppClient) => Promise<T>): Promise<T> {
  const fake = new FakeWhatsAppClient()
  app.container.swap(WhatsAppClient, () => fake)
  try {
    return await run(fake)
  } finally {
    app.container.restore(WhatsAppClient)
  }
}

async function createScore(seasonId: string, name: string, points: number, exacts: number) {
  const user = await UserFactory.merge({ name }).create()
  return ScoreFactory.merge({
    seasonId,
    userId: user.id,
    totalPoints: points,
    exactScoresCount: exacts,
  }).create()
}

async function createClosableSeason() {
  const season = await SeasonFactory.merge({ isActive: true }).create()
  await RoundFactory.merge({ seasonId: season.id, number: 37, status: 'finished' }).create()
  await RoundFactory.merge({ seasonId: season.id, number: 38, status: 'finished' }).create()
  await createScore(season.id, 'Ana', 24, 4)
  await createScore(season.id, 'Bruno', 24, 3)
  await createScore(season.id, 'Carla', 23, 2)
  return season
}

test.group('SeasonCloserService', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('encerra: posta 1 mensagem, grava closedAt e desativa a season', async ({ assert }) => {
    const season = await createClosableSeason()

    await withFakeWhatsApp(async (fake) => {
      const service = await app.container.make(SeasonCloserService)
      const outcome = await service.close(season.id)

      assert.isTrue(outcome.ok)
      if (!outcome.ok) return
      assert.deepEqual(
        outcome.ranking.map((entry) => entry.position),
        [1, 2, 3]
      )
      assert.lengthOf(fake.sentMessages, 1)
      assert.include(fake.sentMessages[0], '👑 CAMPEÃO: ')
    })

    await season.refresh()
    assert.isNotNull(season.closedAt)
    assert.isFalse(season.isActive)
  })

  test('already_closed: season já encerrada não envia nada', async ({ assert }) => {
    const season = await SeasonFactory.merge({ closedAt: DateTime.now() }).create()

    await withFakeWhatsApp(async (fake) => {
      const service = await app.container.make(SeasonCloserService)
      const outcome = await service.close(season.id)

      assert.deepEqual(outcome, { ok: false, reason: 'already_closed' })
      assert.lengthOf(fake.sentMessages, 0)
    })
  })

  test('rounds_not_finished: lista as rodadas pendentes e não encerra', async ({ assert }) => {
    const season = await SeasonFactory.create()
    await RoundFactory.merge({ seasonId: season.id, number: 37, status: 'finished' }).create()
    await RoundFactory.merge({ seasonId: season.id, number: 38, status: 'open' }).create()
    await createScore(season.id, 'Ana', 10, 1)

    await withFakeWhatsApp(async (fake) => {
      const service = await app.container.make(SeasonCloserService)
      const outcome = await service.close(season.id)

      assert.deepEqual(outcome, { ok: false, reason: 'rounds_not_finished', roundNumbers: [38] })
      assert.lengthOf(fake.sentMessages, 0)
    })

    await season.refresh()
    assert.isNull(season.closedAt)
  })

  test('whatsapp_offline: não encerra quando o WhatsApp está desconectado', async ({ assert }) => {
    const season = await createClosableSeason()

    await withFakeWhatsApp(async (fake) => {
      fake.setConnected(false)
      const service = await app.container.make(SeasonCloserService)
      const outcome = await service.close(season.id)

      assert.deepEqual(outcome, { ok: false, reason: 'whatsapp_offline' })
    })

    await season.refresh()
    assert.isNull(season.closedAt)
  })

  test('no_participants: season sem scores não envia nada', async ({ assert }) => {
    const season = await SeasonFactory.create()
    await RoundFactory.merge({ seasonId: season.id, number: 38, status: 'finished' }).create()

    await withFakeWhatsApp(async (fake) => {
      const service = await app.container.make(SeasonCloserService)
      const outcome = await service.close(season.id)

      assert.deepEqual(outcome, { ok: false, reason: 'no_participants' })
      assert.lengthOf(fake.sentMessages, 0)
    })
  })

  test('season_not_found: id inexistente', async ({ assert }) => {
    await withFakeWhatsApp(async () => {
      const service = await app.container.make(SeasonCloserService)
      const outcome = await service.close(randomUUID())

      assert.deepEqual(outcome, { ok: false, reason: 'season_not_found' })
    })
  })

  test('rollback: falha no envio mantém a season aberta', async ({ assert }) => {
    const season = await createClosableSeason()

    await withFakeWhatsApp(async (fake) => {
      fake.throwOnSend = new Error('boom')
      const service = await app.container.make(SeasonCloserService)

      await assert.rejects(() => service.close(season.id), 'boom')
    })

    await season.refresh()
    assert.isNull(season.closedAt)
    assert.isTrue(season.isActive)
  })

  test('user soft-deleted fica fora do ranking e da mensagem', async ({ assert }) => {
    const season = await SeasonFactory.create()
    await RoundFactory.merge({ seasonId: season.id, number: 38, status: 'finished' }).create()
    await createScore(season.id, 'Ana', 24, 4)
    await createScore(season.id, 'Bruno', 20, 3)
    const ghost = await UserFactory.merge({ name: 'Fantasma', isDeleted: true }).create()
    await ScoreFactory.merge({
      seasonId: season.id,
      userId: ghost.id,
      totalPoints: 30,
      exactScoresCount: 5,
    }).create()

    await withFakeWhatsApp(async (fake) => {
      const service = await app.container.make(SeasonCloserService)
      const outcome = await service.close(season.id)

      assert.isTrue(outcome.ok)
      if (!outcome.ok) return
      assert.lengthOf(outcome.ranking, 2)
      assert.notInclude(fake.sentMessages[0], 'Fantasma')
    })
  })
})
