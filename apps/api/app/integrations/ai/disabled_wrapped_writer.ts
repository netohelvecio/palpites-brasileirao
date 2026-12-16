import WrappedWriter from '#integrations/ai/wrapped_writer'

export default class DisabledWrappedWriter extends WrappedWriter {
  readonly enabled = false

  async write(): Promise<string> {
    throw new Error('GEMINI_API_KEY não configurada')
  }
}
