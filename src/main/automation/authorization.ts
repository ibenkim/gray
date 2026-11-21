import { createHash } from 'node:crypto'
import type {
  AutomationOp,
  ExtractedWorkflow,
  StoredAutomationScript
} from '../../shared/telemetry/schema'
import { sanitizeUrl } from '../../shared/telemetry/sanitize'
import { resolveAddressTemplate } from '../telemetry/addresses'

/**
 * M12 pilot: open an app, open a reviewed page, wait for what it shows. No click, key, text,
 * clipboard or manual step runs under a grant until arrival/readback verification (M13/M14).
 */
export const PILOT_OPS: AutomationOp['op'][] = ['open_app', 'open_url', 'wait_for']

export type RunReview =
  | {
      ok: true
      /** Hash of exactly what was reviewed; any edit, recompile or stale mark changes it. */
      revision: string
      destinations: string[]
      /** What each destination must show to count as arrived (M13). */
      arrivals: Arrival[]
      apps: string[]
      opCount: number
    }
  | { ok: false; reasons: string[] }

export type Arrival = { url: string; anchorText: string; anchorRole: string | null }

/** Canonical identity of a web destination, or null when it is not one we can keep. */
function destinationKey(url: string): string | null {
  const u = sanitizeUrl(url)
  if (u.rejected || !u.urlHost || !u.urlScheme) return null
  return `${u.urlScheme}://${u.urlHost.toLowerCase()}${u.urlPath ?? '/'}?${u.urlQuery ?? ''}#${u.urlFragment ?? ''}`
}

/**
 * Main decides what a run may do from the stored script and interpretation only. Nothing the
 * renderer, capture or model claims (approved flags, modes, scopes) is an input here.
 */
export function reviewRun(
  stored: StoredAutomationScript | null,
  workflow: ExtractedWorkflow | null
): RunReview {
  if (!stored) return { ok: false, reasons: ['script_missing'] }
  const reasons: string[] = []
  if (stored.stale) reasons.push('script_stale')
  if (!workflow) reasons.push('workflow_missing')
  else if (!workflow.readiness?.executable) {
    // Legacy interpretations carry no readiness and are never treated as reviewed.
    const r = workflow.readiness?.reasons ?? []
    reasons.push(...(r.length ? r.map((x) => `not_ready:${x}`) : ['not_ready:unassessed']))
  }

  // A destination is runnable only as an address with a recorded arrival anchor and no unknown
  // account requirement; the exact resolved URL is the identity, not its host.
  const verified = new Map<string, { text: string; role: string | null }>()
  for (const a of workflow?.addresses ?? []) {
    const anchor = a.verify.elementPresent
    if (a.kind !== 'url' || !anchor?.text || a.needsReview) continue
    if (a.identityProvider && !a.identityAccount) continue
    const key = destinationKey(resolveAddressTemplate(a.template, a.params))
    if (key && !verified.has(key)) verified.set(key, { text: anchor.text, role: anchor.role ?? null })
  }

  const destinations: string[] = []
  const arrivals: Arrival[] = []
  const apps: string[] = []
  for (const op of stored.script.ops) {
    if (!PILOT_OPS.includes(op.op)) {
      reasons.push(`op_not_allowed:${op.stepOrder}:${op.op}`)
      continue
    }
    if (op.op === 'open_app' && op.appName && !apps.includes(op.appName)) apps.push(op.appName)
    if (op.op !== 'open_url') continue
    if (!op.url) {
      reasons.push(`url_not_literal:${op.stepOrder}`)
      continue
    }
    const key = destinationKey(op.url)
    const anchor = key ? verified.get(key) : undefined
    if (!anchor) {
      reasons.push(`destination_unverified:${op.stepOrder}`)
      continue
    }
    if (destinations.includes(op.url)) continue
    destinations.push(op.url)
    arrivals.push({ url: op.url, anchorText: anchor.text, anchorRole: anchor.role })
  }

  if (reasons.length) return { ok: false, reasons: reasons.slice(0, 40) }
  const revision = createHash('sha256')
    .update(JSON.stringify({ compiledAt: stored.compiledAt, stale: !!stored.stale, ops: stored.script.ops, workflow }))
    .digest('hex')
  return { ok: true, revision, destinations, arrivals, apps, opCount: stored.script.ops.length }
}

/** One plain sentence for the first reason a run was refused. Nothing ran in any case. */
export function refusalMessage(reasons: string[]): string {
  const r = reasons[0] ?? ''
  const why = r.startsWith('op_not_allowed')
    ? 'it clicks, types or presses keys, and this build only runs workflows that open apps and pages'
    : r.startsWith('destination_unverified') || r.startsWith('url_not_literal')
      ? 'a page it opens has no recorded way to confirm it loaded'
      : r.startsWith('not_ready')
        ? 'its interpretation still has open questions or gaps'
        : r === 'script_stale'
          ? 'it was edited after its steps were prepared'
          : 'its run steps have not been prepared'
  return `This workflow can’t run yet: ${why}. Nothing was run.`
}
