import { sanitizeUrl } from '../../shared/telemetry/sanitize'
import { AUTH_HOST_RE } from '../telemetry/addresses'

/**
 * M13 arrival rule for a page Gray opened. Scheme, host and path must equal the expected page
 * (trailing slash aside); every expected query pair must be present with its value (a page may
 * add its own); a recorded fragment must match. A login host is `auth`; anything else, an
 * unreadable URL or one carrying a credential is `mismatch`. Raw URLs never leave this function.
 */
export function arrivalVerdict(expected: string, actual: string | null | undefined): 'match' | 'auth' | 'mismatch' {
  const e = sanitizeUrl(expected)
  const a = sanitizeUrl(actual)
  if (a.rejected || !a.urlHost || !a.urlScheme) return 'mismatch'
  const host = a.urlHost.toLowerCase()
  if (e.urlHost?.toLowerCase() !== host && AUTH_HOST_RE.test(host)) return 'auth'
  if (e.rejected || !e.urlHost || e.urlScheme !== a.urlScheme || e.urlHost.toLowerCase() !== host) return 'mismatch'
  const path = (p?: string) => (p ?? '/').replace(/\/+$/, '') || '/'
  if (path(e.urlPath) !== path(a.urlPath)) return 'mismatch'
  const got = new URLSearchParams(a.urlQuery ?? '')
  for (const [k, v] of new URLSearchParams(e.urlQuery ?? '')) {
    if (!got.getAll(k).includes(v)) return 'mismatch'
  }
  if (e.urlFragment && e.urlFragment !== a.urlFragment) return 'mismatch'
  return 'match'
}

/**
 * M13 readback rule for typed text: Unicode NFC, trimmed, runs of whitespace collapsed, then
 * exact equality. A field that reformats, truncates or keeps older text is a mismatch.
 */
export function textMatches(expected: string, actual: string | null | undefined): boolean {
  if (actual == null) return false
  const norm = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ')
  return norm(expected) === norm(actual)
}
