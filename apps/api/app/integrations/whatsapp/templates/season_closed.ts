import type { RankedEntry } from '#services/ranking_service'
import { exactScoresLabel, exactsShortLabel, ptsLabel } from './labels.js'

export interface SeasonClosedInput {
  seasonName: string
  nextYear: number
  ranking: RankedEntry[]
}

function displayName(entry: RankedEntry): string {
  return `${entry.name} ${entry.emoji}`
}

function joinNames(names: string[]): string {
  if (names.length === 1) return names[0]
  return `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`
}

function standingLine(prefix: string, entry: RankedEntry): string {
  return `${prefix} ${displayName(entry)} — ${ptsLabel(entry.totalPoints)} (${exactsShortLabel(entry.exactScoresCount)})`
}

function championBlock(ranking: RankedEntry[]): string {
  const champions = ranking.filter((e) => e.position === 1)
  const [first] = champions
  const pointsLine = `${ptsLabel(first.totalPoints)} · ${exactScoresLabel(first.exactScoresCount)}`

  if (champions.length > 1) {
    return `👑 CAMPEÕES: ${joinNames(champions.map(displayName))}\n${pointsLine}`
  }

  const runnerUp = ranking[1]
  const wonOnTiebreak = runnerUp !== undefined && runnerUp.totalPoints === first.totalPoints
  const lines = [`👑 CAMPEÃO: ${displayName(first)}`, pointsLine]
  if (wonOnTiebreak) lines.push('Levou no desempate! 🔥')
  return lines.join('\n')
}

function podiumBlock(ranking: RankedEntry[]): string | null {
  const medals: Record<number, string> = { 2: '🥈', 3: '🥉' }
  const lines = ranking
    .filter((e) => medals[e.position] !== undefined)
    .map((e) => standingLine(medals[e.position], e))
  return lines.length > 0 ? lines.join('\n') : null
}

function finalStandingsBlock(ranking: RankedEntry[]): string | null {
  const lines = ranking.filter((e) => e.position >= 4).map((e) => standingLine(`${e.position}.`, e))
  return lines.length > 0 ? `Classificação final:\n${lines.join('\n')}` : null
}

export function seasonClosedMessage(input: SeasonClosedInput): string {
  const blocks = [
    `🏆 FIM DE TEMPORADA — ${input.seasonName} 🏆`,
    championBlock(input.ranking),
    podiumBlock(input.ranking),
    finalStandingsBlock(input.ranking),
    `Temporada encerrada. Até ${input.nextYear}! 👋`,
  ]
  return blocks.filter((block): block is string => block !== null).join('\n\n')
}
