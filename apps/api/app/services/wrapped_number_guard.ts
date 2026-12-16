import type { WrappedStats } from '#services/season_wrapped_stats'

export const MAX_WRAPPED_LENGTH = 3500

const NUMBER_PATTERN = /\d+(?:[.,]\d+)?/g

function extractNumbers(text: string): number[] {
  return Array.from(text.matchAll(NUMBER_PATTERN), ([match]) => Number(match.replace(',', '.')))
}

function collectAllowedNumbers(value: unknown, allowed: Set<number>): void {
  if (typeof value === 'number') {
    allowed.add(value)
    allowed.add(Math.abs(value))
  } else if (typeof value === 'string') {
    extractNumbers(value).forEach((number) => allowed.add(number))
  } else if (Array.isArray(value)) {
    value.forEach((item) => collectAllowedNumbers(item, allowed))
  } else if (value !== null && typeof value === 'object') {
    Object.values(value).forEach((item) => collectAllowedNumbers(item, allowed))
  }
}

export function findInventedNumbers(text: string, stats: WrappedStats): number[] {
  const allowed = new Set<number>([stats.season.year, stats.season.year + 1])
  collectAllowedNumbers(stats, allowed)
  const invented = extractNumbers(text).filter((number) => !allowed.has(number))
  return [...new Set(invented)]
}
