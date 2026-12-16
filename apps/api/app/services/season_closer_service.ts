import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import type Season from '#models/season'
import RoundRepository from '#repositories/round_repository'
import ScoreRepository from '#repositories/score_repository'
import SeasonRepository from '#repositories/season_repository'
import { assignPositions, sortRanking, type RankedEntry } from '#services/ranking_service'
import WhatsAppNotifier from '#services/whatsapp_notifier'

export type CloseFailure =
  | { reason: 'whatsapp_offline' }
  | { reason: 'season_not_found' }
  | { reason: 'already_closed' }
  | { reason: 'rounds_not_finished'; roundNumbers: number[] }
  | { reason: 'no_participants' }

export type CloseOutcome =
  { ok: true; season: Season; ranking: RankedEntry[] } | ({ ok: false } & CloseFailure)

@inject()
export default class SeasonCloserService {
  constructor(
    private seasonRepository: SeasonRepository,
    private roundRepository: RoundRepository,
    private scoreRepository: ScoreRepository,
    private notifier: WhatsAppNotifier
  ) {}

  async close(seasonId: string): Promise<CloseOutcome> {
    if (!this.notifier.isReady()) return { ok: false, reason: 'whatsapp_offline' }

    return db.transaction(async (trx) => {
      const season = await this.seasonRepository.findByIdForUpdate(seasonId, trx)
      if (!season) return { ok: false, reason: 'season_not_found' }
      if (season.closedAt) return { ok: false, reason: 'already_closed' }

      const roundNumbers = await this.roundRepository.listUnfinishedNumbersBySeason(seasonId, trx)
      if (roundNumbers.length > 0) return { ok: false, reason: 'rounds_not_finished', roundNumbers }

      const ranking = await this.buildRanking(seasonId, trx)
      if (ranking.length === 0) return { ok: false, reason: 'no_participants' }

      await this.notifier.notifySeasonClosed({
        seasonName: season.name,
        nextYear: season.year + 1,
        ranking,
      })

      await this.seasonRepository.update(season, { closedAt: DateTime.now(), isActive: false }, trx)

      return { ok: true, season, ranking }
    })
  }

  private async buildRanking(
    seasonId: string,
    trx: TransactionClientContract
  ): Promise<RankedEntry[]> {
    const scores = await this.scoreRepository.listBySeasonWithUser(seasonId, trx)
    const entries = scores
      .filter((score) => score.user !== null)
      .map((score) => ({
        userId: score.userId,
        name: score.user.name,
        emoji: score.user.emoji,
        totalPoints: score.totalPoints,
        exactScoresCount: score.exactScoresCount,
      }))
    return assignPositions(sortRanking(entries))
  }
}
