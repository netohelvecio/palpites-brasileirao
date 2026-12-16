import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import type { ApiClient } from '@japa/api-client'
import { DateTime } from 'luxon'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import WhatsAppClient from '#integrations/whatsapp/whatsapp_client'
import WrappedWriter, {
  WrappedWriterRateLimitError,
  WrappedWriterRejectedError,
} from '#integrations/ai/wrapped_writer'
import { SeasonFactory } from '#factories/season_factory'
import { RoundFactory } from '#factories/round_factory'
import { MatchFactory } from '#factories/match_factory'
import { GuessFactory } from '#factories/guess_factory'
import { ScoreFactory } from '#factories/score_factory'
import { UserFactory } from '#factories/user_factory'
import { FakeWhatsAppClient } from '#tests/helpers/whatsapp_mock'
import { FakeWrappedWriter } from '#tests/helpers/wrapped_writer_mock'

const HEADERS = { authorization: 'Bearer test-admin-token' }

interface Fakes {
  whatsapp: FakeWhatsAppClient
  writer: FakeWrappedWriter
}

async function withFakes<T>(run: (fakes: Fakes) => Promise<T>): Promise<T> {
  const whatsapp = new FakeWhatsAppClient()
  const writer = new FakeWrappedWriter()
  app.container.swap(WhatsAppClient, () => whatsapp)
  app.container.swap(WrappedWriter, () => writer)
  try {
    return await run({ whatsapp, writer })
  } finally {
    app.container.restore(WhatsAppClient)
    app.container.restore(WrappedWriter)
  }
}

async function createSeasonWithParticipants(closedAt: DateTime | null = DateTime.now()) {
  const season = await SeasonFactory.merge({ closedAt, isActive: closedAt === null }).create()
  const round = await RoundFactory.merge({
    seasonId: season.id,
    number: 38,
    status: 'finished',
  }).create()
  const match = await MatchFactory.merge({
    roundId: round.id,
    homeTeam: 'Flamengo',
    awayTeam: 'Santos',
    homeScore: 2,
    awayScore: 1,
    status: 'finished',
    kickoffAt: DateTime.fromISO('2026-11-20T19:00:00Z'),
  }).create()
  const users = []
  for (const name of ['Ana', 'Bruno']) {
    const user = await UserFactory.merge({ name }).create()
    await ScoreFactory.merge({
      seasonId: season.id,
      userId: user.id,
      totalPoints: 3,
      exactScoresCount: 1,
    }).create()
    await GuessFactory.merge({
      userId: user.id,
      matchId: match.id,
      homeScore: 2,
      awayScore: 1,
      points: 3,
      isExact: true,
    }).create()
    users.push(user)
  }
  return { season, users }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForSendToFinish(client: ApiClient, seasonId: string, userId?: string) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const res = await client
      .post(`/api/v1/seasons/${seasonId}/wrapped`)
      .headers(HEADERS)
      .json(userId ? { userId } : {})
    if (res.status() === 202 && res.body().pending === 0) return
    await sleep(20)
  }
  throw new Error('waitForSendToFinish: envio não terminou')
}

test.group('POST /seasons/:id/wrapped', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('401 sem bearer token', async ({ client }) => {
    const res = await client.post(`/api/v1/seasons/${randomUUID()}/wrapped`)

    res.assertStatus(401)
  })

  test('422 com dryRun sem userId', async ({ client }) => {
    const { season } = await createSeasonWithParticipants()

    await withFakes(async () => {
      const res = await client
        .post(`/api/v1/seasons/${season.id}/wrapped`)
        .headers(HEADERS)
        .json({ dryRun: true })

      res.assertStatus(422)
      res.assertBody({ error: 'dryRun exige userId' })
    })
  })

  test('200 no dryRun com stats, texto e números inventados, sem DM', async ({
    client,
    assert,
  }) => {
    const { season, users } = await createSeasonWithParticipants()
    const [ana] = users

    await withFakes(async ({ whatsapp, writer }) => {
      writer.responses = ['acertou 99%']
      const res = await client
        .post(`/api/v1/seasons/${season.id}/wrapped`)
        .headers(HEADERS)
        .json({ userId: ana.id, dryRun: true })

      res.assertStatus(200)
      assert.equal(res.body().message, 'acertou 99%')
      assert.deepEqual(res.body().inventedNumbers, [99])
      assert.equal(res.body().stats.participant.name, 'Ana')
      assert.isFalse(res.body().overLength)
      assert.lengthOf(whatsapp.sentDms, 0)
    })
  })

  test('202 dispara o envio com o número de pendentes', async ({ client, assert }) => {
    const { season } = await createSeasonWithParticipants()

    await withFakes(async ({ whatsapp }) => {
      const res = await client.post(`/api/v1/seasons/${season.id}/wrapped`).headers(HEADERS)

      res.assertStatus(202)
      res.assertBody({ status: 'started', pending: 2 })

      await waitForSendToFinish(client, season.id)
      assert.lengthOf(whatsapp.sentDms, 2)
    })
  })

  test('202 com userId envia só para aquele user', async ({ client, assert }) => {
    const { season, users } = await createSeasonWithParticipants()
    const [ana] = users

    await withFakes(async ({ whatsapp }) => {
      const res = await client
        .post(`/api/v1/seasons/${season.id}/wrapped`)
        .headers(HEADERS)
        .json({ userId: ana.id })

      res.assertStatus(202)
      res.assertBody({ status: 'started', pending: 1 })

      await waitForSendToFinish(client, season.id, ana.id)
      assert.deepEqual(
        whatsapp.sentDms.map((dm) => dm.number),
        [ana.whatsappTarget!]
      )
    })
  })

  test('409 com envio já em andamento', async ({ client }) => {
    const { season } = await createSeasonWithParticipants()

    await withFakes(async ({ writer }) => {
      let release: () => void = () => {}
      writer.hold = new Promise((resolve) => {
        release = resolve
      })

      const first = await client.post(`/api/v1/seasons/${season.id}/wrapped`).headers(HEADERS)
      first.assertStatus(202)

      const second = await client.post(`/api/v1/seasons/${season.id}/wrapped`).headers(HEADERS)
      second.assertStatus(409)
      second.assertBody({ error: 'envio da retrospectiva já em andamento' })

      release()
      await waitForSendToFinish(client, season.id)
    })
  })

  test('409 com a season não encerrada', async ({ client }) => {
    const { season } = await createSeasonWithParticipants(null)

    await withFakes(async () => {
      const res = await client.post(`/api/v1/seasons/${season.id}/wrapped`).headers(HEADERS)

      res.assertStatus(409)
    })
  })

  test('503 com o writer desligado', async ({ client }) => {
    const { season } = await createSeasonWithParticipants()

    await withFakes(async ({ writer }) => {
      writer.enabled = false
      const res = await client.post(`/api/v1/seasons/${season.id}/wrapped`).headers(HEADERS)

      res.assertStatus(503)
    })
  })

  test('404 com user fora da season', async ({ client }) => {
    const { season } = await createSeasonWithParticipants()
    const outsider = await UserFactory.create()

    await withFakes(async () => {
      const res = await client
        .post(`/api/v1/seasons/${season.id}/wrapped`)
        .headers(HEADERS)
        .json({ userId: outsider.id, dryRun: true })

      res.assertStatus(404)
    })
  })

  test('502 quando a IA recusa no dryRun', async ({ client }) => {
    const { season, users } = await createSeasonWithParticipants()

    await withFakes(async ({ writer }) => {
      writer.responses = [new WrappedWriterRejectedError('blocked')]
      const res = await client
        .post(`/api/v1/seasons/${season.id}/wrapped`)
        .headers(HEADERS)
        .json({ userId: users[0].id, dryRun: true })

      res.assertStatus(502)
      res.assertBody({ error: 'a IA recusou gerar o texto' })
    })
  })

  test('429 quando a IA estoura o limite no dryRun', async ({ client }) => {
    const { season, users } = await createSeasonWithParticipants()

    await withFakes(async ({ writer }) => {
      writer.responses = [new WrappedWriterRateLimitError('429')]
      const res = await client
        .post(`/api/v1/seasons/${season.id}/wrapped`)
        .headers(HEADERS)
        .json({ userId: users[0].id, dryRun: true })

      res.assertStatus(429)
      res.assertBody({ error: 'limite da IA atingido, tente mais tarde' })
    })
  })

  test('503 quando a IA falha de forma inesperada no dryRun', async ({ client }) => {
    const { season, users } = await createSeasonWithParticipants()

    await withFakes(async ({ writer }) => {
      writer.responses = [new Error('503 UNAVAILABLE')]
      const res = await client
        .post(`/api/v1/seasons/${season.id}/wrapped`)
        .headers(HEADERS)
        .json({ userId: users[0].id, dryRun: true })

      res.assertStatus(503)
      res.assertBody({ error: 'IA indisponível, tente de novo' })
    })
  })

  test('200 no dryRun sinaliza texto acima do limite', async ({ client, assert }) => {
    const { season, users } = await createSeasonWithParticipants()

    await withFakes(async ({ writer }) => {
      writer.responses = ['a'.repeat(3501)]
      const res = await client
        .post(`/api/v1/seasons/${season.id}/wrapped`)
        .headers(HEADERS)
        .json({ userId: users[0].id, dryRun: true })

      res.assertStatus(200)
      assert.isTrue(res.body().overLength)
    })
  })
})
