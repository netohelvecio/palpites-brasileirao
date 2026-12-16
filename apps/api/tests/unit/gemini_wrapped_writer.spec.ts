import { test } from '@japa/runner'
import {
  ApiError,
  FinishReason,
  GenerateContentResponse,
  HarmBlockThreshold,
  HarmCategory,
  type GenerateContentParameters,
} from '@google/genai'
import GeminiWrappedWriter, { GEMINI_HTTP_OPTIONS } from '#integrations/ai/gemini_wrapped_writer'
import { WRAPPED_SYSTEM_PROMPT } from '#integrations/ai/wrapped_prompt'
import {
  WrappedWriterRateLimitError,
  WrappedWriterRejectedError,
} from '#integrations/ai/wrapped_writer'
import type { WrappedStats } from '#services/season_wrapped_stats'

const MODEL = 'gemini-test-model'

function buildStats(): WrappedStats {
  return {
    season: {
      name: 'Brasileirão Série A 2026',
      year: 2026,
      firstTrackedRound: 5,
      lastRound: 38,
      trackedRoundsCount: 34,
      participantsCount: 10,
      championName: 'Ana',
      previousOrganizerName: 'Gualter',
    },
    participant: {
      name: 'Bia',
      emoji: '🦊',
      finalPosition: 3,
      isChampion: false,
      totalPoints: 42,
      exactScoresTotal: 6,
      decidedByTiebreak: false,
      sharedPosition: false,
    },
    tracked: {
      guessesCount: 30,
      roundsMissed: 4,
      points: 11,
      exactHits: 2,
      outcomeHits: 8,
      zeroes: 20,
      longestZeroStreak: 9,
      longestScoringStreak: 3,
      avgHoursBeforeKickoff: 22.7,
      mostRepeatedScore: { score: '2x1', times: 7 },
      betDistribution: { home: 18, draw: 4, away: 8 },
      avgGoalsGuessed: 2.6,
      highlights: [],
      lowlights: [],
    },
    realWorld: {
      outcomeDistribution: { home: 15, draw: 10, away: 9 },
      avgGoals: 2.4,
    },
    groupRanks: {
      trackedPoints: 5,
      exactHits: 4,
      zeroes: 1,
      avgHoursBeforeKickoff: 2,
    },
  }
}

function buildResponse(text: string, finishReason: FinishReason = FinishReason.STOP) {
  const response = new GenerateContentResponse()
  response.candidates = [{ finishReason, content: { role: 'model', parts: [{ text }] } }]
  return response
}

function writerReturning(response: GenerateContentResponse) {
  const calls: GenerateContentParameters[] = []
  const writer = new GeminiWrappedWriter(async (params) => {
    calls.push(params)
    return response
  }, MODEL)
  return { writer, calls }
}

function writerThrowing(error: Error) {
  return new GeminiWrappedWriter(async () => {
    throw error
  }, MODEL)
}

test.group('GeminiWrappedWriter', () => {
  test('envia stats, prompt e safety settings e devolve a mensagem', async ({ assert }) => {
    const stats = buildStats()
    const { writer, calls } = writerReturning(
      buildResponse(JSON.stringify({ message: '  *Sua Retrospectiva* 🦊  ' }))
    )

    const message = await writer.write(stats)

    assert.equal(message, '*Sua Retrospectiva* 🦊')
    assert.isTrue(writer.enabled)
    assert.lengthOf(calls, 1)
    assert.equal(calls[0].model, MODEL)
    assert.equal(calls[0].contents, JSON.stringify(stats))
    assert.equal(calls[0].config?.systemInstruction, WRAPPED_SYSTEM_PROMPT)
    assert.equal(calls[0].config?.responseMimeType, 'application/json')
    assert.deepEqual(calls[0].config?.responseJsonSchema, {
      type: 'object',
      properties: { message: { type: 'string' } },
      required: ['message'],
    })
    assert.sameDeepMembers(calls[0].config?.safetySettings ?? [], [
      {
        category: HarmCategory.HARM_CATEGORY_HARASSMENT,
        threshold: HarmBlockThreshold.BLOCK_NONE,
      },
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
    ])
  })

  test('rejeita quando o modelo para por segurança', async ({ assert }) => {
    const { writer } = writerReturning(
      buildResponse(JSON.stringify({ message: 'oi' }), FinishReason.SAFETY)
    )

    await assert.rejects(() => writer.write(buildStats()), WrappedWriterRejectedError)
  })

  test('rejeita resposta vazia', async ({ assert }) => {
    const { writer } = writerReturning(buildResponse(''))

    await assert.rejects(() => writer.write(buildStats()), WrappedWriterRejectedError)
  })

  test('rejeita JSON inválido', async ({ assert }) => {
    const { writer } = writerReturning(buildResponse('não é json'))

    await assert.rejects(() => writer.write(buildStats()), WrappedWriterRejectedError)
  })

  test('rejeita JSON sem message', async ({ assert }) => {
    const { writer } = writerReturning(buildResponse(JSON.stringify({ text: 'oi' })))

    await assert.rejects(() => writer.write(buildStats()), WrappedWriterRejectedError)
  })

  test('rejeita message em branco', async ({ assert }) => {
    const { writer } = writerReturning(buildResponse(JSON.stringify({ message: '   ' })))

    await assert.rejects(() => writer.write(buildStats()), WrappedWriterRejectedError)
  })

  test('traduz 429 em WrappedWriterRateLimitError', async ({ assert }) => {
    const writer = writerThrowing(new ApiError({ message: 'quota', status: 429 }))

    await assert.rejects(() => writer.write(buildStats()), WrappedWriterRateLimitError)
  })

  test('propaga outros erros da API', async ({ assert }) => {
    const error = new ApiError({ message: 'boom', status: 500 })
    const writer = writerThrowing(error)

    try {
      await writer.write(buildStats())
      assert.fail('deveria ter lançado')
    } catch (caught) {
      assert.strictEqual(caught, error)
    }
  })

  test('opções HTTP têm timeout e retry só em 5xx, sem 429', ({ assert }) => {
    assert.equal(GEMINI_HTTP_OPTIONS.timeout, 600_000)
    assert.equal(GEMINI_HTTP_OPTIONS.retryOptions?.attempts, 2)
    assert.sameMembers(
      GEMINI_HTTP_OPTIONS.retryOptions?.httpStatusCodes ?? [],
      [500, 502, 503, 504]
    )
  })
})
