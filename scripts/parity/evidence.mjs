import assert from 'node:assert/strict';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { canonicalize } from '../release/canonical-json.mjs';
import { protectedQualification } from './protected-config.mjs';

const controller = 'web/main/qualification-v1';
const checks = {
  'classic-widget': ['widget-ci', 'preview', 'issue-readback', 'retention'],
  integration: ['sdk-ci', 'packed-default', 'unchanged-pin'],
  delivery: ['sdk-ci', 'packed-default', 'paired', 'delivery', 'readback', 'shutdown'],
  'sdk-adoption': [
    'sdk-ci',
    'packed-default',
    'previous-default',
    'selection',
    'paired',
    'delivery',
    'readback',
    'shutdown',
  ],
  'managed-deployment': [
    'service-ci',
    'compatibility',
    'paired',
    'delivery',
    'readback',
    'shutdown',
  ],
};
const hash = /^[a-f0-9]{64}$/;
const revision = /^[a-f0-9]{40}$/;
const version = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function validate(record) {
  const { scope, change, issued, expires, supported } = record;
  const fields = [
    'scope',
    'version',
    'approval',
    'run',
    'issued',
    'expires',
    'cleanup',
    'success',
    'checks',
    'supported',
    'widgetSha',
    'widgetDigest',
    'widgetVersion',
  ];
  assert.equal(record.version, 1);
  assert.equal(record.success, true);
  assert.equal(record.cleanup, true);
  assert.match(record.approval, hash);
  assert.match(record.run, hash);
  assert.match(record.widgetSha, revision);
  assert.match(record.widgetDigest, hash);
  assert.match(record.widgetVersion, version);
  assert(
    Array.isArray(supported) && supported.length > 0 && new Set(supported).size === supported.length
  );
  for (const item of supported) assert.match(item, version);
  const now = Math.floor(Date.now() / 1000);
  assert(
    Number.isSafeInteger(issued) &&
      Number.isSafeInteger(expires) &&
      issued <= now &&
      now < expires &&
      expires - issued <= 86400
  );
  assert(['classic-widget', 'sdk-package', 'sdk-adoption', 'managed-deployment'].includes(scope));
  if (scope !== 'classic-widget') {
    fields.push('change', 'sdkSha', 'sdkVersion', 'archiveDigest', 'previousPin');
    assert.match(record.sdkSha, revision);
    assert.match(record.sdkVersion, version);
    assert.match(record.archiveDigest, hash);
    assert.match(record.previousPin, hash);
    if (scope === 'managed-deployment') {
      fields.push('serviceDigest', 'policyVersion');
      assert.equal(change, 'delivery');
      assert.match(record.serviceDigest, hash);
      assert.match(record.policyVersion, version);
    } else if (scope === 'sdk-adoption') {
      assert.equal(change, 'selection');
      assert.notEqual(record.previousPin, record.widgetDigest);
    } else {
      assert(['integration', 'delivery'].includes(change));
      assert.equal(record.previousPin, record.widgetDigest);
    }
  }
  const needsSignature = scope !== 'classic-widget' && change !== 'integration';
  if (needsSignature) {
    fields.push('controller', 'environment', 'privateCommitment');
    assert.equal(record.controller, controller);
    assert.equal(record.environment, 'isolated-preview');
    assert.match(record.privateCommitment, hash);
  }
  assert.deepEqual(Object.keys(record).sort(), fields.sort());
  assert.deepEqual(record.checks, checks[scope === 'sdk-package' ? change : scope]);
  return needsSignature;
}

// expected is reconstructed independently from protected workflow observations,
// candidate bytes and approval state. Never derive it from the dispatch input.
// Only signed scopes can cross a trust boundary. No network or dynamic imports.
export function verifyRelease(input, expected) {
  assert.equal(arguments.length, 2);
  assert(typeof input === 'string' && input.length <= 8192);
  const signed = validate(expected);
  const canonical = canonicalize(expected);
  assert.deepEqual(JSON.parse(canonical), expected);
  if (!signed) {
    assert(input === canonical, 'Workflow evidence mismatch');
  } else {
    const body = Buffer.from(canonical).toString('base64url');
    const parts = input.split('.');
    assert(parts.length === 2 && parts[0] === body, 'Qualification mismatch');
    const signature = Buffer.from(parts[1], 'base64url');
    assert(signature.length === 64 && signature.toString('base64url') === parts[1]);
    const trusted = protectedQualification();
    assert.equal(trusted.controller, controller);
    assert.equal(createHash('sha256').update(trusted.publicKey).digest('hex'), trusted.fingerprint);
    const key = createPublicKey({ key: trusted.publicKey, format: 'der', type: 'spki' });
    assert.equal(key.asymmetricKeyType, 'ed25519');
    assert(verify(null, Buffer.from(body), key, signature), 'Invalid qualification signature');
  }
  return JSON.parse(canonical);
}
