import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SCHEMA_VERSION,
  type ExtractedWorkflow,
  type TelemetryEvent
} from '../../shared/telemetry/schema'
import { polishSession } from '../telemetry/polish'
import { InMemoryTelemetryStore } from '../telemetry/store/InMemoryTelemetryStore'

// Synthetic fixtures only. Transports reject; actuator and runner are fakes.
const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  store: null as unknown as InMemoryTelemetryStore,
  runnerStarts: 0,
  actuatorUses: 0,
  parse: vi.fn(),
  runnerOpts: [] as any[],
  controls: [] as string[],
  dialogs: [] as any[],
  dialog: async () => ({ response: 1 }),
  axTrusted: true,
  ownerOk: true
}))

vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => '/nonexistent-test-path' },
  BrowserWindow: { getAllWindows: () => [] },
  dialog: {
    showMessageBox: (opts: unknown) => {
      h.dialogs.push(opts)
      return h.dialog()
    }
  },
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => h.handlers.set(channel, fn)
  }
}))

vi.mock('openai', () => {
  class OpenAI {
    responses = {
      parse: (...args: unknown[]) => {
        h.parse(...args)
        return Promise.reject(new Error('transport disabled in tests'))
      }
    }
  }
  return { default: OpenAI, OpenAI, toFile: async () => ({}) }
})

vi.mock('../telemetry', () => ({
  getTelemetryStore: () => h.store,
  getTelemetryConfig: () => ({
    storage: 'file',
    devDir: '/nonexistent-test-path',
    openaiApiKey: 'sk-test-synthetic-not-a-real-key-0000000000',
    openaiModel: 'test-model',
    isDev: true,
    isPackaged: false
  }),
  getTelemetryRecorder: () => null,
  requireSessionOwner: () => (h.ownerOk ? { ok: true } : { ok: false, error: 'Session ownership mismatch' })
}))

vi.mock('./JxaActuator', () => ({
  JxaActuator: class {
    constructor() {
      h.actuatorUses += 1
    }
    static isAccessibilityTrusted() {
      h.actuatorUses += 1
      return h.axTrusted
    }
  }
}))

vi.mock('./runner', () => ({
  AutomationRunner: class {
    constructor(opts: unknown) {
      h.runnerStarts += 1
      h.runnerOpts.push(opts)
    }
    private done: (() => void) | null = null
    private live = true
    start() {
      return new Promise<void>((r) => (this.done = r))
    }
    isRunning() {
      return this.live
    }
    control(c: { kind: string }) {
      h.controls.push(c.kind)
      if (c.kind === 'stop') {
        this.live = false
        this.done?.()
      }
    }
  }
}))

vi.mock('../telemetry/automation/compile', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../telemetry/automation/compile')>()
  return { ...mod, compileAutomationScript: vi.fn(mod.compileAutomationScript) }
})

const { registerAutomationIpc, stopAutomationRun } = await import('./index')
const { compileAutomationScript } = await import('../telemetry/automation/compile')

const SID = 'tsess_m1_run_synthetic'

const events: TelemetryEvent[] = [
  {
    schemaVersion: SCHEMA_VERSION,
    sessionId: SID,
    eventId: 'e1',
    sequence: 1,
    timestamp: '2026-01-01T12:00:01.000Z',
    elapsedMs: 1000,
    type: 'click',
    data: { appName: 'FixtureApp', elementLabel: 'Open', elementRole: 'AXButton' }
  }
]

const syntheticWorkflow = {
  title: 'Synthetic fixture',
  goal: null,
  summary: 'Synthetic summary.',
  outcome: 'completed',
  steps: [
    {
      order: 1,
      action: 'Click Open',
      category: 'interaction',
      appName: 'FixtureApp',
      evidenceEventIds: ['e1'],
      confidence: 0.9
    }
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
} as unknown as ExtractedWorkflow

function remoteCalls() {
  return {
    compileAutomationScript: vi.mocked(compileAutomationScript).mock.calls.length,
    responsesTransport: h.parse.mock.calls.length
  }
}

const ZERO = { compileAutomationScript: 0, responsesTransport: 0 }

async function runStart(payload: Record<string, unknown>): Promise<any> {
  return h.handlers.get('automation:runStart')!({}, { sessionId: SID, ...payload })
}

async function storeState() {
  return JSON.stringify([await h.store.getAutomationScript(SID), await h.store.getWorkflow(SID)])
}

beforeEach(async () => {
  stopAutomationRun()
  await new Promise((r) => setTimeout(r, 0))
  h.handlers.clear()
  h.runnerStarts = 0
  h.actuatorUses = 0
  h.runnerOpts = []
  h.controls = []
  h.dialogs = []
  h.dialog = async () => ({ response: 1 })
  h.axTrusted = true
  h.ownerOk = true
  h.store = new InMemoryTelemetryStore()
  await h.store.createSession({ sessionId: SID })
  await h.store.appendEvents(SID, events)
  await h.store.updateSessionMeta(SID, { captureStatus: 'stopped', processingStatus: 'complete' })
  await h.store.savePolishedSession(SID, await polishSession(h.store, SID))
  await h.store.saveWorkflow(SID, syntheticWorkflow, 'test-model')
  registerAutomationIpc()
})

describe('automation:runStart — M5 run contract hold', () => {
  const script = {
    ops: [{ op: 'keystroke', chord: 'Cmd+S', stepOrder: 1, evidenceEventIds: ['e1'], confidence: 0.9 }],
    warnings: []
  } as any

  it.each([
    ['no grant', {}],
    ['UI authorization bool', { authorized: true, approved: true }],
    ['claimed grant', { grant: { id: 'g1', scope: ['example.com'] } }],
    ['empty scope', { allowedAddressIds: [], grant: { scope: [] } }],
    ['expired scope', { grant: { scope: ['example.com'], expiresAt: '2000-01-01T00:00:00Z' } }],
    ['unknown mode', { mode: 'turbo' }],
    ['authorized mode', { mode: 'authorized' }],
    ['simulated mode', { mode: 'simulated' }],
    ['recompile request', { recompileIfNeeded: true, editorSteps: [{ index: 0, title: 'Renamed' }] }]
  ])('%s → RUN_CONTRACT_REQUIRED with zero side effects', async (_name, payload) => {
    await h.store.saveAutomationScript(SID, script, 'test-model')
    const before = await storeState()
    const result = await runStart(payload)
    expect(result).toMatchObject({ ok: false, errorCode: 'RUN_CONTRACT_REQUIRED' })
    expect(result.error).toMatch(/Nothing was run/)
    expect(h.runnerStarts).toBe(0)
    expect(h.actuatorUses).toBe(0)
    expect(remoteCalls()).toEqual(ZERO)
    expect(await storeState()).toBe(before)
  })

  it('a missing script is refused the same way, before any compile', async () => {
    expect(await runStart({})).toMatchObject({ ok: false, errorCode: 'RUN_CONTRACT_REQUIRED' })
    expect(remoteCalls()).toEqual(ZERO)
    expect(await h.store.getAutomationScript(SID)).toBeFalsy()
  })

  it('run controls and status report no run', async () => {
    for (const ch of ['automation:runStop', 'automation:runTakeOver', 'automation:runAnswer']) {
      expect(await h.handlers.get(ch)!({}, { value: 'x' })).toMatchObject({ ok: false })
    }
    expect(await h.handlers.get('automation:runStatus')!({})).toEqual({ running: false, runId: null })
  })
})

describe('automation:runStart — M12 single-run authorization', () => {
  const URL_OK = 'https://example.com/report'
  const anchored = {
    id: 'addr_1',
    kind: 'url',
    template: URL_OK,
    params: null,
    identityAccount: null,
    identityProvider: null,
    stability: 'high',
    verify: { urlMatches: URL_OK, elementPresent: { text: 'Report', role: null }, accountIndicator: null },
    fallback: null,
    health: null,
    policy: 'assist',
    needsReview: null
  }
  const ready = (over: Record<string, unknown> = {}) =>
    ({ ...syntheticWorkflow, addresses: [anchored], readiness: { executable: true, reasons: [] }, ...over }) as unknown as ExtractedWorkflow
  const op = (o: Record<string, unknown>) => ({ stepOrder: 1, evidenceEventIds: ['e1'], confidence: 0.9, timeoutMs: 5000, label: null, appName: null, appBundleId: null, url: null, urlVariableKey: null, elementRole: null, elementLabel: null, elementPath: null, chord: null, variableKey: null, literalText: null, waitCondition: null, waitValue: null, prompt: null, clickX: null, clickY: null, ...o })
  const safeOps = [
    op({ op: 'open_app', appName: 'Safari' }),
    op({ op: 'open_url', url: URL_OK, appName: 'Safari' }),
    op({ op: 'wait_for', waitCondition: 'app_frontmost', appName: 'Safari' })
  ]
  async function setup(ops: unknown[] = safeOps, workflow: ExtractedWorkflow = ready(), stale = false) {
    await h.store.saveWorkflow(SID, workflow, 'test-model')
    await h.store.saveAutomationScript(SID, { ops, warnings: [] } as any, 'test-model', { stale })
  }

  it('an approved safe read starts once, bound to the pilot ops and exact destinations', async () => {
    await setup()
    const r = await runStart({})
    expect(r).toMatchObject({ ok: true, grant: { singleRun: true } })
    expect(h.dialogs).toHaveLength(1)
    expect(h.dialogs[0].detail).toContain(URL_OK)
    expect(h.runnerOpts[0]).toMatchObject({ mode: 'supervised', allowedOps: ['open_app', 'open_url', 'wait_for'], allowedUrls: [URL_OK], arrivals: [{ url: URL_OK, anchorText: 'Report', anchorRole: null }] })
    expect(remoteCalls()).toEqual(ZERO)
  })

  it('Cancel runs nothing', async () => {
    await setup()
    h.dialog = async () => ({ response: 0 })
    expect(await runStart({})).toMatchObject({ ok: false, errorCode: 'RUN_NOT_APPROVED' })
    expect(h.runnerStarts).toBe(0)
  })

  it('approval is for one run: the next start asks again', async () => {
    await setup()
    await runStart({})
    stopAutomationRun(SID)
    await new Promise((r) => setTimeout(r, 0))
    await runStart({})
    expect(h.dialogs).toHaveLength(2)
    expect(h.runnerStarts).toBe(2)
  })

  it.each([
    ['a click', [op({ op: 'activate_element', elementLabel: 'Open' })], ready(), false, 'op_not_allowed:1:activate_element'],
    ['an unreviewed destination', [op({ op: 'open_url', url: 'https://example.com/other' })], ready(), false, 'destination_unverified:1'],
    ['a variable destination', [op({ op: 'open_url', urlVariableKey: 'u' })], ready(), false, 'url_not_literal:1'],
    ['an unknown account', safeOps, ready({ addresses: [{ ...anchored, identityProvider: 'google' }] }), false, 'destination_unverified:1'],
    ['an unanchored page', safeOps, ready({ addresses: [{ ...anchored, verify: { ...anchored.verify, elementPresent: null } }] }), false, 'destination_unverified:1'],
    ['an anchor with no text', safeOps, ready({ addresses: [{ ...anchored, verify: { ...anchored.verify, elementPresent: { text: null, role: 'AXButton' } } }] }), false, 'destination_unverified:1'],
    ['a legacy interpretation', safeOps, ready({ readiness: undefined }), false, 'not_ready:unassessed'],
    ['an open question', safeOps, ready({ readiness: { executable: false, reasons: ['open_questions'] } }), false, 'not_ready:open_questions'],
    ['a stale script', safeOps, ready(), true, 'script_stale']
  ])('%s is refused before any dialog or actuator', async (_n, ops, wf, stale, reason) => {
    await setup(ops as unknown[], wf as ExtractedWorkflow, stale as boolean)
    const r = await runStart({ approved: true, grant: { id: 'g' }, mode: 'authorized', allowedAddressIds: ['addr_1'] })
    expect(r).toMatchObject({ ok: false, errorCode: 'RUN_CONTRACT_REQUIRED' })
    expect(r.reasons).toContain(reason)
    expect(r.error).toMatch(/Nothing was run/)
    expect(h.dialogs).toHaveLength(0)
    expect(h.actuatorUses).toBe(0)
    expect(h.runnerStarts).toBe(0)
  })

  it('another owner is refused', async () => {
    await setup()
    h.ownerOk = false
    expect(await runStart({})).toMatchObject({ ok: false, errorCode: 'RUN_CONTRACT_REQUIRED' })
    expect(h.dialogs).toHaveLength(0)
  })

  it('without Accessibility trust nothing is prompted or run', async () => {
    await setup()
    h.axTrusted = false
    expect(await runStart({})).toMatchObject({ ok: false, errorCode: 'AUTOMATION_ACCESSIBILITY_DENIED' })
    expect(h.dialogs).toHaveLength(0)
    expect(h.runnerStarts).toBe(0)
  })

  it('an edit while the dialog is open voids the approval', async () => {
    await setup()
    h.dialog = async () => {
      await h.store.markAutomationStale!(SID, true)
      return { response: 1 }
    }
    const r = await runStart({})
    expect(r).toMatchObject({ ok: false, reasons: ['revision_changed'] })
    expect(h.runnerStarts).toBe(0)
  })

  it('a second start while the dialog is open is refused', async () => {
    await setup()
    let release: (v: { response: number }) => void = () => {}
    h.dialog = () => new Promise((r) => (release = r))
    const first = runStart({})
    await new Promise((r) => setTimeout(r, 0))
    expect(await runStart({})).toMatchObject({ errorCode: 'WORKFLOW_ALREADY_RUNNING' })
    release({ response: 0 })
    await first
  })

  /** Holds the approval dialog open until `approve` is called. */
  function heldDialog() {
    let release: (v: { response: number }) => void = () => {}
    h.dialog = () => new Promise((r) => (release = r))
    return { approve: () => release({ response: 1 }) }
  }
  const tick = () => new Promise((r) => setTimeout(r, 0))

  it('review R1: sign-out while the dialog is open voids the approval; no runner starts', async () => {
    await setup()
    const d = heldDialog()
    const run = runStart({})
    await tick()
    h.ownerOk = false
    stopAutomationRun()
    d.approve()
    expect(await run).toMatchObject({ ok: false, errorCode: 'RUN_NOT_APPROVED' })
    expect(h.runnerStarts).toBe(0)
  })

  it('review R1: hide (stop) while the dialog is open voids it too; another session’s stop does not', async () => {
    await setup()
    let d = heldDialog()
    let run = runStart({})
    await tick()
    stopAutomationRun()
    d.approve()
    expect(await run).toMatchObject({ ok: false, errorCode: 'RUN_NOT_APPROVED' })
    expect(h.runnerStarts).toBe(0)

    d = heldDialog()
    run = runStart({})
    await tick()
    stopAutomationRun('tsess_other')
    d.approve()
    expect(await run).toMatchObject({ ok: true })
    expect(h.runnerStarts).toBe(1)
  })

  it('review R2: two starts in the same turn create at most one runner', async () => {
    await setup()
    const results = await Promise.all([runStart({}), runStart({})])
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.filter((r) => r.errorCode === 'WORKFLOW_ALREADY_RUNNING')).toHaveLength(1)
    expect(h.dialogs).toHaveLength(1)
    expect(h.runnerStarts).toBe(1)
  })

  it('stopping by session ends only that run', async () => {
    await setup()
    await runStart({})
    stopAutomationRun('tsess_other')
    expect(h.controls).toEqual([])
    stopAutomationRun(SID)
    expect(h.controls).toEqual(['stop'])
  })
})
