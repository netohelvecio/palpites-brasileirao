export interface RankingEntry {
  userId: string
  name: string
  emoji: string
  totalPoints: number
  exactScoresCount: number
}

export function sortRanking(entries: RankingEntry[]): RankingEntry[] {
  return [...entries].sort((a, b) => {
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints
    return b.exactScoresCount - a.exactScoresCount
  })
}

export interface RankedEntry extends RankingEntry {
  position: number
}

function isFullTie(a: RankingEntry, b: RankingEntry): boolean {
  return a.totalPoints === b.totalPoints && a.exactScoresCount === b.exactScoresCount
}

export function assignPositions(sorted: RankingEntry[]): RankedEntry[] {
  const ranked: RankedEntry[] = []
  let groupStart = 0
  while (groupStart < sorted.length) {
    let groupEnd = groupStart + 1
    while (groupEnd < sorted.length && isFullTie(sorted[groupStart], sorted[groupEnd])) groupEnd++
    const position = groupStart + 1
    const group = sorted
      .slice(groupStart, groupEnd)
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
    ranked.push(...group.map((entry) => ({ ...entry, position })))
    groupStart = groupEnd
  }
  return ranked
}
