import { createHmac } from 'node:crypto';
import { closedSelection } from '../support/worker/private-selection';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const dir = mkdtempSync(join(tmpdir(), 'private-v2-'));
beforeAll(() => {
  execFileSync(process.execPath, ['scripts/build-managed-v2.mjs', dir]);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it('builds a private selection and outcome library with no default authority or peer', async () => {
  const lib: typeof import('../../src/managed/opt-in/outcomes-entry') = await import(
    pathToFileURL(join(dir, 'outcomes.mjs')).href
  );
  expect(Object.keys(lib).sort()).toEqual([
    'CurrentSelection',
    'consumeOutcome',
    'controlMac',
    'executeScopedOutcome',
    'outcomeSqlTransport',
  ]);
  const provision = vi.fn(async () => undefined);
  const selection = new lib.CurrentSelection(closedSelection(provision));
  // Verify the peer-facing request format independently of the bundled receiver.
  const raw = new TextEncoder().encode('{}');
  const key = new Uint8Array(32).fill(7);
  const expected = createHmac('sha256', key)
    .update('bugdrop:authority-outcome:v2\0outcome.execute\0')
    .update(raw)
    .digest('hex');
  expect(
    Buffer.from(await lib.controlMac('outcome.execute', 'request', key, raw)).toString('hex')
  ).toBe(expected);
  const envelope = { raw: new Uint8Array(), keyId: 'absent', mac: '' };
  await expect(
    selection.install({
      publication: envelope,
      publicationReceipt: envelope,
      alias: envelope,
      server: envelope,
    })
  ).rejects.toThrow('current_authority_unavailable');
  expect(selection.authority()).toBeUndefined();
  expect(selection.exports()).toBeUndefined();
  expect(provision).not.toHaveBeenCalled();

  const execute = vi.fn();
  const { signal } = new AbortController();
  await expect(
    lib.executeScopedOutcome(envelope, () => undefined, execute, signal)
  ).rejects.toThrow('outcome_unavailable');
  await expect(lib.outcomeSqlTransport(execute)(envelope.raw, signal)).rejects.toThrow();
  expect(execute).not.toHaveBeenCalled();
  const pending = { read: vi.fn().mockRejectedValue(new Error('offline')), acknowledge: vi.fn() };
  await expect(lib.consumeOutcome('c'.repeat(64), pending)).resolves.toEqual({ state: 'pending' });
  expect(pending.read).toHaveBeenCalledOnce();
  expect(pending.acknowledge).not.toHaveBeenCalled();
});
