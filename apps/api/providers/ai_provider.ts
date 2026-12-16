import type { ApplicationService } from '@adonisjs/core/types'
import env from '#start/env'
import WrappedWriter from '#integrations/ai/wrapped_writer'

const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash'

export default class AiProvider {
  constructor(private app: ApplicationService) {}

  register() {
    this.app.container.singleton(WrappedWriter, async () => {
      const apiKey = env.get('GEMINI_API_KEY')

      if (apiKey) {
        const { GoogleGenAI } = await import('@google/genai')
        const { default: GeminiWrappedWriter, GEMINI_HTTP_OPTIONS } =
          await import('#integrations/ai/gemini_wrapped_writer')
        const ai = new GoogleGenAI({ apiKey, httpOptions: GEMINI_HTTP_OPTIONS })

        return new GeminiWrappedWriter(
          (params) => ai.models.generateContent(params),
          env.get('GEMINI_MODEL', DEFAULT_GEMINI_MODEL)
        )
      }

      const { default: DisabledWrappedWriter } =
        await import('#integrations/ai/disabled_wrapped_writer')

      return new DisabledWrappedWriter()
    })
  }
}
