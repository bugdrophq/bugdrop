import { expect, it } from 'vitest';
import { encodeReport } from '../src/widget/managed/report';
import vector from './parity/rich-vector.json';

const manifest = JSON.parse(vector.manifest);
const dataUrl = (i: number, type: string) =>
  'data:' + type + ';base64,' + Buffer.from(vector.filesHex[i], 'hex').toString('base64');
const example = {
  title: manifest.title,
  appVersion: manifest.appVersion,
  ...JSON.parse(vector.content),
  screenshot: dataUrl(0, 'image/png'),
  attachments: [
    {
      name: 'sample.pdf',
      type: 'application/pdf',
      size: 8,
      dataUrl: dataUrl(1, 'application/pdf'),
    },
  ],
};
it('binds the exact rich manifest, content and ordered binary parts', async () => {
  const { binding, body } = await encodeReport(manifest, example);
  expect(binding).toEqual({
    submissionId: manifest.submissionId,
    payloadDigest: vector.payloadDigest,
  });
  const bytes = await body.arrayBuffer();
  const size = new DataView(bytes).getUint32(0);
  expect(new TextDecoder().decode(bytes.slice(4, 4 + size))).toBe(vector.manifest);
  expect(new TextDecoder().decode(bytes.slice(4 + size, -16))).toBe(vector.content);
  expect(Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('base64url')).toBe(
    vector.wireDigest
  );
});
it.each([
  { title: 'x\u202ey' },
  { logs: ['token=synthetic'] },
  {
    logs: [JSON.stringify({ headers: 'Accept: text/plain\r\nAuthorization: Basic syntheticTail' })],
  },
  { logs: ['authorization,Basic syntheticTail'] },
  { logs: ['Authorization: [redacted] synthetic'] },
  { logs: ['https://example.test/?Authorization%3DBasic%20syntheticTail'] },
  { logs: ['["Authorization","Basic syntheticTail"]'] },
  { logs: ['token=[redacted] extra words'] },
  { logs: ['\u001b[33mtoken=synthetic\u001b[0m'] },
  { logs: ['login\ftoken=synthetic'] },
  { logs: ['token=[red'] },
  { attachments: Array(6).fill(example.attachments[0]) },
  { screenshot: 'data:image/png;base64,' },
  { screenshot: 'data:image/jpeg;base64,AA==' },
  { screenshot: 'data:image/png;base64,AA=A' },
  { attachments: [{ ...example.attachments[0], size: 7 }] },
  { sections: [{ label: 'a', text: 'x'.repeat(65537) }] },
])('rejects invalid evidence before authorization %#', async change => {
  await expect(encodeReport(manifest, { ...example, ...change })).rejects.toThrow();
});

import { afterEach, vi } from 'vitest';
import { deliver, discover, sendPrepared } from '../src/widget/managed/rich-transport';
import { capabilities } from '../src/widget/managed/report';
const controller = new AbortController();
function fixture() {
  const guard = {
    acquire: vi.fn(async () => true),
    isBlocked: () => false,
    release: vi.fn(async () => {}),
  };
  vi.stubGlobal('location', { origin: manifest.origin });
  return {
    guard,
    applicationId: manifest.applicationId,
    session: () => null,
    provider: vi.fn(async () => 'synthetic'),
    endpoint: 'https://widget.example.com/v1/rich-reports/' + manifest.applicationId,
  };
}
afterEach(() => vi.unstubAllGlobals());
const receipt = { schemaVersion: 1, status: 'delivered', receiptId: manifest.submissionId };
const response = (status: number, value: unknown) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
it.each([
  [400, 'invalid', 'blocked'],
  [403, 'refused', 'blocked'],
  [429, 'busy', 'unavailable'],
  [503, 'delivery_unavailable', 'unavailable'],
  [503, 'unavailable', 'unavailable'],
  [409, 'replay', 'indeterminateWithoutSubmission'],
  [409, { ...receipt, status: 'indeterminate' }, 'indeterminateWithoutSubmission'],
  [200, { ...receipt, url: 'https://example.com/private' }, 'indeterminateWithoutSubmission'],
  [200, { ...receipt, receiptId: 'bogus' }, 'indeterminateWithoutSubmission'],
  [409, receipt, 'indeterminateWithoutSubmission'],
  [200, 'refused', 'indeterminateWithoutSubmission'],
  [403, { format: 'rich-v1', outcome: 'refused', extra: true }, 'indeterminateWithoutSubmission'],
  [200, receipt, { status: 'delivered', receiptId: receipt.receiptId }],
] as const)('accepts only exact paired outcomes %#', async (status, value, expected) => {
  const options = fixture();
  const network = vi.fn(async () =>
    response(status, typeof value === 'string' ? { format: 'rich-v1', outcome: value } : value)
  );
  vi.stubGlobal('fetch', network);
  const actual = await deliver(
    options,
    example,
    controller.signal,
    async () => 7,
    () => {}
  );
  expect(actual).toEqual(expected);
  expect(network).toHaveBeenCalledOnce();
  expect(options.provider).toHaveBeenCalledOnce();
  expect(options.guard.release).toHaveBeenCalledTimes(
    expected === 'indeterminateWithoutSubmission' ? 0 : 1
  );
});
it.each([
  { policyRevision: 0 },
  { applicationId: 'other' },
  { expiresAt: 1 },
  { expiresAt: Number.MAX_SAFE_INTEGER },
  { format: 'text' },
  { origin: 'https://other.example.com' },
  { unknown: true },
  { challenge: 'stale' },
  { capabilities: { ...capabilities, console: false } },
])('rejects mismatched discovery %#', async change => {
  const options = fixture();
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) =>
    response(200, {
      format: 'rich-v1',
      origin: manifest.origin,
      applicationId: manifest.applicationId,
      policyRevision: 7,
      expiresAt: Date.now() + 20000,
      challenge: new Headers(init.headers).get('X-BugDrop-Challenge'),
      capabilities,
      ...change,
    })
  );
  expect(await discover(options, controller.signal)).toBeNull();
  expect(options.provider).not.toHaveBeenCalled();
});
it('bounds the complete evidence envelope at full file count and size', async () => {
  const part = 'data:image/png;base64,' + Buffer.alloc(5242880).toString('base64');
  const { body, binding } = await encodeReport(manifest, {
    ...example,
    screenshot: part,
    attachments: Array.from({ length: 5 }, () => ({
      type: 'image/png',
      name: 'file.png',
      size: 5242880,
      dataUrl: part,
    })),
  });
  expect(body.size).toBeGreaterThan(6 * 5242880);
  expect(body.size).toBeLessThanOrEqual(32047108);
  // Independently computed from the manifest, content and all six zero-filled parts.
  expect(binding.payloadDigest).toBe('S5CYep1TViAet2LSlVib1EtmwW74gn966z1_kvXp0P4');
  const wire = await crypto.subtle.digest('SHA-256', await body.arrayBuffer());
  expect(Buffer.from(wire).toString('base64url')).toBe(
    'V34D26Jbz2_PdlcRg-BqKEzIOid_p9Hk0ptrh4i7Uf0'
  );
});
it('rejects a screenshot one byte too large even at the allowed encoded length', async () => {
  // The extra byte fits in the final base64 quartet in place of the padding.
  const screenshot = 'data:image/png;base64,' + Buffer.alloc(5242881).toString('base64');
  await expect(encodeReport(manifest, { ...example, screenshot })).rejects.toThrow(
    'Invalid report'
  );
});

it('never keeps a declared hold after authorization timed out or accepts a late token', async () => {
  const options = fixture();
  const encoded = await encodeReport(manifest, example);
  const deadline = new AbortController();
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
  const network = vi.fn();
  vi.stubGlobal('fetch', network);
  const late = Promise.withResolvers<string>();
  const called = Promise.withResolvers<void>();
  options.provider.mockImplementation(async () => {
    called.resolve();
    return late.promise;
  });
  try {
    const pending = sendPrepared(
      options,
      encoded,
      controller.signal,
      async () => 7,
      () => {},
      { held: () => true }
    );
    await called.promise;
    expect(timeout).toHaveBeenCalledWith(30000);
    deadline.abort();
    expect(await pending).toBe('unavailable');
    late.resolve('synthetic');
    await late.promise;
    expect(network).not.toHaveBeenCalled();
    expect(options.guard.release).toHaveBeenCalledOnce();
  } finally {
    timeout.mockRestore();
  }
});

it('sends the same sealed bytes once and keeps the recovery marker after delivery timeout', async () => {
  const options = fixture();
  const encoded = await encodeReport(manifest, example);
  const dispatched = Promise.withResolvers<void>();
  const network = vi.fn(async () => {
    dispatched.resolve();
    return new Promise<Response>(() => {});
  });
  vi.stubGlobal('fetch', network);
  vi.useFakeTimers();
  try {
    const pending = sendPrepared(
      options,
      encoded,
      controller.signal,
      async () => 7,
      () => {},
      { armed: () => true }
    );
    await dispatched.promise;
    await vi.advanceTimersByTimeAsync(60000);
    expect(await pending).toBe('indeterminateWithoutSubmission');
    expect(network).toHaveBeenCalledOnce();
    expect(network).toHaveBeenCalledWith(
      options.endpoint,
      expect.objectContaining({ body: encoded.body })
    );
    expect(options.provider).toHaveBeenCalledExactlyOnceWith(encoded.binding);
    expect(options.guard.release).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
