import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import WhatsAppClient from '#integrations/whatsapp/whatsapp_client'
import { SeasonFactory } from '#factories/season_factory'
import { RoundFactory } from '#factories/round_factory'
import { ScoreFactory } from '#factories/score_factory'
import { UserFactory } from '#factories/user_factory'
import { FakeWhatsAppClient } from '#tests/helpers/whatsapp_mock'

const HEADERS = { authorization: 'Bearer test-admin-token' }

async function withFakeWhatsApp<T>(run: (fake: FakeWhatsAppClient) => Promise<T>): Promise<T> {
  const fake = new FakeWhatsAppClient()
  app.container.swap(WhatsAppClient, () => fake)
  try {
    return await run(fake)
  } finally {
    app.container.restore(WhatsAppClient)
  }
}

async function createClosableSeason(lastRoundStatus: 'finished' | 'open' = 'finished') {
  const season = await SeasonFactory.merge({ isActive: true }).create()
  await RoundFactory.merge({ seasonId: season.id, number: 37, status: 'finished' }).create()
  await RoundFactory.merge({ seasonId: season.id, number: 38, status: lastRoundStatus }).create()
  const user = await UserFactory.merge({ name: 'Ana' }).create()
  await ScoreFactory.merge({
    seasonId: season.id,
    userId: user.id,
    totalPoints: 24,
    exactScoresCount: 4,
  }).create()
  return season
}

test.group('POST /seasons/:id/close', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('200 com o ranking final', async ({ client, assert }) => {
    const season = await createClosableSeason()

    await withFakeWhatsApp(async () => {
      const res = await client.post(`/api/v1/seasons/${season.id}/close`).headers(HEADERS)

      res.assertStatus(200)
      assert.containSubset(res.body().ranking[0], { position: 1 })
      assert.exists(res.body().closedAt)
    })
  })

  test('segunda chamada devolve 409 e não reenvia a mensagem', async ({ client, assert }) => {
    const season = await createClosableSeason()

    await withFakeWhatsApp(async (fake) => {
      const first = await client.post(`/api/v1/seasons/${season.id}/close`).headers(HEADERS)
      const second = await client.post(`/api/v1/seasons/${season.id}/close`).headers(HEADERS)

      first.assertStatus(200)
      second.assertStatus(409)
      assert.lengthOf(fake.sentMessages, 1)
    })
  })

  test('409 com as rodadas não finalizadas', async ({ client }) => {
    const season = await createClosableSeason('open')

    await withFakeWhatsApp(async () => {
      const res = await client.post(`/api/v1/seasons/${season.id}/close`).headers(HEADERS)

      res.assertStatus(409)
      res.assertBodyContains({ rounds: [38] })
    })
  })

  test('503 com o WhatsApp offline', async ({ client }) => {
    const season = await createClosableSeason()

    await withFakeWhatsApp(async (fake) => {
      fake.setConnected(false)
      const res = await client.post(`/api/v1/seasons/${season.id}/close`).headers(HEADERS)

      res.assertStatus(503)
    })
  })

  test('404 para season inexistente', async ({ client }) => {
    await withFakeWhatsApp(async () => {
      const res = await client.post(`/api/v1/seasons/${randomUUID()}/close`).headers(HEADERS)

      res.assertStatus(404)
    })
  })

  test('401 sem bearer token', async ({ client }) => {
    const res = await client.post(`/api/v1/seasons/${randomUUID()}/close`)

    res.assertStatus(401)
  })
})
