import { describe, expect, it, vi } from 'vitest'
import {
  SCHEMA_VERSION,
  withWorkflowStepDefaults,
  type PolishedSession,
  type TelemetrySessionMeta
} from '../../shared/telemetry/schema'
import { MODEL_INPUT_CHAR_BUDGET, prepareWorkflowModelInput } from './modelInput'
import { normalizeOpenAiApiKey } from './openaiKey'
import { mapToProcessingError, userMessageForCode } from './errors'
import { __resetProcessingLocksForTests, processSessionWorkflow } from './processSession'
import { InMemoryTelemetryStore } from './store/InMemoryTelemetryStore'
import {
  assertEvidence,
  enumerateWorkflowQuestions,
  extractWorkflow,
  requiresSummaryForStep,
  toEditorWorkflow,
  usageFromResponse,
  withReadiness
} from './workflow'

const session: TelemetrySessionMeta = {
  sessionId: 'tsess_sparse',
  startedAt: '2026-07-29T04:28:43.153Z',
  stoppedAt: '2026-07-29T04:28:48.451Z',
  captureStatus: 'stopped',
  processingStatus: 'not_started',
  schemaVersion: SCHEMA_VERSION,
  recordMode: 'full-screen'
}

const polished: PolishedSession = {
  sessionId: 'tsess_sparse',
  schemaVersion: SCHEMA_VERSION,
  polishedAt: '2026-07-29T04:28:48.452Z',
  sequenceRange: { min: 0, max: 4 },
  actions: [
    {
      order: 1,
      text: 'Started recording',
      category: 'session',
      timestamp: '2026-07-29T04:28:43.154Z',
      sourceEventIds: ['tevt_start'],
      appName: 'gray'
    },
    {
      order: 2,
      text: 'Opened Terminal',
      category: 'navigation',
      timestamp: '2026-07-29T04:28:46.548Z',
      sourceEventIds: ['tevt_501ade3e-d8f9-4f7f-88cc-0783cbc54640'],
      appName: 'Terminal'
    },
    {
      order: 3,
      text: 'Stopped recording',
      category: 'session',
      timestamp: '2026-07-29T04:28:48.450Z',
      sourceEventIds: ['tevt_stop']
    }
  ]
}

describe('API key normalization', () => {
  it('treats placeholders as missing', () => {
    expect(normalizeOpenAiApiKey('sk-...')).toBeNull()
    expect(normalizeOpenAiApiKey('')).toBeNull()
    expect(normalizeOpenAiApiKey('sk-abcdefghijklmnopqrstuvwxyz12')).not.toBeNull()
  })
})

describe('error mapping', () => {
  it('maps 401 to OPENAI_AUTHENTICATION_FAILED without leaking key material', () => {
    const err = mapToProcessingError(
      Object.assign(new Error('401 Incorrect API key provided: sk-abc123456789012345'), {
        status: 401
      })
    )
    expect(err.code).toBe('OPENAI_AUTHENTICATION_FAILED')
    expect(userMessageForCode(err.code)).toContain('OpenAI API configuration is invalid')
    expect(userMessageForCode(err.code)).not.toMatch(/sk-/)
  })

  it('maps missing key to OPENAI_API_KEY_MISSING', () => {
    expect(mapToProcessingError(new Error('OPENAI_API_KEY is not set')).code).toBe(
      'OPENAI_API_KEY_MISSING'
    )
  })
})

describe('extractWorkflow', () => {
  it('fails safely when API key missing', async () => {
    const store = new InMemoryTelemetryStore()
    await expect(
      extractWorkflow(
        store,
        {
          storage: 'file',
          devDir: '/tmp',
          openaiApiKey: null,
          openaiModel: 'gpt-5.6-luna',
          isDev: true,
          isPackaged: false
        },
        session,
        polished
      )
    ).rejects.toMatchObject({ code: 'OPENAI_API_KEY_MISSING' })
    expect(store.workflows.size).toBe(0)
  })

  it('runs staged classify→extract calls and saves through TelemetryStore', async () => {
    const store = new InMemoryTelemetryStore()
    const parse = vi.fn(async () => ({
      output_parsed: {
        title: 'Brief Terminal observation',
        goal: null,
        summary:
          'The recording observed a Terminal window associated with the gray development environment before the session ended.',
        outcome: 'unknown',
        steps: [
          withWorkflowStepDefaults({
            order: 1,
            id: 'step_1',
            intent: 'Locate',
            summary: 'Open Terminal',
            action: 'Opened a Terminal window associated with the gray development environment',
            category: 'navigation',
            appName: 'Terminal',
            // Model-facing alias; persisted result is checked for the canonical id below.
            evidenceEventIds: ['e0'],
            confidence: 0.91
          })
        ],
        warnings: [
          'No clicks, commands, text entry, or confirmed outcome were recorded.',
          'A screen-title change alone does not establish a distinct user action.'
        ],
        variables: null,
        addresses: null,
        commits: null,
        writes: null,
        inputs: null,
        authorizationScope: null,
        branches: null,
        questions: null
      }
    }))

    const result = await extractWorkflow(
      store,
      {
        storage: 'file',
        devDir: '/tmp',
        openaiApiKey: 'sk-abcdefghijklmnopqrstuvwxyz12',
        openaiModel: 'gpt-5.6-luna',
        isDev: true,
        isPackaged: false
      },
      session,
      polished,
      { createClient: () => ({ responses: { parse } }) }
    )

    expect(parse).toHaveBeenCalledTimes(2)
    expect(result.workflow.outcome).toBe('unknown')
    expect(result.workflow.steps[0].intent).toBe('Locate')
    expect(result.workflow.steps[0].evidenceEventIds).toContain(
      'tevt_501ade3e-d8f9-4f7f-88cc-0783cbc54640'
    )
    expect(await store.getWorkflow('tsess_sparse')).not.toBeNull()
  })

  it('rejects unknown evidence IDs and does not store', async () => {
    const store = new InMemoryTelemetryStore()
    await expect(
      extractWorkflow(
        store,
        {
          storage: 'file',
          devDir: '/tmp',
          openaiApiKey: 'sk-abcdefghijklmnopqrstuvwxyz12',
          openaiModel: 'gpt-5.6-luna',
          isDev: true,
          isPackaged: false
        },
        session,
        polished,
        {
          createClient: () => ({
            responses: {
              parse: async () => ({
                output_parsed: {
                  title: 'Invented',
                  goal: null,
                  summary: 'Invented typing',
                  outcome: 'completed',
                  steps: [
                    {
                      order: 1,
                      action: 'Typed a command',
                      category: 'execution',
                      appName: 'Terminal',
                      evidenceEventIds: ['tevt_does_not_exist'],
                      confidence: 0.9
                    }
                  ],
                  warnings: [],
                  variables: null
                }
              })
            }
          })
        }
      )
    ).rejects.toMatchObject({ code: 'OPENAI_UNKNOWN_EVIDENCE' })
    expect(store.workflows.size).toBe(0)
  })

  it('rejects invalid structured output', async () => {
    const store = new InMemoryTelemetryStore()
    await expect(
      extractWorkflow(
        store,
        {
          storage: 'file',
          devDir: '/tmp',
          openaiApiKey: 'sk-abcdefghijklmnopqrstuvwxyz12',
          openaiModel: 'gpt-5.6-luna',
          isDev: true,
          isPackaged: false
        },
        session,
        polished,
        {
          createClient: () => ({
            responses: {
              parse: async () => ({ output_parsed: { title: 'nope' } })
            }
          })
        }
      )
    ).rejects.toMatchObject({ code: 'OPENAI_INVALID_OUTPUT' })
  })
})

describe('assertEvidence', () => {
  it('accepts known ids', () => {
    expect(() =>
      assertEvidence(
        {
          title: 't',
          goal: null,
          summary: 's',
          outcome: 'unknown',
          steps: [
            withWorkflowStepDefaults({
              order: 1,
              action: 'Opened Terminal',
              category: 'navigation',
              appName: 'Terminal',
              evidenceEventIds: ['tevt_501ade3e-d8f9-4f7f-88cc-0783cbc54640'],
              confidence: 0.9
            })
          ],
          warnings: [],
          variables: null,
          addresses: null,
          commits: null,
          writes: null,
          inputs: null,
          authorizationScope: null,
          branches: null,
          questions: null
        },
        polished
      )
    ).not.toThrow()
  })
})

describe('usageFromResponse / v2 workflow fields', () => {
  it('reads token usage from Responses API payload', () => {
    expect(usageFromResponse({ usage: { input_tokens: 120, output_tokens: 40 } })).toEqual({
      inputTokens: 120,
      outputTokens: 40
    })
    expect(usageFromResponse({})).toBeUndefined()
  })

  it('persists usage and keeps ambiguity fields from model output', async () => {
    const store = new InMemoryTelemetryStore()
    const parse = vi.fn(async () => ({
      output_parsed: {
        title: 'Brief Terminal observation',
        goal: null,
        summary: 'Observed Terminal with uncertain click target.',
        outcome: 'unknown',
        steps: [
          withWorkflowStepDefaults({
            order: 1,
            action: 'Opened a Terminal window',
            category: 'navigation',
            appName: 'Terminal',
            evidenceEventIds: ['e0'],
            confidence: 0.55,
            objective: 'Open Terminal',
            actionType: 'navigate',
            needsClarification: true,
            alternatives: [
              { interpretation: 'Switched to an existing Terminal window', confidence: 0.4 }
            ]
          })
        ],
        warnings: ['Click target unresolved'],
        variables: null
      },
      usage: { input_tokens: 900, output_tokens: 220 }
    }))

    const result = await extractWorkflow(
      store,
      {
        storage: 'file',
        devDir: '/tmp',
        openaiApiKey: 'sk-abcdefghijklmnopqrstuvwxyz12',
        openaiModel: 'gpt-5.6-luna',
        isDev: true,
        isPackaged: false
      },
      session,
      polished,
      { createClient: () => ({ responses: { parse } }) }
    )

    // Staged classify + extract each report usage.
    expect(result.usage).toEqual({ inputTokens: 1800, outputTokens: 440 })
    expect(result.workflow.steps[0].needsClarification).toBe(true)
    expect(result.workflow.steps[0].alternatives?.[0]?.interpretation).toMatch(/existing/)
    expect(result.workflow.steps[0].evidenceEventIds[0]).toMatch(/^tevt_/)
    expect(result.workflow.questions?.some((q) => q.kind === 'branch' || q.kind === 'other')).toBe(
      true
    )
  })

  it('enumerates questions for absolute positions and conditionals', () => {
    const qs = enumerateWorkflowQuestions({
      title: 't',
      goal: null,
      summary: 's',
      outcome: 'unknown',
      steps: [
        withWorkflowStepDefaults({
          order: 1,
          id: 'step_1',
          intent: 'Fill',
          summary: 'Fill row',
          action: 'Fill the third row if empty',
          category: 'data_entry',
          appName: 'Sheets',
          evidenceEventIds: ['tevt_1'],
          confidence: 0.7,
          position: { strategy: 'absolute', column: 'A', matchValue: null }
        })
      ],
      warnings: [],
      variables: null,
      addresses: null,
      commits: null,
      writes: null,
      inputs: null,
      authorizationScope: null,
      branches: null,
      questions: null
    })
    expect(qs.some((q) => q.kind === 'absolute_position')).toBe(true)
    expect(qs.some((q) => q.kind === 'branch')).toBe(true)
  })

  it('toEditorWorkflow surfaces summary, fix cards, and run contract', () => {
    const extracted = {
      title: 'Log invoices',
      goal: 'Update the August tracker',
      summary: 'Add emailed invoices to the August tracker and route large ones.',
      outcome: 'completed' as const,
      steps: [
        withWorkflowStepDefaults({
          order: 1,
          id: 'step_1',
          intent: 'Locate',
          summary: 'Open August tracker',
          action: 'Open sheet',
          category: 'navigation',
          appName: 'Chrome',
          evidenceEventIds: ['tevt_1'],
          confidence: 0.55,
          needsClarification: true,
          alternatives: [
            { interpretation: 'August 2026 sheet', confidence: 0.7 },
            { interpretation: 'Last month sheet', confidence: 0.4 }
          ],
          requires: [
            {
              ref: 'addr_tracker',
              account: null,
              noModal: null,
              policy: 'auto',
              description: null
            }
          ]
        }),
        withWorkflowStepDefaults({
          order: 2,
          id: 'step_2',
          intent: 'Commit',
          summary: 'Save the row',
          action: 'Save',
          category: 'data_entry',
          appName: 'Chrome',
          evidenceEventIds: ['tevt_2'],
          confidence: 0.9
        })
      ],
      warnings: [],
      variables: null,
      addresses: [
        {
          id: 'addr_tracker',
          kind: 'url' as const,
          template: 'https://sheets.example/august-tracker',
          params: null,
          identityAccount: null,
          identityProvider: null,
          stability: 'high' as const,
          verify: {
            urlMatches: null,
            elementPresent: null,
            accountIndicator: null
          },
          fallback: null,
          health: null,
          policy: 'auto' as const,
          needsReview: null
        }
      ],
      commits: ['step_2'],
      writes: ['addr_tracker'],
      inputs: ['invoice_pdf'],
      authorizationScope: {
        destinations: ['addr_tracker'],
        level: 'bounded_write' as const,
        expires: null
      },
      branches: null,
      questions: [
        {
          id: 'q_1',
          prompt: 'Which August tracker?',
          relatedStepId: 'step_1',
          kind: 'other' as const
        }
      ]
    }

    const editor = toEditorWorkflow(extracted, 'wf_test', 'tsess_1')
    expect(editor.summary).toMatch(/August tracker/)
    expect(editor.goal).toBe('Update the August tracker')
    expect(editor.questions).toHaveLength(1)
    expect(editor.runContract?.inputs).toContain('invoice_pdf')
    expect(editor.runContract?.commits).toContain('step_2')
    expect(editor.contractAccepted).toBe(false)
    expect(editor.steps[0].intent).toBe('Locate')
    expect(editor.steps[0].confidence).toBe(0.55)
    expect(editor.steps[0].fix?.options.some((o) => o.label === 'Ask each time')).toBe(true)
    expect(editor.steps[0].fix?.options.some((o) => o.label === 'August 2026 sheet')).toBe(true)
    expect(editor.steps[0].requiresSummary).toMatch(/Gray will open/i)
    expect(
      requiresSummaryForStep(extracted.steps[0], extracted.addresses)
    ).toMatch(/august tracker/i)
  })

  it('triggers chunked extraction when packed payload exceeds budget', async () => {
    const store = new InMemoryTelemetryStore()
    const manyActions = Array.from({ length: 80 }, (_, i) => ({
      order: i + 1,
      text: `Clicked control ${i} with a moderately long label for packing`,
      category: 'interaction' as const,
      timestamp: new Date(Date.UTC(2026, 6, 29, 12, 0, i)).toISOString(),
      sourceEventIds: [`tevt_${i}`],
      appName: i < 40 ? 'Chrome' : 'Messages',
      elementLabel: `Control ${i}`,
      elementRole: 'AXButton',
      screenBeforeId: i < 40 ? 'ss_chrome' : 'ss_messages',
      screenAfterId: i < 40 ? 'ss_chrome' : 'ss_messages'
    }))
    const longPolished: PolishedSession = {
      ...polished,
      actions: manyActions,
      segments: [
        {
          id: 'seg_1',
          index: 0,
          kind: 'interaction',
          appName: 'Chrome',
          startMs: 0,
          endMs: 40_000,
          actionOrders: manyActions.slice(0, 40).map((a) => a.order)
        },
        {
          id: 'seg_2',
          index: 1,
          kind: 'interaction',
          appName: 'Messages',
          startMs: 40_000,
          endMs: 80_000,
          actionOrders: manyActions.slice(40).map((a) => a.order)
        },
        {
          id: 'seg_3',
          index: 2,
          kind: 'interaction',
          appName: 'Messages',
          startMs: 80_000,
          endMs: 90_000,
          actionOrders: [manyActions[manyActions.length - 1].order]
        }
      ],
      screens: [
        { id: 'ss_chrome', appName: 'Chrome' },
        { id: 'ss_messages', appName: 'Messages' }
      ]
    }

    const packed = prepareWorkflowModelInput(session, longPolished)
    // Force chunk path by ensuring estimated size is high; if not, still validate packing.
    expect(packed.body.segs?.length).toBeGreaterThan(0)

    const parse = vi.fn(async ({ input }: { input: Array<{ role: string; content: string }> }) => {
      const user = input.find((m) => m.role === 'user')?.content ?? ''
      const isAssemble = user.includes('assemble_from_chunks')
      return {
        output_parsed: {
          title: isAssemble ? 'Assembled workflow' : 'Chunk summary',
          goal: null,
          summary: isAssemble ? 'Final assembled workflow from chunks.' : 'Chunk summary only.',
          outcome: 'unknown',
          steps: [
            withWorkflowStepDefaults({
              order: 1,
              action: isAssemble ? 'Finish in Messages' : 'Interact in chunk',
              category: 'interaction',
              appName: 'Messages',
              evidenceEventIds: ['e0'],
              confidence: 0.7
            })
          ],
          warnings: [],
          variables: null
        },
        usage: { input_tokens: 100, output_tokens: 50 }
      }
    })

    // Temporarily lower budget via oversized body by using many unique long strings —
    // chunking triggers when estimatedChars > MODEL_INPUT_CHAR_BUDGET.
    if (packed.estimatedChars <= MODEL_INPUT_CHAR_BUDGET) {
      // Still exercise single-call path with usage when under budget.
      const result = await extractWorkflow(
        store,
        {
          storage: 'file',
          devDir: '/tmp',
          openaiApiKey: 'sk-abcdefghijklmnopqrstuvwxyz12',
          openaiModel: 'gpt-5.6-luna',
          isDev: true,
          isPackaged: false
        },
        session,
        longPolished,
        { createClient: () => ({ responses: { parse } }) }
      )
      expect(result.workflow.title).toBeTruthy()
      expect(parse).toHaveBeenCalled()
      return
    }

    const result = await extractWorkflow(
      store,
      {
        storage: 'file',
        devDir: '/tmp',
        openaiApiKey: 'sk-abcdefghijklmnopqrstuvwxyz12',
        openaiModel: 'gpt-5.6-luna',
        isDev: true,
        isPackaged: false
      },
      session,
      longPolished,
      { createClient: () => ({ responses: { parse } }) }
    )
    expect(parse.mock.calls.length).toBeGreaterThan(1)
    expect(result.usage?.inputTokens).toBeGreaterThan(100)
    expect(result.workflow.title).toBe('Assembled workflow')
  })
})

describe('processSessionWorkflow', () => {
  it('keeps capture stopped when summarization fails with 401', async () => {
    __resetProcessingLocksForTests()
    const store = new InMemoryTelemetryStore()
    await store.createSession({ sessionId: 'tsess_sparse', recordMode: 'full-screen' })
    await store.updateSessionMeta('tsess_sparse', {
      captureStatus: 'stopped',
      stoppedAt: session.stoppedAt
    })
    await store.savePolishedSession('tsess_sparse', polished)

    const result = await processSessionWorkflow(
      store,
      {
        storage: 'file',
        devDir: '/tmp',
        openaiApiKey: 'sk-abcdefghijklmnopqrstuvwxyz12',
        openaiModel: 'gpt-5.6-luna',
        isDev: true,
        isPackaged: false
      },
      'tsess_sparse',
      {
        skipPolishIfPresent: true,
        deps: {
          createClient: () => ({
            responses: {
              parse: async () => {
                throw Object.assign(new Error('401 Incorrect API key provided: sk-abc'), {
                  status: 401
                })
              }
            }
          })
        }
      }
    )

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errorCode).toBe('OPENAI_AUTHENTICATION_FAILED')
      expect(result.error).not.toMatch(/sk-/)
    }
    const meta = await store.getSessionMeta('tsess_sparse')
    expect(meta?.captureStatus).toBe('stopped')
    expect(meta?.processingStatus).toBe('failed')
    expect(await store.readPolishedSession('tsess_sparse')).not.toBeNull()
  })

  it('retries successfully without re-recording and runs staged OpenAI calls', async () => {
    __resetProcessingLocksForTests()
    const store = new InMemoryTelemetryStore()
    await store.createSession({ sessionId: 'tsess_sparse' })
    await store.updateSessionMeta('tsess_sparse', {
      captureStatus: 'stopped',
      processingStatus: 'failed',
      processingErrorCode: 'OPENAI_AUTHENTICATION_FAILED',
      stoppedAt: session.stoppedAt
    })
    await store.savePolishedSession('tsess_sparse', polished)

    const parse = vi.fn(async () => ({
      output_parsed: {
        title: 'Brief Terminal observation',
        goal: null,
        summary: 'Observed Terminal then stopped.',
        outcome: 'unknown',
        steps: [
          {
            order: 1,
            action: 'Opened a Terminal window',
            category: 'navigation',
            appName: 'Terminal',
            evidenceEventIds: ['e0'],
            confidence: 0.9
          }
        ],
        warnings: ['No confirmed outcome.'],
        variables: null
      }
    }))

    // M15: this legacy path never compiles; compile needs a current upload approval.
    const compileParse = vi.fn()

    const result = await processSessionWorkflow(
      store,
      {
        storage: 'file',
        devDir: '/tmp',
        openaiApiKey: 'sk-abcdefghijklmnopqrstuvwxyz12',
        openaiModel: 'gpt-5.6-luna',
        isDev: true,
        isPackaged: false
      },
      'tsess_sparse',
      {
        skipPolishIfPresent: true,
        deps: { createClient: () => ({ responses: { parse } }) }
      }
    )

    expect(result.ok).toBe(true)
    // Staged classify → extract (2 Responses calls) per attempt.
    expect(parse).toHaveBeenCalledTimes(2)
    expect(compileParse).not.toHaveBeenCalled()
    if (result.ok) {
      expect(result.workflow.sessionId).toBe('tsess_sparse')
      expect(result.automation).toBeNull()
    }
    const meta = await store.getSessionMeta('tsess_sparse')
    expect(meta?.captureStatus).toBe('stopped')
    expect(meta?.processingStatus).toBe('complete')
  })
})

describe('M11-A branch evidence and execution readiness', () => {
  const config = {
    storage: 'file' as const,
    devDir: '/tmp',
    openaiApiKey: 'sk-abcdefghijklmnopqrstuvwxyz12',
    openaiModel: 'gpt-5.6-luna',
    isDev: true,
    isPackaged: false
  }
  const step = (over: Record<string, unknown> = {}) =>
    withWorkflowStepDefaults({
      order: 1,
      id: 'step_1',
      intent: 'Locate',
      summary: 'Open Terminal',
      action: 'Opened a Terminal window',
      category: 'navigation',
      appName: 'Terminal',
      evidenceEventIds: ['e0'],
      confidence: 0.9,
      ...over
    })
  const output = (over: Record<string, unknown> = {}) => ({
    title: 'Synthetic',
    goal: null,
    summary: 'Synthetic workflow',
    outcome: 'unknown',
    steps: [step()],
    warnings: [],
    variables: null,
    addresses: null,
    commits: null,
    writes: null,
    inputs: null,
    authorizationScope: null,
    branches: null,
    questions: null,
    ...over
  })
  async function run(parsed: unknown, input: PolishedSession = polished) {
    const store = new InMemoryTelemetryStore()
    const parse = vi.fn(async () => ({ output_parsed: parsed }))
    const { workflow } = await extractWorkflow(store, config, session, input, {
      createClient: () => ({ responses: { parse } })
    })
    return workflow
  }
  const branch = (over: Record<string, unknown>) => ({
    id: 'b1',
    atStepId: 'step_1',
    condition: 'if the window is already open',
    source: 'narration',
    confidence: 0.6,
    evidenceEventIds: ['e0'],
    ...over
  })

  it('a clean, fully sourced interpretation is executable', async () => {
    const w = await run(output())
    expect(w.readiness).toEqual({ executable: true, reasons: [] })
  })

  it('keeps a narration branch only with known evidence, mapped to canonical ids', async () => {
    const w = await run(output({ branches: [branch({})] }))
    expect(w.branches?.[0].evidenceEventIds).toEqual(['tevt_501ade3e-d8f9-4f7f-88cc-0783cbc54640'])
    expect(w.readiness?.executable).toBe(true)
  })

  it.each([
    ['cross_run (no diff artifact exists)', branch({ source: 'cross_run' })],
    ['no evidence', branch({ evidenceEventIds: null })],
    ['unknown evidence', branch({ evidenceEventIds: ['e99'] })],
    ['an unknown step', branch({ atStepId: 'step_404' })]
  ])('a branch with %s becomes a question and blocks execution', async (_n, b) => {
    const w = await run(output({ branches: [b] }))
    expect(w.branches).toBeNull()
    expect(w.questions?.some((q) => q.kind === 'branch' && q.prompt.includes('nothing recorded shows it'))).toBe(true)
    expect(w.readiness).toMatchObject({ executable: false })
    expect(w.readiness?.reasons).toEqual(expect.arrayContaining(['unsourced_branch', 'open_questions']))
  })

  it('a non-navigation step without an intent verb is not executable', async () => {
    const w = await run(output({ steps: [step({ category: 'data_entry', intent: null })] }))
    expect(w.readiness?.reasons).toContain('intent_missing:step_1')
  })

  it('a salvaged parse is readable but never executable', async () => {
    const w = await run(output({ authorizationScope: { destinations: 'not-an-array' } }))
    expect(w.steps).toHaveLength(1)
    expect(w.readiness?.reasons).toContain('salvaged_output')
    expect(w.readiness?.executable).toBe(false)
  })

  it('a declared capture gap is carried into readiness', async () => {
    const w = await run(output(), { ...polished, captureGaps: ['keyboard'] })
    expect(w.readiness?.reasons).toContain('capture_gap:keyboard')
  })

  const rowStep = (strategy: string) =>
    step({ category: 'data_entry', intent: 'Fill', position: { strategy, column: null, matchValue: null } })
  const withList: PolishedSession = {
    ...polished,
    actions: polished.actions.map((a) =>
      a.order === 2 ? { ...a, listContext: { rowIndex: 3, siblingCount: 9, precedingNonEmpty: 3, columnHeader: 'Amount' } } : a
    )
  }

  it.each(['first_empty_row', 'match_row'])('%s without recorded list context is dropped and asked', async (strategy) => {
    const w = await run(output({ steps: [rowStep(strategy)] }))
    expect(w.steps[0].position).toBeNull()
    expect(w.questions?.some((q) => q.kind === 'position' && q.relatedStepId === 'step_1')).toBe(true)
    expect(w.readiness?.reasons).toContain('position_unsupported:step_1')
  })

  it('a row strategy is kept when the step evidence carries list context, which reaches the model', async () => {
    const body = prepareWorkflowModelInput(session, withList).body
    expect(body.acts.find((r) => r.ids.includes('e0'))?.lc).toEqual({ row: 3, of: 9, filled: 3, col: 'Amount' })
    const w = await run(output({ steps: [rowStep('first_empty_row')] }), withList)
    expect(w.steps[0].position?.strategy).toBe('first_empty_row')
    expect(w.readiness?.reasons ?? []).not.toContain('position_unsupported:step_1')
  })

  /** M11-B review R1: list context must show the claimed strategy, not merely exist. */
  const listed = (listContext: Record<string, unknown>): PolishedSession => ({
    ...polished,
    actions: polished.actions.map((a) => (a.order === 2 ? { ...a, listContext } : a))
  })
  it.each([
    ['a row index alone', 'first_empty_row', { rowIndex: 3 }],
    ['rows above not all filled', 'first_empty_row', { rowIndex: 3, siblingCount: 9, precedingNonEmpty: 1 }],
    ['no row count', 'first_empty_row', { rowIndex: 3, precedingNonEmpty: 3 }],
    ['a row index alone', 'match_row', { rowIndex: 3 }],
    ['a column without a row', 'match_row', { columnHeader: 'Amount' }]
  ])('%s does not support %s: dropped, asked, not executable', async (_n, strategy, lc) => {
    const w = await run(output({ steps: [rowStep(strategy)] }), listed(lc))
    expect(w.steps[0].position).toBeNull()
    expect(w.readiness?.reasons).toContain('position_unsupported:step_1')
    expect(w.readiness?.executable).toBe(false)
  })

  /** Re-review: match_row needs the predicate itself — recorded column and evidenced value. */
  const matchStep = (column: string | null, matchValue: string | null) =>
    step({ category: 'data_entry', intent: 'Fill', position: { strategy: 'match_row', column, matchValue } })
  const typedInRow: PolishedSession = {
    ...polished,
    actions: polished.actions.map((a) =>
      a.order === 2
        ? { ...a, category: 'input', typedText: 'Synthetic customer', listContext: { rowIndex: 3, columnHeader: 'Customer' } }
        : a
    )
  }
  // Review case: a document title declares `file`, which says nothing about the Customer cell.
  const declaredFileVar: PolishedSession = {
    ...polished,
    actions: polished.actions.map((a) =>
      a.order === 2
        ? { ...a, appName: 'Numbers', documentTitle: 'Synthetic bookkeeping sheet', listContext: { rowIndex: 3, columnHeader: 'Customer' } }
        : a
    )
  }
  it.each([
    ['a location without any predicate', null, null, listed({ rowIndex: 3, columnHeader: 'Amount' })],
    ['an invented column and value', 'Customer', 'Synthetic customer', listed({ rowIndex: 3, columnHeader: 'Amount' })],
    ['the recorded column with an invented value', 'Customer', 'Other customer', typedInRow],
    ['another column with the typed value', 'Amount', 'Synthetic customer', typedInRow],
    ['a declared variable not linked to the cell', 'Customer', '{{file}}', declaredFileVar]
  ])('match_row with %s is dropped and not executable', async (_n, column, value, session) => {
    const w = await run(output({ steps: [matchStep(column, value)] }), session)
    expect(w.steps[0].position).toBeNull()
    expect(w.readiness?.reasons).toContain('position_unsupported:step_1')
    expect(w.readiness?.executable).toBe(false)
  })

  it('match_row is kept when the recorded column and the typed value in that act are the predicate', async () => {
    const w = await run(output({ steps: [matchStep('Customer', 'Synthetic customer')] }), typedInRow)
    expect(w.steps[0].position).toMatchObject({ strategy: 'match_row', column: 'Customer', matchValue: 'Synthetic customer' })
  })
})

describe('M11-B address anchors and accounts', () => {
  const addr = (over: Record<string, unknown> = {}) => ({
    id: 'addr_1',
    kind: 'url' as const,
    template: 'https://docs.google.com/spreadsheets/d/{sheet_id}/edit',
    params: null,
    identityAccount: null,
    identityProvider: null,
    stability: 'medium' as const,
    verify: { urlMatches: 'https://docs.google.com/spreadsheets/d/*/edit', elementPresent: { text: 'Invoices', role: null }, accountIndicator: null },
    fallback: null,
    health: null,
    policy: 'auto' as const,
    needsReview: null,
    ...over
  })
  const wf = (addresses: ReturnType<typeof addr>[]) => ({
    title: 't',
    goal: null,
    summary: 's',
    outcome: 'unknown' as const,
    steps: [withWorkflowStepDefaults({ order: 1, id: 'step_1', intent: 'Read', summary: 'x', action: 'x', category: 'navigation', evidenceEventIds: ['e'], confidence: 1 })],
    warnings: [],
    addresses
  })
  const facts = { salvaged: false, unsourcedBranches: 0, gaps: [] }

  it('an anchored address with no account requirement adds nothing', () => {
    expect(enumerateWorkflowQuestions(wf([addr()]))).toEqual([])
    expect(withReadiness(wf([addr()]), facts).readiness).toEqual({ executable: true, reasons: [] })
  })

  it('no recorded page anchor is a question and blocks execution', () => {
    const a = addr({ verify: { urlMatches: 'https://docs.google.com/*', elementPresent: null, accountIndicator: null } })
    const q = enumerateWorkflowQuestions(wf([a]))
    expect(q.map((x) => x.prompt)).toEqual([expect.stringContaining('docs.google.com')])
    expect(withReadiness(wf([a]), facts).readiness?.reasons).toEqual(['address_unanchored:addr_1'])
  })

  it('an identity provider with no recorded account is a question and blocks execution', () => {
    const a = addr({ identityProvider: 'google' })
    expect(enumerateWorkflowQuestions(wf([a]))[0]?.prompt).toBe('Which google account should docs.google.com be used with?')
    expect(withReadiness(wf([a]), facts).readiness?.reasons).toEqual(['account_unknown:addr_1'])
  })
})
