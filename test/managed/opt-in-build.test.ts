import { DatabaseSync } from 'node:sqlite';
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

it('keeps private admission and verification closed and missing work pending', async ({
  onTestFinished,
}) => {
  const admission: typeof import('../../src/managed/opt-in/admission-entry') = await import(
    pathToFileURL(join(dir, 'admission.mjs')).href
  );
  const outcomes: typeof import('../../src/managed/opt-in/outcomes-entry') = await import(
    pathToFileURL(join(dir, 'outcomes.mjs')).href
  );
  expect(Object.keys(admission).sort()).toEqual([
    'Admission',
    'AdmissionStore',
    'PendingWork',
    'catalogDigest',
    'scheduleAlarm',
    'verifySubmission',
  ]);
  // Frozen SDK catalog from the V2 admission protocol fixture.
  expect(
    await admission.catalogDigest({
      schemaVersion: 1,
      normalizationVersion: 1,
      server: ['0.1.0'],
      browser: ['0.1.0', '0.2.0'],
      widget: [],
    })
  ).toBe('d3ac8a92c537d29b53f4d4fe6a8a73a5358997cda02ab25b76f61fa4304e6995');
  const db = new DatabaseSync(':memory:');
  onTestFinished(() => db.close());
  const sql = {
    exec: vi.fn((statement: string, ...values: (string | number)[]) => {
      const rows = db.prepare(statement).all(...values);
      return { toArray: () => rows, one: () => rows[0] };
    }),
  };
  const storage = {
    sql,
    transactionSync: (run: () => void) => run(),
    sync: vi.fn(),
    deleteAlarm: vi.fn(),
    setAlarm: vi.fn(),
  };
  const store = new admission.AdmissionStore(storage as unknown as DurableObjectStorage);
  // StagingAuthorization owns the revocation table. AdmissionStore only owns its ledger.
  db.exec('CREATE TABLE IF NOT EXISTS revocation (id INTEGER PRIMARY KEY CHECK(id=1))');
  sql.exec.mockClear();
  const issuer = new admission.Admission(store);
  const raw = new Uint8Array();
  await expect(
    issuer.issue({ raw, authorization: '', mac: '', serverVersion: '0.1.0' })
  ).resolves.toEqual({ ok: false, error: 'temporarily_unavailable' });
  const authority = vi.fn(() => undefined);
  const verify = () =>
    admission.verifySubmission(
      { schemaVersion: 1, token: '', expiresAt: '' },
      { submissionId: '', payloadDigest: '', origin: '' },
      raw,
      store,
      authority
    );
  await expect(verify()).rejects.toMatchObject({ category: 'temporarily_unavailable' });
  expect(authority).toHaveBeenCalledOnce();
  const transport = vi.fn();
  const pending = new admission.PendingWork(store);
  await expect(outcomes.consumeOutcome('c'.repeat(64), pending, transport)).resolves.toEqual({
    state: 'pending',
  });
  expect(storage.sync).toHaveBeenCalledOnce();
  expect(transport).not.toHaveBeenCalled();
  db.exec('INSERT INTO revocation VALUES (1)');
  await expect(verify()).rejects.toMatchObject({ category: 'scope_rejected' });
  expect(authority).toHaveBeenCalledOnce();
  await admission.scheduleAlarm(store.storage);
  expect(storage.deleteAlarm).toHaveBeenCalledOnce();
  expect(storage.setAlarm).not.toHaveBeenCalled();
  expect(sql.exec.mock.calls.length).toBeGreaterThan(0);
  for (const [statement] of sql.exec.mock.calls) expect(statement).toMatch(/^SELECT /);
});
