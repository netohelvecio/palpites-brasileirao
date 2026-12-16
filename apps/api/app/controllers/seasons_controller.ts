import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { presentSeasonClosed } from '#presenters/season_closed_presenter'
import { presentWrappedPreview } from '#presenters/season_wrapped_presenter'
import SeasonRepository from '#repositories/season_repository'
import FixturesSyncService from '#services/fixtures_sync_service'
import SeasonCloserService, { type CloseFailure } from '#services/season_closer_service'
import SeasonWrappedService, {
  type PreviewOutcome,
  type StartOutcome,
} from '#services/season_wrapped_service'
import { createSeasonValidator, updateSeasonValidator } from '#validators/season_validator'
import { seasonWrappedValidator } from '#validators/season_wrapped_validator'

type WrappedFailure = Extract<PreviewOutcome | StartOutcome, { ok: false }>

@inject()
export default class SeasonsController {
  constructor(
    private seasonRepository: SeasonRepository,
    private fixturesSyncService: FixturesSyncService,
    private seasonCloserService: SeasonCloserService,
    private seasonWrappedService: SeasonWrappedService
  ) {}

  async store({ request, response }: HttpContext) {
    const payload = await request.validateUsing(createSeasonValidator)
    const season = await this.seasonRepository.create(payload)
    return response.created(season)
  }

  async index({ response }: HttpContext) {
    const seasons = await this.seasonRepository.list()
    return response.ok(seasons)
  }

  async update({ params, request, response }: HttpContext) {
    const season = await this.seasonRepository.findByIdOrFail(params.id)
    const payload = await request.validateUsing(updateSeasonValidator)

    if (season.closedAt && payload.isActive) {
      return response.conflict({ error: 'temporada encerrada não pode ser reativada' })
    }

    await this.seasonRepository.update(season, payload)
    return response.ok(season)
  }

  async sync({ params, response }: HttpContext) {
    const report = await this.fixturesSyncService.syncCurrentMatchday(params.id)
    return response.ok(report)
  }

  async close({ params, response }: HttpContext) {
    const outcome = await this.seasonCloserService.close(params.id)

    if (outcome.ok) return response.ok(presentSeasonClosed(outcome.season, outcome.ranking))

    return this.respondCloseFailure(response, outcome)
  }

  async wrapped({ params, request, response }: HttpContext) {
    const { userId, dryRun } = await request.validateUsing(seasonWrappedValidator)

    if (dryRun) {
      if (!userId) return response.unprocessableEntity({ error: 'dryRun exige userId' })

      const preview = await this.seasonWrappedService.preview(params.id, userId)
      if (preview.ok) return response.ok(presentWrappedPreview(preview))
      return this.respondWrappedFailure(response, preview)
    }

    const outcome = await this.seasonWrappedService.start(params.id, userId)
    if (outcome.ok) return response.accepted({ status: 'started', pending: outcome.pending })
    return this.respondWrappedFailure(response, outcome)
  }

  private respondWrappedFailure(response: HttpContext['response'], failure: WrappedFailure) {
    switch (failure.reason) {
      case 'season_not_found':
        return response.notFound({ error: 'temporada não encontrada' })
      case 'user_not_in_season':
        return response.notFound({ error: 'user não participa da temporada' })
      case 'season_not_closed':
        return response.conflict({ error: 'temporada não encerrada' })
      case 'already_running':
        return response.conflict({ error: 'envio da retrospectiva já em andamento' })
      case 'writer_disabled':
        return response.serviceUnavailable({ error: 'IA desligada' })
      case 'whatsapp_offline':
        return response.serviceUnavailable({ error: 'whatsapp offline' })
      case 'writer_rejected':
        return response.badGateway({ error: 'a IA recusou gerar o texto' })
      case 'rate_limited':
        return response.tooManyRequests({ error: 'limite da IA atingido, tente mais tarde' })
      case 'writer_unavailable':
        return response.serviceUnavailable({ error: 'IA indisponível, tente de novo' })
    }
  }

  private respondCloseFailure(response: HttpContext['response'], failure: CloseFailure) {
    switch (failure.reason) {
      case 'whatsapp_offline':
        return response.serviceUnavailable({ error: 'whatsapp offline' })
      case 'season_not_found':
        return response.notFound({ error: 'temporada não encontrada' })
      case 'already_closed':
        return response.conflict({ error: 'temporada já encerrada' })
      case 'rounds_not_finished':
        return response.conflict({
          error: 'há rodadas não finalizadas',
          rounds: failure.roundNumbers,
        })
      case 'no_participants':
        return response.conflict({ error: 'temporada sem participantes' })
    }
  }
}
