import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { presentSeasonClosed } from '#presenters/season_closed_presenter'
import SeasonRepository from '#repositories/season_repository'
import FixturesSyncService from '#services/fixtures_sync_service'
import SeasonCloserService, { type CloseFailure } from '#services/season_closer_service'
import { createSeasonValidator, updateSeasonValidator } from '#validators/season_validator'

@inject()
export default class SeasonsController {
  constructor(
    private seasonRepository: SeasonRepository,
    private fixturesSyncService: FixturesSyncService,
    private seasonCloserService: SeasonCloserService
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
