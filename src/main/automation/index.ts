import { BrowserWindow, dialog, ipcMain } from 'electron'
import { newId } from '../../shared/id'
import { SessionIdSchema } from '../../shared/telemetry/schema'
import { getTelemetryStore, requireSessionOwner } from '../telemetry'
import { runContractRequired } from '../telemetry/errors'
import { PILOT_OPS, refusalMessage, reviewRun } from './authorization'
import { JxaActuator } from './JxaActuator'
import { AutomationRunner } from './runner'
import type { RunEvent, RunnerControl } from './types'

let activeRunner: AutomationRunner | null = null
let activeRunId: string | null = null
let activeSessionId: string | null = null
/**
 * The session of a start in progress (reserved before its first await, until it starts a runner
 * or refuses); a second start is refused meanwhile. Stop/hide/logout bump the generation, which
 * voids a pending start even after its dialog was approved.
 */
let pendingStart: string | null = null
let startGeneration = 0

function emitRunEvent(event: RunEvent): void {
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('run:event', event)
}

async function loadReview(sessionId: string) {
  const store = getTelemetryStore()
  if (!store?.getAutomationScript) return { review: reviewRun(null, null), script: null, workflow: null }
  const script = await store.getAutomationScript(sessionId)
  const workflow = (await store.getWorkflow(sessionId))?.workflow ?? null
  return { review: reviewRun(script, workflow), script, workflow }
}

/**
 * M12: a recorded run starts only after main reviews the stored revision against the pilot
 * (open apps, open anchored pages, wait) and the person approves that exact revision in a main
 * dialog, for this one run. Payload fields (approved, grant, scope, mode) are never inputs.
 */
async function startRun(sessionId: unknown) {
  const parsed = SessionIdSchema.safeParse(sessionId)
  if (!parsed.success) return runContractRequired()
  const sid = parsed.data
  if (activeRunner?.isRunning() || pendingStart) {
    return { ok: false, error: 'A workflow is already running', errorCode: 'WORKFLOW_ALREADY_RUNNING' }
  }
  // Reserved synchronously: a simultaneous second start sees it before any await.
  pendingStart = sid
  const generation = startGeneration
  try {
    return await reviewApproveAndStart(sid, generation)
  } finally {
    pendingStart = null
  }
}

async function reviewApproveAndStart(sid: string, generation: number) {
  const store = getTelemetryStore()
  if (!store?.getAutomationScript) return runContractRequired(sid)
  const meta = await store.getSessionMeta(sid)
  if (!meta || !requireSessionOwner(meta.ownerEmail).ok) return runContractRequired(sid)

  const first = await loadReview(sid)
  if (!first.review.ok) {
    const { reasons } = first.review
    return { ...runContractRequired(sid), error: refusalMessage(reasons), reasons }
  }
  // Checked, never prompted: the run screen is not a place to open System Settings.
  if (!JxaActuator.isAccessibilityTrusted(false)) {
    return {
      ok: false,
      sessionId: sid,
      error: 'Accessibility permission is required to run workflows. Nothing was run.',
      errorCode: 'AUTOMATION_ACCESSIBILITY_DENIED'
    }
  }

  const { revision, destinations, apps } = first.review
  const opens = [...apps.map((a) => `App: ${a}`), ...destinations.map((d) => `Page: ${d}`)]
  const { response } = await dialog.showMessageBox({
    type: 'question',
    message: 'Run this workflow once?',
    detail: `Gray will only open these and wait for what they show. It will not click, type or submit anything.\n\n${opens.join('\n') || 'Nothing to open.'}\n\nThis approval covers one run.`,
    buttons: ['Cancel', 'Run once'],
    defaultId: 0,
    cancelId: 0
  })
  const approved = response === 1
  if (!approved) {
    return { ok: false, sessionId: sid, error: 'Not approved. Nothing was run.', errorCode: 'RUN_NOT_APPROVED' }
  }

  // The approval binds to the revision shown; an edit or stale mark meanwhile voids it.
  const again = await loadReview(sid)
  if (!again.review.ok || again.review.revision !== revision || !again.script) {
    return {
      ...runContractRequired(sid),
      error: 'This workflow changed while it was being approved. Nothing was run.',
      reasons: ['revision_changed']
    }
  }

  // Stop, hide or logout while approving voids it; the owner must still be the signed-in account.
  const now = await store.getSessionMeta(sid)
  if (generation !== startGeneration || !now || !requireSessionOwner(now.ownerEmail).ok) {
    return { ok: false, sessionId: sid, error: 'This run was cancelled before it started. Nothing was run.', errorCode: 'RUN_NOT_APPROVED' }
  }

  // No await from here until the runner is tracked.
  const runId = newId('run')
  const runner = new AutomationRunner({
    runId,
    sessionId: sid,
    script: again.script.script,
    onEvent: emitRunEvent,
    mode: 'supervised',
    allowedOps: PILOT_OPS,
    allowedUrls: again.review.destinations,
    arrivals: again.review.arrivals,
    stepMeta: (again.workflow?.steps ?? []).map((s) => ({
      order: s.order,
      intent: s.intent ?? null,
      authorization: s.authorization ?? null,
      summary: s.summary ?? null
    }))
  })
  activeRunner = runner
  activeRunId = runId
  activeSessionId = sid
  void runner.start().finally(() => {
    if (activeRunner !== runner) return
    activeRunner = null
    activeRunId = null
    activeSessionId = null
  })
  return { ok: true, runId, opCount: again.script.script.ops.length, sessionId: sid, grant: { runId, revision, singleRun: true } }
}

export function registerAutomationIpc(): void {
  ipcMain.handle('automation:runStart', (_e, payload?: { sessionId?: unknown }) => startRun(payload?.sessionId))

  const control =
    (kind: RunnerControl['kind']) =>
    async (_e: unknown, extra?: { value?: string; variableKey?: string | null }) => {
      if (!activeRunner) return { ok: false, error: 'No active run' }
      if (kind === 'answer') {
        activeRunner.control({ kind: 'answer', value: extra?.value ?? '', variableKey: extra?.variableKey })
      } else {
        activeRunner.control({ kind } as RunnerControl)
      }
      return { ok: true, runId: activeRunId }
    }
  ipcMain.handle('automation:runPause', control('pause'))
  ipcMain.handle('automation:runResume', control('resume'))
  ipcMain.handle('automation:runStop', control('stop'))
  ipcMain.handle('automation:runRetryStep', control('retry'))
  ipcMain.handle('automation:runSkipStep', control('skip'))
  ipcMain.handle('automation:runTakeOver', control('takeOver'))
  ipcMain.handle('automation:runAnswer', control('answer'))
  ipcMain.handle('automation:runStatus', () => ({ running: !!activeRunner?.isRunning(), runId: activeRunId }))
}

/** Hide, logout or an edit to the running workflow ends the run (its approval is spent). */
export function stopAutomationRun(sessionId?: string): void {
  if (pendingStart && (!sessionId || sessionId === pendingStart)) startGeneration += 1
  if (!activeRunner) return
  if (sessionId && sessionId !== activeSessionId) return
  activeRunner.control({ kind: 'stop' })
}
