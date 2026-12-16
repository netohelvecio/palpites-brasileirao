import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import { DateTime } from 'luxon'
import WrappedWriter, {
  WrappedWriterRateLimitError,
  WrappedWriterRejectedError,
} from '#integrations/ai/wrapped_writer'
import WhatsAppClient from '#integrations/whatsapp/whatsapp_client'
import type Guess from '#models/guess'
import type Score from '#models/score'
import type Season from '#models/season'
import GuessRepository from '#repositories/guess_repository'
import ScoreRepository from '#repositories/score_repository'
import SeasonRepository from '#repositories/season_repository'
import {
  buildWrappedStats,
  type WrappedGuessInput,
  type WrappedParticipantInput,
  type WrappedStats,
} from '#services/season_wrapped_stats'
import { findInventedNumbers, MAX_WRAPPED_LENGTH } from '#services/wrapped_number_guard'

export type WrappedFailure =
  | { reason: 'season_not_found' }
  | { reason: 'season_not_closed' }
  | { reason: 'writer_disabled' }
  | { reason: 'whatsapp_offline' }
  | { reason: 'already_running' }
  | { reason: 'user_not_in_season' }

export type PreviewOutcome =
  | {
      ok: true
      stats: WrappedStats
      message: string
      inventedNumbers: number[]
      overLength: boolean
    }
  | ({ ok: false } & WrappedFailure)
  | { ok: false; reason: 'writer_rejected' | 'rate_limited' | 'writer_unavailable' }

export type StartOutcome = { ok: true; pending: number } | ({ ok: false } & WrappedFailure)

export type WrappedSkipReason =
  'no_whatsapp_target' | 'invented_numbers' | 'writer_rejected' | 'send_failed' | 'error'

export interface SendReport {
  sent: string[]
  skipped: Array<{ userId: string; reason: WrappedSkipReason }>
  stoppedByRateLimit: boolean
}

type Validation = { ok: true; season: Season; scores: Score[] } | ({ ok: false } & WrappedFailure)

let sendingInProgress = false

function toParticipantInput(score: Score): WrappedParticipantInput {
  return {
    userId: score.userId,
    name: score.user.name,
    emoji: score.user.emoji,
    totalPoints: score.totalPoints,
    exactScoresCount: score.exactScoresCount,
  }
}

function toGuessInput(guess: Guess): WrappedGuessInput {
  return {
    userId: guess.userId,
    roundNumber: guess.match.round.number,
    homeTeam: guess.match.homeTeam,
    awayTeam: guess.match.awayTeam,
    finalHome: guess.match.homeScore ?? 0,
    finalAway: guess.match.awayScore ?? 0,
    guessHome: guess.homeScore,
    guessAway: guess.awayScore,
    points: guess.points ?? 0,
    isExact: guess.isExact ?? false,
    pointsMultiplier: guess.match.pointsMultiplier,
    kickoffAt: guess.match.kickoffAt,
    createdAt: guess.createdAt,
  }
}

function isOverLength(message: string): boolean {
  return message.length > MAX_WRAPPED_LENGTH
}

function isAcceptable(message: string, stats: WrappedStats): boolean {
  return !isOverLength(message) && findInventedNumbers(message, stats).length === 0
}

function isPending(score: Score, userId?: string): boolean {
  return score.wrappedSentAt === null && (userId === undefined || score.userId === userId)
}

function isSendable(score: Score, userId?: string): boolean {
  return isPending(score, userId) && score.user.whatsappTarget !== null
}

@inject()
export default class SeasonWrappedService {
  constructor(
    private seasonRepository: SeasonRepository,
    private scoreRepository: ScoreRepository,
    private guessRepository: GuessRepository,
    private writer: WrappedWriter,
    private client: WhatsAppClient
  ) {}

  async preview(seasonId: string, userId: string): Promise<PreviewOutcome> {
    const validation = await this.validate(seasonId, userId)
    if (!validation.ok) return validation

    const statsByUser = await this.buildStats(validation.season, validation.scores)
    const stats = statsByUser.get(userId)!
    try {
      const message = await this.writer.write(stats)
      return {
        ok: true,
        stats,
        message,
        inventedNumbers: findInventedNumbers(message, stats),
        overLength: isOverLength(message),
      }
    } catch (error) {
      if (error instanceof WrappedWriterRejectedError)
        return { ok: false, reason: 'writer_rejected' }
      if (error instanceof WrappedWriterRateLimitError) return { ok: false, reason: 'rate_limited' }
      logger.error({ userId, err: error }, 'SeasonWrapped: IA indisponível no preview')
      return { ok: false, reason: 'writer_unavailable' }
    }
  }

  async start(seasonId: string, userId?: string): Promise<StartOutcome> {
    if (!this.client.isConnected()) return { ok: false, reason: 'whatsapp_offline' }
    if (sendingInProgress) return { ok: false, reason: 'already_running' }
    sendingInProgress = true

    let launched = false
    try {
      const validation = await this.validate(seasonId, userId)
      if (!validation.ok) return validation

      const pending = validation.scores.filter((score) => isSendable(score, userId)).length
      if (pending > 0) {
        this.sendInBackground(seasonId, userId)
        launched = true
      }

      return { ok: true, pending }
    } finally {
      if (!launched) sendingInProgress = false
    }
  }

  private sendInBackground(seasonId: string, userId?: string) {
    this.sendPending(seasonId, userId)
      .then((report) =>
        logger.info(
          {
            seasonId,
            sent: report.sent.length,
            skipped: report.skipped,
            stoppedByRateLimit: report.stoppedByRateLimit,
          },
          'SeasonWrapped: envio concluído'
        )
      )
      .catch((error) => logger.error({ seasonId, err: error }, 'SeasonWrapped: envio falhou'))
      .finally(() => {
        sendingInProgress = false
      })
  }

  async sendPending(seasonId: string, userId?: string): Promise<SendReport> {
    const report: SendReport = { sent: [], skipped: [], stoppedByRateLimit: false }
    const season = await this.seasonRepository.findByIdOrFail(seasonId)
    const scores = await this.listLiveScores(seasonId)
    const statsByUser = await this.buildStats(season, scores)

    for (const score of scores.filter((candidate) => isPending(candidate, userId))) {
      const reason = await this.sendOneSafely(score, statsByUser.get(score.userId)!)
      if (reason === 'rate_limited') {
        report.stoppedByRateLimit = true
        break
      }
      if (reason) report.skipped.push({ userId: score.userId, reason })
      else report.sent.push(score.userId)
    }

    return report
  }

  private async sendOneSafely(
    score: Score,
    stats: WrappedStats
  ): Promise<WrappedSkipReason | 'rate_limited' | null> {
    try {
      return await this.sendOne(score, stats)
    } catch (error) {
      logger.error({ userId: score.userId, err: error }, 'SeasonWrapped: falha inesperada')
      return 'error'
    }
  }

  private async sendOne(
    score: Score,
    stats: WrappedStats
  ): Promise<WrappedSkipReason | 'rate_limited' | null> {
    const target = score.user.whatsappTarget
    if (!target) {
      logger.warn({ userId: score.userId }, 'SeasonWrapped: user sem WhatsApp, pulando')
      return 'no_whatsapp_target'
    }

    let message: string | null

    try {
      message = await this.writeChecked(score.userId, stats)
    } catch (error) {
      if (error instanceof WrappedWriterRateLimitError) {
        logger.warn({ userId: score.userId }, 'SeasonWrapped: rate limit, parando o lote')
        return 'rate_limited'
      }
      if (error instanceof WrappedWriterRejectedError) {
        logger.warn({ userId: score.userId }, 'SeasonWrapped: texto rejeitado pela IA')
        return 'writer_rejected'
      }
      logger.error({ userId: score.userId, err: error }, 'SeasonWrapped: falha ao gerar texto')
      return 'error'
    }

    if (message === null) return 'invented_numbers'

    await this.scoreRepository.update(score, { wrappedSentAt: DateTime.now() })
    try {
      await this.client.sendToUser(target, message)
    } catch (error) {
      logger.error({ userId: score.userId, err: error }, 'SeasonWrapped: falha no envio da DM')
      await this.scoreRepository.update(score, { wrappedSentAt: null })
      return 'send_failed'
    }

    logger.info({ userId: score.userId }, 'SeasonWrapped: retrospectiva enviada')
    return null
  }

  private async writeChecked(userId: string, stats: WrappedStats): Promise<string | null> {
    const first = await this.writer.write(stats)
    if (isAcceptable(first, stats)) return first

    const second = await this.writer.write(stats)
    if (isAcceptable(second, stats)) return second

    logger.error(
      {
        userId,
        inventedNumbers: findInventedNumbers(second, stats),
        length: second.length,
      },
      'SeasonWrapped: texto reprovado na guarda duas vezes'
    )
    return null
  }

  private async validate(seasonId: string, userId?: string): Promise<Validation> {
    const season = await this.seasonRepository.findById(seasonId)
    if (!season) return { ok: false, reason: 'season_not_found' }
    if (!season.closedAt) return { ok: false, reason: 'season_not_closed' }
    if (!this.writer.enabled) return { ok: false, reason: 'writer_disabled' }

    const scores = await this.listLiveScores(seasonId)
    if (userId && !scores.some((score) => score.userId === userId)) {
      return { ok: false, reason: 'user_not_in_season' }
    }
    return { ok: true, season, scores }
  }

  private async listLiveScores(seasonId: string): Promise<Score[]> {
    const scores = await this.scoreRepository.listBySeasonWithUser(seasonId)
    return scores.filter((score) => score.user !== null)
  }

  private async buildStats(season: Season, scores: Score[]): Promise<Map<string, WrappedStats>> {
    const participantIds = new Set(scores.map((score) => score.userId))
    const guesses = await this.guessRepository.listFinishedBySeasonForWrapped(season.id)
    return buildWrappedStats({
      season: { name: season.name, year: season.year },
      participants: scores.map(toParticipantInput),
      guesses: guesses.filter((guess) => participantIds.has(guess.userId)).map(toGuessInput),
    })
  }
}
