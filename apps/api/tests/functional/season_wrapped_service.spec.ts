import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import WhatsAppClient from '#integrations/whatsapp/whatsapp_client'
import WrappedWriter, {
  WrappedWriterRateLimitError,
  WrappedWriterRejectedError,
} from '#integrations/ai/wrapped_writer'
import Score from '#models/score'
import ScoreRepository from '#repositories/score_repository'
import SeasonWrappedService from '#services/season_wrapped_service'
import { SeasonFactory } from '#factories/season_factory'
import { RoundFactory } from '#factories/round_factory'
import { MatchFactory } from '#factories/match_factory'
import { GuessFactory } from '#factories/guess_factory'
import { ScoreFactory } from '#factories/score_factory'
import { UserFactory } from '#factories/user_factory'
import User from '#models/user'
import { FakeWhatsAppClient } from '#tests/helpers/whatsapp_mock'
import { FakeWrappedWriter } from '#tests/helpers/wrapped_writer_mock'

interface Fakes {
  whatsapp: FakeWhatsAppClient
  writer: FakeWrappedWriter
  service: SeasonWrappedService
}

class ClaimCheckingWhatsAppClient extends FakeWhatsAppClient {
  public claimedAtSend: boolean[] = []

  async sendToUser(phoneNumber: string, text: string): Promise<void> {
    const user = await User.query().where('whatsapp_number', phoneNumber).firstOrFail()
    const score = await Score.query().where('user_id', user.id).firstOrFail()
    this.claimedAtSend.push(score.wrappedSentAt !== null)
    return super.sendToUser(phoneNumber, text)
  }
}

class FailingClaimScoreRepository extends ScoreRepository {
  constructor(private failingUserId: string) {
    super()
  }

  async update(...args: Parameters<ScoreRepository['update']>) {
    if (args[0].userId === this.failingUserId) throw new Error('db hiccup')
    return super.update(...args)
  }
}

async function withFakes<T>(
  run: (fakes: Fakes) => Promise<T>,
  whatsapp: FakeWhatsAppClient = new FakeWhatsAppClient()
): Promise<T> {
  const writer = new FakeWrappedWriter()
  app.container.swap(WhatsAppClient, () => whatsapp)
  app.container.swap(WrappedWriter, () => writer)
  try {
    const service = await app.container.make(SeasonWrappedService)
    return await run({ whatsapp, writer, service })
  } finally {
    app.container.restore(WhatsAppClient)
    app.container.restore(WrappedWriter)
  }
}

async function createFinishedMatch(seasonId: string, number: number, home: number, away: number) {
  const round = await RoundFactory.merge({ seasonId, number, status: 'finished' }).create()
  return MatchFactory.merge({
    roundId: round.id,
    homeTeam: 'Flamengo',
    awayTeam: 'Santos',
    homeScore: home,
    awayScore: away,
    status: 'finished',
    kickoffAt: DateTime.fromISO('2026-11-20T19:00:00Z'),
  }).create()
}

async function createParticipant(
  seasonId: string,
  name: string,
  identity: { whatsappNumber?: string | null; whatsappLid?: string | null } = {}
) {
  const user = await UserFactory.merge({ name, ...identity }).create()
  const score = await ScoreFactory.merge({
    seasonId,
    userId: user.id,
    totalPoints: 4,
    exactScoresCount: 1,
  }).create()
  return { user, score }
}

async function createClosedSeason(
  identities: Array<{ whatsappNumber?: string | null; whatsappLid?: string | null }> = []
) {
  const season = await SeasonFactory.merge({ closedAt: DateTime.now(), isActive: false }).create()
  const firstMatch = await createFinishedMatch(season.id, 37, 2, 1)
  const secondMatch = await createFinishedMatch(season.id, 38, 0, 0)
  const participants = []
  for (const [index, name] of ['Ana', 'Bruno', 'Carla'].entries()) {
    participants.push(await createParticipant(season.id, name, identities[index]))
  }
  for (const { user } of participants) {
    await GuessFactory.merge({
      userId: user.id,
      matchId: firstMatch.id,
      homeScore: 2,
      awayScore: 1,
      points: 3,
      isExact: true,
    }).create()
    await GuessFactory.merge({
      userId: user.id,
      matchId: secondMatch.id,
      homeScore: 1,
      awayScore: 0,
      points: 0,
      isExact: false,
    }).create()
  }
  return { season, participants }
}

async function sentAtOf(score: Score) {
  await score.refresh()
  return score.wrappedSentAt
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForBackgroundToFinish(service: SeasonWrappedService, seasonId: string) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const outcome = await service.start(seasonId)
    if (outcome.ok && outcome.pending === 0) return
    await sleep(20)
  }
  throw new Error('waitForBackgroundToFinish: envio não terminou')
}

async function countSent(participants: Array<{ score: Score }>) {
  let count = 0
  for (const { score } of participants) {
    if ((await sentAtOf(score)) !== null) count++
  }
  return count
}

test.group('SeasonWrappedService — sendPending', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('envia 1 DM por participante e marca wrappedSentAt', async ({ assert }) => {
    const { season, participants } = await createClosedSeason()

    await withFakes(async ({ whatsapp, service }) => {
      const report = await service.sendPending(season.id)

      assert.sameMembers(
        report.sent,
        participants.map(({ user }) => user.id)
      )
      assert.deepEqual(report.skipped, [])
      assert.isFalse(report.stoppedByRateLimit)
      assert.lengthOf(whatsapp.sentDms, 3)
      assert.isTrue(whatsapp.sentDms.every((dm) => dm.text === 'Retrospectiva de teste'))
      assert.sameMembers(
        whatsapp.sentDms.map((dm) => dm.number),
        participants.map(({ user }) => user.whatsappTarget!)
      )
    })

    for (const { score } of participants) {
      assert.isNotNull(await sentAtOf(score))
    }
  })

  test('re-chamada não reenvia', async ({ assert }) => {
    const { season } = await createClosedSeason()

    await withFakes(async ({ whatsapp, service }) => {
      await service.sendPending(season.id)
      const second = await service.sendPending(season.id)

      assert.deepEqual(second.sent, [])
      assert.lengthOf(whatsapp.sentDms, 3)
    })
  })

  test('userId filtra o envio', async ({ assert }) => {
    const { season, participants } = await createClosedSeason()
    const [ana, bruno] = participants

    await withFakes(async ({ whatsapp, service }) => {
      const report = await service.sendPending(season.id, ana.user.id)

      assert.deepEqual(report.sent, [ana.user.id])
      assert.deepEqual(
        whatsapp.sentDms.map((dm) => dm.number),
        [ana.user.whatsappTarget!]
      )
    })

    assert.isNull(await sentAtOf(bruno.score))
  })

  test('número inventado duas vezes pula sem enviar', async ({ assert }) => {
    const { season, participants } = await createClosedSeason()
    const [ana] = participants

    await withFakes(async ({ whatsapp, writer, service }) => {
      writer.responses = ['acertou 99%', 'acertou 99%']
      const report = await service.sendPending(season.id, ana.user.id)

      assert.deepEqual(report.sent, [])
      assert.deepEqual(report.skipped, [{ userId: ana.user.id, reason: 'invented_numbers' }])
      assert.lengthOf(writer.calls, 2)
      assert.lengthOf(whatsapp.sentDms, 0)
    })

    assert.isNull(await sentAtOf(ana.score))
  })

  test('número inventado na 1ª e texto válido na 2ª envia o texto válido', async ({ assert }) => {
    const { season, participants } = await createClosedSeason()
    const [ana] = participants

    await withFakes(async ({ whatsapp, writer, service }) => {
      writer.responses = ['acertou 99%', 'Temporada boa']
      const report = await service.sendPending(season.id, ana.user.id)

      assert.deepEqual(report.sent, [ana.user.id])
      assert.deepEqual(
        whatsapp.sentDms.map((dm) => dm.text),
        ['Temporada boa']
      )
    })
  })

  test('texto acima do limite gera de novo', async ({ assert }) => {
    const { season, participants } = await createClosedSeason()
    const [ana] = participants

    await withFakes(async ({ whatsapp, writer, service }) => {
      writer.responses = ['a'.repeat(3501), 'Temporada boa']
      const report = await service.sendPending(season.id, ana.user.id)

      assert.deepEqual(report.sent, [ana.user.id])
      assert.deepEqual(
        whatsapp.sentDms.map((dm) => dm.text),
        ['Temporada boa']
      )
    })
  })

  test('rejeitado pela IA pula só aquele participante', async ({ assert }) => {
    const { season } = await createClosedSeason()

    await withFakes(async ({ whatsapp, writer, service }) => {
      writer.responses = [new WrappedWriterRejectedError('blocked')]
      const report = await service.sendPending(season.id)

      assert.lengthOf(report.sent, 2)
      assert.lengthOf(report.skipped, 1)
      assert.equal(report.skipped[0].reason, 'writer_rejected')
      assert.lengthOf(whatsapp.sentDms, 2)
    })
  })

  test('429 para o lote', async ({ assert }) => {
    const { season, participants } = await createClosedSeason()

    await withFakes(async ({ whatsapp, writer, service }) => {
      writer.responses = ['Temporada boa', new WrappedWriterRateLimitError('429')]
      const report = await service.sendPending(season.id)

      assert.isTrue(report.stoppedByRateLimit)
      assert.lengthOf(report.sent, 1)
      assert.deepEqual(report.skipped, [])
      assert.lengthOf(writer.calls, 2)
      assert.lengthOf(whatsapp.sentDms, 1)
    })

    assert.equal(await countSent(participants), 1)
  })

  test('sem whatsappTarget pula e os outros recebem', async ({ assert }) => {
    const { season, participants } = await createClosedSeason([
      { whatsappNumber: null, whatsappLid: null },
    ])
    const [ana] = participants

    await withFakes(async ({ whatsapp, writer, service }) => {
      const report = await service.sendPending(season.id)

      assert.deepEqual(report.skipped, [{ userId: ana.user.id, reason: 'no_whatsapp_target' }])
      assert.lengthOf(report.sent, 2)
      assert.lengthOf(writer.calls, 2)
      assert.lengthOf(whatsapp.sentDms, 2)
    })

    assert.isNull(await sentAtOf(ana.score))
  })

  test('falha no sendToUser pula com send_failed e não marca', async ({ assert }) => {
    const { season, participants } = await createClosedSeason()
    const [ana] = participants

    await withFakes(async ({ whatsapp, service }) => {
      whatsapp.throwOnSendToUser = new Error('socket closed')
      const report = await service.sendPending(season.id, ana.user.id)

      assert.deepEqual(report.sent, [])
      assert.deepEqual(report.skipped, [{ userId: ana.user.id, reason: 'send_failed' }])
    })

    assert.isNull(await sentAtOf(ana.score))
  })

  test('marca wrappedSentAt antes de enviar a DM', async ({ assert }) => {
    const { season, participants } = await createClosedSeason()
    const [ana] = participants
    const whatsapp = new ClaimCheckingWhatsAppClient()

    await withFakes(async ({ service }) => {
      const report = await service.sendPending(season.id, ana.user.id)

      assert.deepEqual(report.sent, [ana.user.id])
      assert.deepEqual(whatsapp.claimedAtSend, [true])
    }, whatsapp)
  })

  test('falha ao marcar não envia, pula com error e segue o lote', async ({ assert }) => {
    const { season, participants } = await createClosedSeason()
    const [ana, bruno, carla] = participants
    app.container.swap(ScoreRepository, () => new FailingClaimScoreRepository(ana.user.id))

    try {
      await withFakes(async ({ whatsapp, service }) => {
        const report = await service.sendPending(season.id)

        assert.deepEqual(report.skipped, [{ userId: ana.user.id, reason: 'error' }])
        assert.sameMembers(report.sent, [bruno.user.id, carla.user.id])
        assert.notInclude(
          whatsapp.sentDms.map((dm) => dm.number),
          ana.user.whatsappTarget!
        )
        assert.lengthOf(whatsapp.sentDms, 2)
      })
    } finally {
      app.container.restore(ScoreRepository)
    }

    assert.isNull(await sentAtOf(ana.score))
  })

  test('user soft-deleted fica fora do envio', async ({ assert }) => {
    const { season } = await createClosedSeason()
    const ghost = await UserFactory.merge({ name: 'Fantasma', isDeleted: true }).create()
    await ScoreFactory.merge({ seasonId: season.id, userId: ghost.id }).create()

    await withFakes(async ({ whatsapp, service }) => {
      const report = await service.sendPending(season.id)

      assert.lengthOf(report.sent, 3)
      assert.notInclude(report.sent, ghost.id)
      assert.lengthOf(whatsapp.sentDms, 3)
    })
  })
})

test.group('SeasonWrappedService — preview', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('devolve stats, texto e números inventados sem enviar nem marcar', async ({ assert }) => {
    const { season, participants } = await createClosedSeason()
    const [ana] = participants

    await withFakes(async ({ whatsapp, writer, service }) => {
      writer.responses = ['acertou 99%']
      const outcome = await service.preview(season.id, ana.user.id)

      assert.isTrue(outcome.ok)
      if (!outcome.ok) return
      assert.equal(outcome.stats.participant.name, 'Ana')
      assert.equal(outcome.stats.season.participantsCount, 3)
      assert.equal(outcome.message, 'acertou 99%')
      assert.deepEqual(outcome.inventedNumbers, [99])
      assert.isFalse(outcome.overLength)
      assert.lengthOf(writer.calls, 1)
      assert.lengthOf(whatsapp.sentDms, 0)
    })

    assert.isNull(await sentAtOf(ana.score))
  })

  test('writer_rejected e rate_limited', async ({ assert }) => {
    const { season, participants } = await createClosedSeason()
    const [ana] = participants

    await withFakes(async ({ writer, service }) => {
      writer.responses = [
        new WrappedWriterRejectedError('blocked'),
        new WrappedWriterRateLimitError(),
      ]

      assert.deepEqual(await service.preview(season.id, ana.user.id), {
        ok: false,
        reason: 'writer_rejected',
      })
      assert.deepEqual(await service.preview(season.id, ana.user.id), {
        ok: false,
        reason: 'rate_limited',
      })
    })
  })

  test('erro inesperado da IA vira writer_unavailable', async ({ assert }) => {
    const { season, participants } = await createClosedSeason()

    await withFakes(async ({ writer, service }) => {
      writer.responses = [new Error('503 UNAVAILABLE')]

      assert.deepEqual(await service.preview(season.id, participants[0].user.id), {
        ok: false,
        reason: 'writer_unavailable',
      })
    })
  })

  test('overLength sinaliza texto acima do limite', async ({ assert }) => {
    const { season, participants } = await createClosedSeason()
    const [ana] = participants

    await withFakes(async ({ writer, service }) => {
      writer.responses = ['a'.repeat(3500), 'a'.repeat(3501)]

      const atLimit = await service.preview(season.id, ana.user.id)
      const overLimit = await service.preview(season.id, ana.user.id)

      assert.isTrue(atLimit.ok && !atLimit.overLength)
      assert.isTrue(overLimit.ok && overLimit.overLength)
    })
  })

  test('season_not_found', async ({ assert }) => {
    await withFakes(async ({ service }) => {
      assert.deepEqual(await service.preview(randomUUID(), randomUUID()), {
        ok: false,
        reason: 'season_not_found',
      })
    })
  })

  test('season_not_closed', async ({ assert }) => {
    const season = await SeasonFactory.create()
    const { user } = await createParticipant(season.id, 'Ana')

    await withFakes(async ({ service }) => {
      assert.deepEqual(await service.preview(season.id, user.id), {
        ok: false,
        reason: 'season_not_closed',
      })
    })
  })

  test('writer_disabled', async ({ assert }) => {
    const { season, participants } = await createClosedSeason()

    await withFakes(async ({ writer, service }) => {
      writer.enabled = false
      assert.deepEqual(await service.preview(season.id, participants[0].user.id), {
        ok: false,
        reason: 'writer_disabled',
      })
      assert.lengthOf(writer.calls, 0)
    })
  })

  test('user_not_in_season', async ({ assert }) => {
    const { season } = await createClosedSeason()
    const outsider = await UserFactory.create()

    await withFakes(async ({ service }) => {
      assert.deepEqual(await service.preview(season.id, outsider.id), {
        ok: false,
        reason: 'user_not_in_season',
      })
    })
  })
})

test.group('SeasonWrappedService — start', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('whatsapp_offline', async ({ assert }) => {
    const { season } = await createClosedSeason()

    await withFakes(async ({ whatsapp, service }) => {
      whatsapp.setConnected(false)
      assert.deepEqual(await service.start(season.id), { ok: false, reason: 'whatsapp_offline' })
      assert.lengthOf(whatsapp.sentDms, 0)
    })
  })

  test('pending ignora quem não tem whatsappTarget', async ({ assert }) => {
    const { season } = await createClosedSeason([{ whatsappNumber: null, whatsappLid: null }])

    await withFakes(async ({ whatsapp, service }) => {
      assert.deepEqual(await service.start(season.id), { ok: true, pending: 2 })

      await waitForBackgroundToFinish(service, season.id)
      assert.lengthOf(whatsapp.sentDms, 2)
    })
  })

  test('user_not_in_season com userId', async ({ assert }) => {
    const { season } = await createClosedSeason()
    const outsider = await UserFactory.create()

    await withFakes(async ({ service }) => {
      assert.deepEqual(await service.start(season.id, outsider.id), {
        ok: false,
        reason: 'user_not_in_season',
      })
    })
  })

  test('dispara em background, bloqueia chamada concorrente e libera ao terminar', async ({
    assert,
  }) => {
    const { season, participants } = await createClosedSeason()

    await withFakes(async ({ whatsapp, service }) => {
      assert.deepEqual(await service.start(season.id), { ok: true, pending: 3 })
      assert.deepEqual(await service.start(season.id), { ok: false, reason: 'already_running' })

      await waitForBackgroundToFinish(service, season.id)

      assert.lengthOf(whatsapp.sentDms, 3)
      assert.equal(await countSent(participants), 3)
    })
  })

  test('chamadas simultâneas: só uma dispara e ninguém recebe DM duplicada', async ({ assert }) => {
    const { season, participants } = await createClosedSeason()

    await withFakes(async ({ whatsapp, service }) => {
      const outcomes = await Promise.all([service.start(season.id), service.start(season.id)])

      assert.sameDeepMembers(outcomes, [
        { ok: true, pending: 3 },
        { ok: false, reason: 'already_running' },
      ])

      await waitForBackgroundToFinish(service, season.id)

      assert.lengthOf(whatsapp.sentDms, 3)
      assert.sameMembers(
        whatsapp.sentDms.map((dm) => dm.number),
        participants.map(({ user }) => user.whatsappTarget!)
      )
      assert.equal(await countSent(participants), 3)
    })
  })

  test('falha de validação não deixa o envio travado', async ({ assert }) => {
    const openSeason = await SeasonFactory.create()
    const { season } = await createClosedSeason()

    await withFakes(async ({ whatsapp, service }) => {
      assert.deepEqual(await service.start(openSeason.id), {
        ok: false,
        reason: 'season_not_closed',
      })
      assert.deepEqual(await service.start(season.id), { ok: true, pending: 3 })

      await waitForBackgroundToFinish(service, season.id)
      assert.lengthOf(whatsapp.sentDms, 3)
    })
  })
})
