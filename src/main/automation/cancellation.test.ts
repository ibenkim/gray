import { describe, expect, it } from 'vitest'
import type { AutomationScript } from '../../shared/telemetry/schema'
import { AutomationRunner } from './runner'
import type { Actuator, ActuatorResult, RunEvent } from './types'

/**
 * M14: a fake host whose acknowledgements can be held back. `calls` records every command the
 * runner sent, so "actions after stop" and "second write" are counted directly.
 */
class SlowActuator implements Actuator {
  calls: string[] = []
  cancelled = 0
  /** Commands that never acknowledge (until `release`). */
  hang = new Set<string>()
  /** Per-command error replies. */
  errors: Record<string, string> = {}
  activateOk = true
  private held: Array<() => void> = []

  private reply(kind: string): Promise<ActuatorResult> {
    this.calls.push(kind)
    if (this.hang.has(kind)) return new Promise((resolve) => this.held.push(() => resolve({ ok: true })))
    const error = this.errors[kind]
    return Promise.resolve(error ? { ok: false, error } : { ok: true })
  }
  /** Late acknowledgements for everything held. */
  release(): void {
    for (const r of this.held.splice(0)) r()
  }

  /** A startup that never finishes (until released). */
  startHangs = false
  async start(): Promise<void> {
    if (this.startHangs) await new Promise<void>((resolve) => this.held.push(resolve))
  }
  windowBounds(): Promise<ActuatorResult> {
    this.calls.push('bounds')
    if (this.hang.has('bounds')) {
      return new Promise((resolve) => this.held.push(() => resolve({ ok: true, bounds: { x: 0, y: 0, width: 800, height: 600 } })))
    }
    return Promise.resolve({ ok: true, bounds: { x: 0, y: 0, width: 800, height: 600 } })
  }
  clickAt(): Promise<ActuatorResult> {
    return this.reply('click')
  }
  arrival(): Promise<ActuatorResult> {
    return this.reply('arrival')
  }
  stop(): void {}
  cancel(): void {
    this.cancelled += 1
  }
  activateApp(): Promise<ActuatorResult> {
    if (!this.activateOk) {
      this.calls.push('activate')
      return Promise.resolve({ ok: false, error: 'activate_failed' })
    }
    return this.reply('activate')
  }
  openUrl(): Promise<ActuatorResult> {
    return this.reply('openUrl')
  }
  pressElement(): Promise<ActuatorResult> {
    return this.reply('press')
  }
  keystroke(): Promise<ActuatorResult> {
    return this.reply('keystroke')
  }
  typeText(): Promise<ActuatorResult> {
    return this.reply('type')
  }
  query(): Promise<ActuatorResult> {
    return this.reply('query')
  }
  readField(): Promise<ActuatorResult> {
    this.calls.push('readField')
    return Promise.resolve({ ok: true, value: 'Ada' })
  }
}

type Op = AutomationScript['ops'][number]
function op(o: Partial<Op> & { op: Op['op'] }): Op {
  return {
    stepOrder: 1,
    evidenceEventIds: ['tevt_1'],
    confidence: 0.9,
    timeoutMs: 5000,
    label: null,
    appName: 'Forms',
    appBundleId: null,
    url: null,
    urlVariableKey: null,
    elementRole: null,
    elementLabel: null,
    elementPath: null,
    chord: null,
    variableKey: null,
    literalText: null,
    waitCondition: null,
    waitValue: null,
    prompt: null,
    clickX: null,
    clickY: null,
    ...o
  }
}

const fill = op({ op: 'type_text', literalText: 'Ada', elementLabel: 'Name', label: 'Fill name' })
const next = op({ op: 'keystroke', chord: 'Tab', stepOrder: 2, label: 'Next field' })

function runner(a: SlowActuator, ops: Op[], onEvent: (e: RunEvent, r: AutomationRunner) => void = () => {}) {
  const events: RunEvent[] = []
  const r: AutomationRunner = new AutomationRunner({
    runId: 'run_m14',
    sessionId: 'tsess_1',
    script: { ops, warnings: [] },
    actuator: a,
    onEvent: (e) => {
      events.push(e)
      onEvent(e, r)
    }
  })
  return { r, events }
}
const failed = (events: RunEvent[]) => events.filter((e): e is Extract<RunEvent, { type: 'stepFailed' }> => e.type === 'stepFailed')
const outcome = (events: RunEvent[]) => (events.find((e) => e.type === 'finished') as Extract<RunEvent, { type: 'finished' }> | undefined)?.outcome
const tick = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('M14 cancellation', () => {
  it('stop during a write that has not acknowledged ends the run now, with no later action', async () => {
    const a = new SlowActuator()
    a.hang.add('type')
    const { r, events } = runner(a, [fill, next])
    const done = r.start()
    await tick(150)
    expect(a.calls).toEqual(['activate', 'type'])
    const t0 = Date.now()
    r.control({ kind: 'stop' })
    await done
    expect(Date.now() - t0).toBeLessThan(100)
    expect(outcome(events)).toBe('stopped')
    expect(a.cancelled).toBe(1)
    // The late acknowledgement changes nothing: no readback, no next step, no "done".
    a.release()
    await tick(50)
    expect(a.calls).toEqual(['activate', 'type'])
    expect(events.some((e) => e.type === 'stepDone')).toBe(false)
  })

  it('stop while the recorded app settles sends no press', async () => {
    const a = new SlowActuator()
    const { r, events } = runner(a, [op({ op: 'activate_element', elementLabel: 'Share' })])
    const done = r.start()
    await tick(20)
    r.control({ kind: 'stop' })
    await done
    expect(a.calls).toEqual(['activate'])
    expect(outcome(events)).toBe('stopped')
  })

  it('stop interrupts a wait poll at once', async () => {
    const a = new SlowActuator()
    a.errors.query = 'not_yet'
    const { r, events } = runner(a, [op({ op: 'wait_for', waitCondition: 'element_exists', elementLabel: 'x', timeoutMs: 10_000 })])
    const done = r.start()
    await tick(50)
    const t0 = Date.now()
    r.control({ kind: 'stop' })
    await done
    expect(Date.now() - t0).toBeLessThan(100)
    expect(outcome(events)).toBe('stopped')
  })
})

describe('M14 mutation retry safety', () => {
  it('a write whose acknowledgement times out is never replayed and is not done', async () => {
    const a = new SlowActuator()
    a.hang.add('type')
    const { r, events } = runner(a, [{ ...fill, timeoutMs: 100 }, next], (e, run) => {
      if (e.type === 'stepFailed') setTimeout(() => run.control({ kind: 'stop' }), 50)
    })
    await r.start()
    a.release()
    await tick(20)
    expect(a.calls.filter((c) => c === 'type')).toHaveLength(1)
    expect(a.calls).not.toContain('keystroke')
    expect(failed(events)).toHaveLength(1)
    expect(failed(events)[0]).toMatchObject({ code: 'timeout', attempts: 1, exhausted: false })
    expect(failed(events)[0].message).toMatch(/couldn’t confirm whether this step happened/)
    expect(failed(events)[0].message).not.toContain('Ada')
    expect(outcome(events)).toBe('stopped')
  })

  it('an unknown host error on a click halts without retry; a proven no-effect error retries', async () => {
    const a = new SlowActuator()
    a.errors.press = 'press_failed'
    const { r, events } = runner(a, [op({ op: 'activate_element', elementLabel: 'Share' })], (e, run) => {
      if (e.type === 'stepFailed') run.control({ kind: 'stop' })
    })
    await r.start()
    expect(a.calls.filter((c) => c === 'press')).toHaveLength(1)
    expect(failed(events)[0]).toMatchObject({ code: 'unexpected_state', attempts: 1 })

    const b = new SlowActuator()
    b.errors.press = 'no_window'
    const second = runner(b, [op({ op: 'activate_element', elementLabel: 'Share' })], (e, run) => {
      if (e.type === 'stepFailed') run.control({ kind: 'stop' })
    })
    await second.r.start()
    expect(b.calls.filter((c) => c === 'press')).toHaveLength(3)
    // The root cause survives exhaustion.
    expect(failed(second.events)[0]).toMatchObject({ code: 'unexpected_state', attempts: 3, exhausted: true })
  })

  it('a read that times out is retried within the bounded budget', async () => {
    const a = new SlowActuator()
    a.hang.add('activate')
    const { r, events } = runner(a, [op({ op: 'open_app', timeoutMs: 60 })], (e, run) => {
      if (e.type === 'stepFailed') run.control({ kind: 'stop' })
    })
    await r.start()
    expect(a.calls.filter((c) => c === 'activate')).toHaveLength(3)
    expect(failed(events)[0]).toMatchObject({ code: 'timeout', attempts: 3, exhausted: true })
  })

  it('a failed activation sends no keys or text', async () => {
    for (const step of [next, fill]) {
      const a = new SlowActuator()
      a.activateOk = false
      const { r } = runner(a, [step], (e, run) => {
        if (e.type === 'stepFailed') run.control({ kind: 'stop' })
      })
      await r.start()
      expect(a.calls.every((c) => c === 'activate')).toBe(true)
    }
  })
})

describe('M14 Create and Take Over', () => {
  it('a Create is never performed by Gray; Take Over is recorded as done by the person', async () => {
    const a = new SlowActuator()
    const { r, events } = runner(a, [op({ op: 'activate_element', elementLabel: 'Create issue', label: 'Create issue' })], (e, run) => {
      if (e.type === 'stepFailed') {
        run.control({ kind: 'takeOver' })
        setTimeout(() => run.control({ kind: 'resume' }), 5)
      }
    })
    await r.start()
    expect(a.calls).not.toContain('press')
    expect(failed(events)[0]).toMatchObject({ code: 'precondition_unmet', manual: true })
    expect(events.find((e) => e.type === 'stepDone')).toMatchObject({ takenOver: true })
    // Gray verified nothing, so the run does not report done.
    expect(outcome(events)).toBe('incomplete')
  })
})

describe('M14 review: no continuation after Stop, no unbounded read', () => {
  const click = op({ op: 'click_at', clickX: 10, clickY: 10, clickWindowX: 5, clickWindowY: 5, windowWidth: 800, windowHeight: 600, windowTitle: 'Doc' } as Partial<Op> & { op: Op['op'] })

  it('R1: a bounds reply that arrives after Stop never becomes a click', async () => {
    const a = new SlowActuator()
    a.hang.add('bounds')
    const { r, events } = runner(a, [click])
    const done = r.start()
    await tick(200)
    expect(a.calls).toEqual(['activate', 'bounds'])
    r.control({ kind: 'stop' })
    await done
    expect(outcome(events)).toBe('stopped')
    a.release()
    await tick(50)
    expect(a.calls).toEqual(['activate', 'bounds'])
  })

  it('R2: Stop during a pending arrival read ends the run at once', async () => {
    const a = new SlowActuator()
    a.hang.add('arrival')
    const url = 'https://x.test/a'
    const events: RunEvent[] = []
    const r = new AutomationRunner({
      runId: 'run_m14_arrival',
      sessionId: 'tsess_1',
      script: { ops: [op({ op: 'open_url', url, timeoutMs: 10_000 })], warnings: [] },
      actuator: a,
      arrivals: [{ url, anchorText: 'Plan', anchorRole: null }],
      onEvent: (e) => events.push(e)
    })
    const done = r.start()
    await tick(50)
    expect(a.calls).toContain('arrival')
    const t0 = Date.now()
    r.control({ kind: 'stop' })
    await done
    expect(Date.now() - t0).toBeLessThan(100)
    expect(outcome(events)).toBe('stopped')
  })

  it('R2: a hung arrival read is bounded by the step deadline', async () => {
    const a = new SlowActuator()
    a.hang.add('arrival')
    const url = 'https://x.test/a'
    const events: RunEvent[] = []
    const r: AutomationRunner = new AutomationRunner({
      runId: 'run_m14_deadline',
      sessionId: 'tsess_1',
      script: { ops: [op({ op: 'open_url', url, timeoutMs: 200 })], warnings: [] },
      actuator: a,
      arrivals: [{ url, anchorText: 'Plan', anchorRole: null }],
      onEvent: (e) => {
        events.push(e)
        if (e.type === 'stepFailed') r.control({ kind: 'stop' })
      }
    })
    const t0 = Date.now()
    await r.start()
    expect(Date.now() - t0).toBeLessThan(1000)
    expect(failed(events)[0]).toMatchObject({ code: 'precondition_unmet' })
  })

  it('Stop during actuator startup ends the run without waiting for it', async () => {
    const a = new SlowActuator()
    a.startHangs = true
    const { r, events } = runner(a, [next])
    const done = r.start()
    await tick(20)
    r.control({ kind: 'stop' })
    await done
    expect(outcome(events)).toBe('stopped')
    expect(a.calls).toEqual([])
  })
})
