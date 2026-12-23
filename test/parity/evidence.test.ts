import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { canonicalize } from '../../scripts/release/canonical-json.mjs';
import { verifyRelease } from '../../scripts/parity/evidence.mjs';
import * as trust from '../../scripts/parity/protected-config.mjs';

const sha = '1'.repeat(40),
  digest = '2'.repeat(64);
const widget = { widgetSha: sha, widgetDigest: digest, widgetVersion: '1.65.2' };
const sdk = {
  ...widget,
  sdkSha: sha,
  archiveDigest: digest,
  sdkVersion: '0.3.0',
  previousPin: digest,
};
const common = {
  version: 1,
  approval: digest,
  run: digest,
  issued: 1700000000,
  expires: 1700000900,
  cleanup: true,
  success: true,
  supported: ['0.2.1', '0.2.2', '0.3.0'],
};
const classic = {
  ...common,
  ...widget,
  scope: 'classic-widget',
  checks: ['widget-ci', 'preview', 'issue-readback', 'retention'],
};
const integration = {
  ...common,
  ...sdk,
  scope: 'sdk-package',
  change: 'integration',
  checks: ['sdk-ci', 'packed-default', 'unchanged-pin'],
};
const adoption = {
  ...integration,
  scope: 'sdk-adoption',
  change: 'selection',
  previousPin: '3'.repeat(64),
  checks: [
    'sdk-ci',
    'packed-default',
    'previous-default',
    'selection',
    'paired',
    'delivery',
    'readback',
    'shutdown',
  ],
  privateCommitment: digest,
  controller: 'web/main/qualification-v1',
  environment: 'isolated-preview',
};
const delivery = {
  ...adoption,
  scope: 'sdk-package',
  change: 'delivery',
  previousPin: digest,
  checks: ['sdk-ci', 'packed-default', 'paired', 'delivery', 'readback', 'shutdown'],
};
const managed = {
  ...adoption,
  scope: 'managed-deployment',
  change: 'delivery',
  serviceDigest: digest,
  policyVersion: '1.0.0',
  checks: ['service-ci', 'compatibility', 'paired', 'delivery', 'readback', 'shutdown'],
};
const keys = generateKeyPairSync('ed25519');
const publicKey = keys.publicKey.export({ type: 'spki', format: 'der' });
const fingerprint = createHash('sha256').update(publicKey).digest('hex');
const config = { publicKey, fingerprint, controller: adoption.controller };
function seal(record: object) {
  const body = Buffer.from(canonicalize(record)).toString('base64url');
  return body + '.' + sign(null, Buffer.from(body), keys.privateKey).toString('base64url');
}
describe('release evidence', () => {
  it('separates protected workflow observations and signed qualifications', () => {
    vi.useFakeTimers();
    vi.setSystemTime(common.issued * 1000);
    try {
      for (const record of [classic, integration]) {
        expect(verifyRelease(canonicalize(record), record)).toEqual(record);
        expect(() => verifyRelease(canonicalize(record), adoption)).toThrow();
      }
      const compact = seal(adoption);
      expect(() => verifyRelease(compact, adoption)).toThrow();
      expect(() => verifyRelease(compact, adoption, config)).toThrow();
      const provider = vi.spyOn(trust, 'protectedQualification');
      provider.mockReturnValue({ ...config, fingerprint: digest });
      expect(() => verifyRelease(compact, adoption)).toThrow();
      provider.mockReturnValue({ ...config, controller: 'web/other' });
      expect(() => verifyRelease(compact, adoption)).toThrow();
      provider.mockReturnValue(config);
      const other = generateKeyPairSync('ed25519');
      const body = compact.split('.')[0]!;
      const forged =
        body + '.' + sign(null, Buffer.from(body), other.privateKey).toString('base64url');
      expect(() => verifyRelease(forged, adoption)).toThrow('Invalid qualification signature');
      for (const record of [adoption, delivery, managed]) {
        expect(verifyRelease(seal(record), record)).toEqual(record);
        for (const invalid of [
          { cleanup: false },
          { success: false },
          { issued: common.issued + 1 },
          { expires: common.issued },
          { checks: [] },
          { environment: 'local' },
          { controller: 'other' },
          { tenant: 'private' },
          { privateCommitment: '' },
          { version: 2 },
        ]) {
          const bad = { ...record, ...invalid };
          expect(() => verifyRelease(seal(bad), bad)).toThrow();
        }
      }
      for (const bad of [
        compact + '.extra',
        'https://example.invalid',
        canonicalize(adoption),
        seal(managed),
        compact.slice(0, -2) + (compact.at(-2) === 'A' ? 'B' : 'A') + compact.at(-1),
        seal({ ...adoption, run: sha }),
        seal({ ...adoption, archiveDigest: '4'.repeat(64) }),
      ])
        expect(() => verifyRelease(bad, adoption)).toThrow();
      const changed = { ...integration, previousPin: '5'.repeat(64) };
      expect(() => verifyRelease(canonicalize(changed), changed)).toThrow();
      vi.setSystemTime(common.expires * 1000);
      expect(() => verifyRelease(compact, adoption)).toThrow();
    } finally {
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });
});
