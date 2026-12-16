import type Season from '#models/season'
import type { RankedEntry } from '#services/ranking_service'

export function presentSeasonClosed(season: Season, ranking: RankedEntry[]) {
  return {
    seasonId: season.id,
    closedAt: season.closedAt!.toISO()!,
    ranking: ranking.map((entry) => ({
      position: entry.position,
      userId: entry.userId,
      name: entry.name,
      emoji: entry.emoji,
      totalPoints: entry.totalPoints,
      exactScoresCount: entry.exactScoresCount,
    })),
  }
}
