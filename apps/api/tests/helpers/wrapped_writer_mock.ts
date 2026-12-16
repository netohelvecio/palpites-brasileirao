import WrappedWriter from '#integrations/ai/wrapped_writer'
import type { WrappedStats } from '#services/season_wrapped_stats'

export class FakeWrappedWriter extends WrappedWriter {
  enabled = true
  public calls: WrappedStats[] = []
  public responses: Array<string | Error> = []
  public hold: Promise<void> | null = null

  async write(stats: WrappedStats): Promise<string> {
    this.calls.push(stats)
    if (this.hold) await this.hold
    const next = this.responses.shift()
    if (next instanceof Error) throw next
    return next ?? 'Retrospectiva de teste'
  }
}
