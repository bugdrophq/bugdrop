import { describe, expect, it } from 'vitest';
import { parseAppVersion } from '../src/app-version';

describe('application version metadata', () => {
  it('normalizes a bounded printable version', () => {
    expect(parseAppVersion('  1.2.3+desktop.4  ')).toBe('1.2.3+desktop.4');
    expect(parseAppVersion('v'.repeat(128))).toBe('v'.repeat(128));
    expect(parseAppVersion('🚀'.repeat(128))).toBe('🚀'.repeat(128));
  });

  it.each([
    undefined,
    null,
    123,
    '',
    '   ',
    '1.2.3\nforged',
    '1.2.3\u007fforged',
    '1.2.3\u0085forged',
    '1.2.3\u202eforged',
    '1.2.3\u2028forged',
    '\nv1.2.3',
    'v1.2.3\u2029',
    '\uFEFFv1.2.3',
    '\ud800',
    'v'.repeat(129),
    '🚀'.repeat(129),
  ])('rejects invalid version metadata: %j', value => {
    expect(parseAppVersion(value)).toBeUndefined();
  });
});
