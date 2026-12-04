import { EventEmitter } from 'events'
import { PassThrough } from 'stream'
import { describe, expect, it, vi } from 'vitest'

/**
 * M9 — the real JxaActuator over its line protocol with a fake child: replies are written to a
 * fake stdout exactly as the JXA host prints them. No osascript, no Accessibility, no input.
 */
const h = vi.hoisted(() => ({ reply: (_cmd: Record<string, unknown>) => ({}) as Record<string, unknown> | null }))

vi.mock('electron', () => ({
  clipboard: { writeText: () => {} },
  systemPreferences: { isTrustedAccessibilityClient: () => true }
}))
vi.mock('child_process', () => ({
  spawn: () => {
    const stdout = new PassThrough()
    const stdin = new PassThrough()
    stdin.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString().split('\n').filter(Boolean)) {
        const cmd = JSON.parse(line)
        const r = h.reply(cmd)
        // A null reply models a host that has not acknowledged (yet).
        if (r) stdout.write(JSON.stringify({ id: cmd.id, ...r }) + '\n')
      }
    })
    return Object.assign(new EventEmitter(), { stdout, stdin, stderr: new PassThrough(), kill: () => {} })
  }
}))

const { JxaActuator } = await import('./JxaActuator')
const { JXA_ACTUATOR_SCRIPT } = await import('./jxaActuatorScript')

async function actuator(reply: (cmd: Record<string, unknown>) => Record<string, unknown> | null) {
  h.reply = (cmd) => (cmd.type === 'ping' ? { ok: true } : reply(cmd))
  const a = new JxaActuator()
  await a.start()
  return a
}

describe.runIf(process.platform === 'darwin')('JxaActuator protocol (M9)', () => {
  it('carries the live window frame from the host response, including negative origins', async () => {
    const a = await actuator(() => ({ ok: true, bounds: { x: -1440, y: -200, width: 800, height: 600 } }))
    expect(await a.windowBounds('Figma', null)).toEqual({
      ok: true,
      bounds: { x: -1440, y: -200, width: 800, height: 600 },
      error: undefined,
      matched: undefined,
      matchedLabel: undefined,
      matchedRole: undefined
    })
    a.stop()
  })

  it('drops a malformed or empty frame rather than passing it to the click resolver', async () => {
    for (const bounds of [{ x: 0, y: 0, width: 0, height: 600 }, { x: 'a', y: 0, width: 5, height: 5 }, null]) {
      const a = await actuator(() => ({ ok: true, bounds }))
      expect((await a.windowBounds('Figma', null)).bounds).toBeUndefined()
      a.stop()
    }
  })
})

/**
 * The actual host command handler (script text up to its stdin loop) over a synthetic System
 * Events: processes, windows and buttons are plain objects; AXPress is recorded, never sent.
 */
type Proc = { name: string; bundle: string; front?: boolean; focusThrows?: boolean; windows: string[]; menu?: boolean }
function host(procs: Proc[]) {
  const pressed: string[] = []
  const button = (owner: string) => ({
    attributes: { byName: (n: string) => (n === 'AXRole' ? { value: () => 'AXButton' } : n === 'AXTitle' ? { value: () => 'Share' } : null) },
    actions: { byName: () => ({ perform: () => pressed.push(owner) }) }
  })
  const win = (owner: string, title: string) => ({
    name: () => title,
    attributes: {
      byName: (n: string) =>
        n === 'AXPosition'
          ? { value: () => ({ x: 10, y: 20 }) }
          : n === 'AXSize'
            ? { value: () => ({ width: 300, height: 200 }) }
            : n === 'AXChildren'
              ? { value: () => [button(`${owner}:${title}`)] }
              : null
    }
  })
  const sysProcs = procs.map((p) => ({
    name: () => p.name,
    bundleIdentifier: () => p.bundle,
    frontmost: p.front ?? false,
    windows: () => p.windows.map((t) => win(p.name, t)),
    // A menu bar whose item matches the label too: pressed only if the menu bar is searched.
    menuBars: () => (p.menu ? [{ attributes: { byName: (n: string) => (n === 'AXChildren' ? { value: () => [button(`${p.name} menu`)] } : null) } }] : [])
  }))
  sysProcs.forEach((sp, i) => {
    Object.defineProperty(sp, 'frontmost', {
      get: () => procs[i].front ?? false,
      set: () => {
        if (procs[i].focusThrows) throw new Error('focus refused')
      }
    })
  })
  const se = { applicationProcesses: Object.assign(() => sysProcs, { whose: () => sysProcs.filter((_, i) => procs[i].front) }) }
  const $: any = new Proxy({}, { get: () => () => ({}) })
  const prefix = JXA_ACTUATOR_SCRIPT.slice(0, JXA_ACTUATOR_SCRIPT.indexOf('var stdin'))
  const handle = new Function('$', 'ObjC', 'Application', prefix + '; return handle;')($, { import: () => {} }, (n: string) => {
    if (n === 'System Events') return se
    throw new Error('no scripting bridge')
  })
  return { handle: handle as (cmd: Record<string, unknown>) => Record<string, unknown>, pressed }
}

describe('JXA actuator host handler (M9 R3/R4)', () => {
  const OTHER = { name: 'Notes', bundle: 'com.apple.Notes', front: true, windows: ['Other'] }

  it('pressElement never substitutes the front app for a missing named app', () => {
    const h = host([OTHER])
    const r = h.handle({ id: '1', type: 'pressElement', appName: 'Figma', appBundleId: 'com.figma.Desktop', elementRole: 'AXButton', elementLabel: 'Share' })
    expect(r).toMatchObject({ ok: false, error: 'app_not_found' })
    expect(h.pressed).toEqual([])
  })

  it('control: the named, focusable app is pressed', () => {
    const h = host([OTHER, { name: 'Figma', bundle: 'com.figma.Desktop', windows: ['Fixture document'] }])
    const r = h.handle({ id: '0', type: 'pressElement', appName: 'Figma', appBundleId: 'com.figma.Desktop', elementRole: 'AXButton', elementLabel: 'Share' })
    expect(r).toMatchObject({ ok: true })
    expect(h.pressed).toEqual(['Figma:Fixture document'])
  })

  it('pressElement stops when the named app cannot be made frontmost', () => {
    const h = host([OTHER, { name: 'Figma', bundle: 'com.figma.Desktop', focusThrows: true, windows: ['Fixture document'] }])
    const r = h.handle({ id: '2', type: 'pressElement', appName: 'Figma', appBundleId: 'com.figma.Desktop', elementRole: 'AXButton', elementLabel: 'Share' })
    expect(r).toMatchObject({ ok: false, error: 'activate_failed' })
    expect(h.pressed).toEqual([])
  })

  const press = (h: ReturnType<typeof host>, windowTitle: string | null) =>
    h.handle({ id: 'p', type: 'pressElement', appName: 'Figma', appBundleId: 'com.figma.Desktop', elementRole: 'AXButton', elementLabel: 'Share', windowTitle })

  it('R4: a press for a recorded window that is absent presses nothing', () => {
    const h = host([{ name: 'Figma', bundle: 'com.figma.Desktop', windows: ['Other document'], menu: true }])
    expect(press(h, 'Recorded document')).toMatchObject({ ok: false, error: 'no_window' })
    expect(h.pressed).toEqual([])
  })

  it('R4: two windows with the recorded title are ambiguous: no bounds, no press', () => {
    const h = host([{ name: 'Figma', bundle: 'com.figma.Desktop', windows: ['Recorded document', 'Recorded document'] }])
    expect(h.handle({ id: 'w', type: 'windowBounds', appName: 'Figma', appBundleId: 'com.figma.Desktop', windowTitle: 'Recorded document' })).toMatchObject({
      ok: false,
      error: 'no_window'
    })
    expect(press(h, 'Recorded document')).toMatchObject({ ok: false, error: 'no_window' })
    expect(h.pressed).toEqual([])
  })

  it('R4: with the recorded window found, the press stays in it (menu bar not searched)', () => {
    const h = host([{ name: 'Figma', bundle: 'com.figma.Desktop', windows: ['Other document', 'Recorded document'], menu: true }])
    expect(press(h, 'Recorded document')).toMatchObject({ ok: true })
    expect(h.pressed).toEqual(['Figma:Recorded document'])
    // Without a recorded window the legacy order (menu bar first) is unchanged.
    const legacy = host([{ name: 'Figma', bundle: 'com.figma.Desktop', windows: ['Other document'], menu: true }])
    press(legacy, null)
    expect(legacy.pressed).toEqual(['Figma menu'])
  })

  it('windowBounds for a named window that is absent is no_window, not another window', () => {
    const h = host([{ name: 'Figma', bundle: 'com.figma.Desktop', windows: ['Fixture document'] }])
    expect(h.handle({ id: '3', type: 'windowBounds', appName: 'Figma', appBundleId: 'com.figma.Desktop', windowTitle: 'Deleted document' })).toMatchObject({
      ok: false,
      error: 'no_window'
    })
    // Exact title only: a prefix, a superstring or an untitled window is not the recorded one.
    const near = host([{ name: 'Figma', bundle: 'com.figma.Desktop', windows: ['', 'Fixture document 2'] }])
    expect(near.handle({ id: '5', type: 'windowBounds', appName: 'Figma', appBundleId: 'com.figma.Desktop', windowTitle: 'Fixture document' })).toMatchObject({
      ok: false,
      error: 'no_window'
    })
    // Control: the named window that exists still resolves.
    expect(h.handle({ id: '4', type: 'windowBounds', appName: 'Figma', appBundleId: 'com.figma.Desktop', windowTitle: 'Fixture document' })).toMatchObject({
      ok: true,
      bounds: { x: 10, y: 20, width: 300, height: 200 }
    })
  })
})

/** M13: the actual host handler over a synthetic AX tree (fields, headings) and browser tabs. */
type AxEl = { role: string; title?: string; value?: string; subrole?: string; visible?: boolean; enabled?: boolean; children?: AxEl[] }
/** AXValue reads of secure fields across the host handler (must stay 0). */
const secure = { reads: 0 }
function axHost(opts: { app: string; front?: boolean; window: string; tree: AxEl[]; tabUrl?: string; windowState?: Partial<AxEl> }) {
  const node = (el: AxEl): unknown => ({
    attributes: {
      byName: (n: string) => {
        if (n === 'AXValue' && el.subrole === 'AXSecureTextField') secure.reads++
        const v =
          n === 'AXRole' ? el.role : n === 'AXTitle' ? el.title : n === 'AXValue' ? el.value : n === 'AXSubrole' ? el.subrole
            : n === 'AXVisible' ? el.visible : n === 'AXEnabled' ? el.enabled : undefined
        if (n === 'AXChildren') return { value: () => (el.children ?? []).map(node) }
        return v === undefined ? null : { value: () => v }
      }
    }
  })
  const win = { name: () => opts.window, ...(node({ role: 'AXWindow', children: opts.tree, ...opts.windowState }) as object) }
  const proc = { name: () => opts.app, bundleIdentifier: () => '', frontmost: opts.front ?? true, windows: () => [win] }
  const se = { applicationProcesses: Object.assign(() => [proc], { whose: () => (opts.front === false ? [] : [proc]) }) }
  const $: any = new Proxy({}, { get: () => () => ({}) })
  const prefix = JXA_ACTUATOR_SCRIPT.slice(0, JXA_ACTUATOR_SCRIPT.indexOf('var stdin'))
  const tab = { url: () => opts.tabUrl }
  return new Function('$', 'ObjC', 'Application', prefix + '; return handle;')($, { import: () => {} }, (n: string) => {
    if (n === 'System Events') return se
    if (n === opts.app && opts.tabUrl) return { windows: [{ activeTab: tab, currentTab: tab }] }
    throw new Error('no scripting bridge')
  }) as (cmd: Record<string, unknown>) => Record<string, unknown>
}

describe('JXA actuator readback and arrival (M13)', () => {
  const read = (h: ReturnType<typeof axHost>, label: string) =>
    h({ id: 'r', type: 'readField', appName: 'Forms', appBundleId: null, elementRole: 'AXTextField', elementLabel: label })

  it('reads the exact field’s value, not a near label', () => {
    const h = axHost({
      app: 'Forms',
      window: 'Form',
      tree: [
        { role: 'AXTextField', title: 'Name 2', value: 'other' },
        { role: 'AXGroup', children: [{ role: 'AXTextField', title: 'Name', value: 'Ada  Lovelace' }] }
      ]
    })
    expect(read(h, 'Name')).toMatchObject({ ok: true, value: 'Ada  Lovelace' })
    expect(read(h, 'Nam')).toMatchObject({ ok: false, error: 'element_not_found' })
  })

  it('never reads a secure field and refuses an ambiguous one', () => {
    const secure = axHost({ app: 'Forms', window: 'Form', tree: [{ role: 'AXTextField', subrole: 'AXSecureTextField', title: 'Password', value: 'hunter2' }] })
    const r = read(secure, 'Password')
    expect(r).toMatchObject({ ok: false, error: 'secure_field' })
    expect(JSON.stringify(r)).not.toContain('hunter2')
    const twice = axHost({ app: 'Forms', window: 'Form', tree: [{ role: 'AXTextField', title: 'Email', value: 'a' }, { role: 'AXTextField', title: 'Email', value: 'b' }] })
    expect(read(twice, 'Email')).toMatchObject({ ok: false, error: 'target_ambiguous' })
  })

  const arrive = (h: ReturnType<typeof axHost>, anchorText: string) =>
    h({ id: 'a', type: 'arrival', appName: 'Google Chrome', anchorText, anchorRole: null })

  it('reports the front tab URL and whether the recorded anchor is shown', () => {
    const h = axHost({
      app: 'Google Chrome',
      window: 'Docs',
      tabUrl: 'https://docs.google.com/document/d/abc/edit',
      tree: [{ role: 'AXGroup', children: [{ role: 'AXHeading', children: [{ role: 'AXStaticText', value: 'Quarterly plan' }] }] }]
    })
    expect(arrive(h, 'Quarterly plan')).toMatchObject({ ok: true, url: 'https://docs.google.com/document/d/abc/edit', anchorFound: true })
    expect(arrive(h, 'Weekly report')).toMatchObject({ ok: true, anchorFound: false })
    // A one-letter anchor is not distinct evidence.
    expect(arrive(h, 'Q')).toMatchObject({ ok: true, anchorFound: false })
  })

  it('arrival never reads a secure field, whatever anchor role is asked for (review R1)', () => {
    for (const role of [null, 'AXHeading']) {
      secure.reads = 0
      const h = axHost({
        app: 'Google Chrome',
        window: 'Sign in',
        tabUrl: 'https://x.test/a',
        tree: [{ role: 'AXTextField', subrole: 'AXSecureTextField', value: 'Synthetic plan' }]
      })
      const r = h({ id: 'a', type: 'arrival', appName: 'Google Chrome', anchorText: 'Synthetic plan', anchorRole: role })
      expect(r).toMatchObject({ ok: true, anchorFound: false })
      expect(secure.reads).toBe(0)
    }
  })

  it('a hidden or disabled anchor is not arrival; a shown one is (review R2)', () => {
    const shown = (el: Partial<AxEl>) =>
      arrive(axHost({ app: 'Google Chrome', window: 'Browser', tabUrl: 'https://x.test/a', tree: [{ role: 'AXHeading', title: 'Quarterly plan', ...el }] }), 'Quarterly plan')
    expect(shown({ visible: false })).toMatchObject({ anchorFound: false })
    expect(shown({ enabled: false })).toMatchObject({ anchorFound: false })
    // Inside a hidden container counts as hidden too.
    expect(
      arrive(axHost({ app: 'Google Chrome', window: 'Browser', tabUrl: 'https://x.test/a', tree: [{ role: 'AXGroup', visible: false, children: [{ role: 'AXHeading', title: 'Quarterly plan' }] }] }), 'Quarterly plan')
    ).toMatchObject({ anchorFound: false })
    expect(shown({ visible: true, enabled: true })).toMatchObject({ anchorFound: true })
  })

  it('a hidden window whose title matches is not arrival (re-review R2)', () => {
    const titled = (windowState?: Partial<AxEl>) =>
      arrive(axHost({ app: 'Google Chrome', window: 'Quarterly plan', tabUrl: 'https://x.test/a', tree: [], windowState }), 'Quarterly plan')
    expect(titled({ visible: false })).toMatchObject({ anchorFound: false })
    expect(titled()).toMatchObject({ anchorFound: true })
  })

  it('a browser that exposes no tab URL is unreadable, not arrived', () => {
    const h = axHost({ app: 'Google Chrome', window: 'Quarterly plan', tree: [] })
    expect(arrive(h, 'Quarterly plan')).toMatchObject({ ok: false, error: 'url_unreadable' })
  })
})

describe.runIf(process.platform === 'darwin')('JxaActuator readback protocol (M13)', () => {
  it('readField sends the target and carries the value; arrival carries url and anchor', async () => {
    const sent: Record<string, unknown>[] = []
    const a = await actuator((cmd) => {
      sent.push(cmd)
      return cmd.type === 'readField' ? { ok: true, value: 'Ada' } : { ok: true, url: 'https://x.test/a', anchorFound: true }
    })
    expect(await a.readField({ waitCondition: 'element_exists', appName: 'Forms', elementRole: 'AXTextField', elementLabel: 'Name' })).toMatchObject({ ok: true, value: 'Ada' })
    expect(await a.arrival({ appName: null, anchorText: 'Plan', anchorRole: null })).toMatchObject({ ok: true, url: 'https://x.test/a', anchorFound: true })
    expect(sent.map((c) => c.type)).toEqual(['readField', 'arrival'])
    expect(sent[0]).toMatchObject({ appName: 'Forms', elementLabel: 'Name' })
    a.stop()
  })
})

describe.runIf(process.platform === 'darwin')('JxaActuator cancellation (M14)', () => {
  it('cancel settles an unacknowledged command at once as cancelled, never as success', async () => {
    const a = await actuator(() => null)
    const pending = a.keystroke('Cmd+V')
    a.cancel()
    expect(await pending).toEqual({ ok: false, error: 'cancelled' })
    a.stop()
  })
})
