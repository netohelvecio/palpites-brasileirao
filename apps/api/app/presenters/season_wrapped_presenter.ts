import type { PreviewOutcome } from '#services/season_wrapped_service'

type WrappedPreview = Extract<PreviewOutcome, { ok: true }>

export function presentWrappedPreview(outcome: WrappedPreview) {
  return {
    stats: outcome.stats,
    message: outcome.message,
    inventedNumbers: outcome.inventedNumbers,
    overLength: outcome.overLength,
  }
}
