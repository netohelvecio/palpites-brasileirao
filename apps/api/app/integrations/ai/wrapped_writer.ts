import type { WrappedStats } from '#services/season_wrapped_stats'

export class WrappedWriterRateLimitError extends Error {}

export class WrappedWriterRejectedError extends Error {}

export default abstract class WrappedWriter {
  abstract readonly enabled: boolean
  abstract write(stats: WrappedStats): Promise<string>
}
