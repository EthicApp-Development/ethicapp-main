import { describe, expect, it } from 'vitest';

import { statusOf } from '../diagnosticStatus.js';

describe('statusOf', () => {
  it('says skipped without a result or for a skipped check', () => {
    expect(statusOf(null)).toBe('skipped');
    expect(statusOf(undefined)).toBe('skipped');
    expect(statusOf({ skipped: true, ok: true })).toBe('skipped');
  });

  it('says ok or failed from the check result', () => {
    expect(statusOf({ ok: true })).toBe('ok');
    expect(statusOf({ ok: false })).toBe('failed');
    expect(statusOf({})).toBe('failed');
  });
});
