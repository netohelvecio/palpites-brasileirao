import {
  ApiError,
  FinishReason,
  HarmBlockThreshold,
  HarmCategory,
  type GenerateContentParameters,
  type GenerateContentResponse,
  type HttpOptions,
  type SafetySetting,
} from '@google/genai'
import WrappedWriter, {
  WrappedWriterRateLimitError,
  WrappedWriterRejectedError,
} from '#integrations/ai/wrapped_writer'
import { WRAPPED_SYSTEM_PROMPT } from '#integrations/ai/wrapped_prompt'
import type { WrappedStats } from '#services/season_wrapped_stats'

export type GenerateContent = (
  params: GenerateContentParameters
) => Promise<GenerateContentResponse>

const RATE_LIMIT_STATUS = 429

export const GEMINI_HTTP_OPTIONS: HttpOptions = {
  timeout: 600_000,
  retryOptions: { attempts: 2, httpStatusCodes: [500, 502, 503, 504] },
}

const RESPONSE_JSON_SCHEMA = {
  type: 'object',
  properties: { message: { type: 'string' } },
  required: ['message'],
}

const SAFETY_SETTINGS: SafetySetting[] = [
  { category: HarmCategory.HARM_CATEGORY_HARASSMENT, threshold: HarmBlockThreshold.BLOCK_NONE },
  {
    category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT,
    threshold: HarmBlockThreshold.BLOCK_NONE,
  },
  {
    category: HarmCategory.HARM_CATEGORY_HATE_SPEECH,
    threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH,
  },
  {
    category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT,
    threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH,
  },
]

export default class GeminiWrappedWriter extends WrappedWriter {
  readonly enabled = true

  constructor(
    private generate: GenerateContent,
    private model: string
  ) {
    super()
  }

  async write(stats: WrappedStats): Promise<string> {
    const response = await this.request(stats)
    return this.extractMessage(response)
  }

  private async request(stats: WrappedStats): Promise<GenerateContentResponse> {
    try {
      return await this.generate({
        model: this.model,
        contents: JSON.stringify(stats),
        config: {
          systemInstruction: WRAPPED_SYSTEM_PROMPT,
          responseMimeType: 'application/json',
          responseJsonSchema: RESPONSE_JSON_SCHEMA,
          safetySettings: SAFETY_SETTINGS,
        },
      })
    } catch (error) {
      if (error instanceof ApiError && error.status === RATE_LIMIT_STATUS) {
        throw new WrappedWriterRateLimitError(error.message)
      }
      throw error
    }
  }

  private extractMessage(response: GenerateContentResponse): string {
    const finishReason = response.candidates?.[0]?.finishReason
    if (finishReason !== FinishReason.STOP) {
      throw new WrappedWriterRejectedError(`Gemini encerrou com ${finishReason ?? 'sem candidato'}`)
    }

    const text = response.text
    if (!text) {
      throw new WrappedWriterRejectedError('Gemini devolveu resposta vazia')
    }

    const message = this.parseMessage(text)
    if (!message) {
      throw new WrappedWriterRejectedError('Gemini devolveu JSON sem message')
    }
    return message
  }

  private parseMessage(text: string): string | null {
    try {
      const parsed: unknown = JSON.parse(text)
      const message = (parsed as { message?: unknown } | null)?.message
      return typeof message === 'string' && message.trim() ? message.trim() : null
    } catch {
      return null
    }
  }
}
