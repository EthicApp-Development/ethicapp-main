// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { formatImportSize } from '../importSizes.js';

const t = (key, { value }) => `${value} ${key.replace('takeout_import_size_', '')}`;

describe('formatImportSize', () => {
  it.each([
    [104_857_600, 'en_US', '100 mib'],
    [104_857_600, 'es_CL', '100 mib'],
    [1.5 * 2 ** 20, 'es_CL', '1,5 mib'],
    [1.5 * 2 ** 20, 'en_US', '1.5 mib'],
    [2 * 2 ** 30, 'en_US', '2 gib'],
    [2048, 'en_US', '2 kib'],
    [1000, 'es_CL', '1.000 bytes'],
    [22, 'en_US', '22 bytes'],
    [1, 'en_US', '1 byte'],
    [0, 'en_US', '0 bytes']
  ])('%s bytes in %s is %s', (bytes, locale, expected) => {
    expect(formatImportSize(bytes, locale, t)).toBe(expected);
  });

  it('is empty for an unknown size', () => {
    expect(formatImportSize(null, 'en_US', t)).toBe('');
    expect(formatImportSize(Number.NaN, 'en_US', t)).toBe('');
    expect(formatImportSize(-1, 'en_US', t)).toBe('');
  });
});
