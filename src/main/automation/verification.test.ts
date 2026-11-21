import { describe, expect, it } from 'vitest'
import { arrivalVerdict, textMatches } from './verification'

describe('M13 arrival rule', () => {
  const doc = 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg/edit#gid=0'

  it('matches the approved page, allowing a trailing slash and extra query pairs', () => {
    expect(arrivalVerdict(doc, doc)).toBe('match')
    expect(arrivalVerdict('https://x.test/a/?tab=1', 'https://x.test/a?tab=1&utm_source=z&view=2')).toBe('match')
  })

  it('a different page, scheme, missing query pair or fragment is a mismatch', () => {
    expect(arrivalVerdict(doc, doc.replace('#gid=0', '#gid=7'))).toBe('mismatch')
    expect(arrivalVerdict('https://x.test/a', 'https://x.test/b')).toBe('mismatch')
    expect(arrivalVerdict('https://x.test/a', 'http://x.test/a')).toBe('mismatch')
    expect(arrivalVerdict('https://x.test/a?tab=1', 'https://x.test/a?tab=2')).toBe('mismatch')
    expect(arrivalVerdict('https://x.test/a', 'https://evil.test/a')).toBe('mismatch')
    expect(arrivalVerdict('https://x.test/a', null)).toBe('mismatch')
  })

  it('a sign-in redirect is auth; a URL carrying a credential is never a match', () => {
    expect(arrivalVerdict(doc, 'https://accounts.google.com/v3/signin/identifier?continue=x')).toBe('auth')
    expect(arrivalVerdict('https://x.test/a', 'https://x.test/a#access_token=abc.def.ghi')).toBe('mismatch')
  })
})

describe('M13 text readback rule', () => {
  it('normalizes whitespace and Unicode, then requires equality', () => {
    expect(textMatches('Ada Lovelace', '  Ada   Lovelace ')).toBe(true)
    expect(textMatches('café', 'café')).toBe(true)
  })

  it('a reformatted, truncated, appended or unread value is a mismatch', () => {
    expect(textMatches('5551234', '(555) 1234')).toBe(false)
    expect(textMatches('Ada Lovelace', 'Ada Love')).toBe(false)
    expect(textMatches('Ada', 'old textAda')).toBe(false)
    expect(textMatches('Ada', undefined)).toBe(false)
  })
})
