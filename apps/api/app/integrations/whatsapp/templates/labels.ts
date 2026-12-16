export function ptsLabel(n: number): string {
  return n === 1 ? '1 pt' : `${n} pts`
}

export function exactScoresLabel(n: number): string {
  return n === 1 ? '1 placar exato' : `${n} placares exatos`
}

export function exactsShortLabel(n: number): string {
  return n === 1 ? '1 exato' : `${n} exatos`
}
