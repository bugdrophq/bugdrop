import { parseOutcome, type TokenProvider } from './protocol';
import { bounded, readResponse } from './transport';
import { capabilities, encodeReport, type Report } from './report';
import type { RecoveryGuard } from './recovery';

import type { Receipt as Delivered, SessionProvider } from './rich-api';
export type Failure = 'blocked' | 'unavailable' | 'indeterminateWithoutSubmission';
export interface RichOptions {
  applicationId: string;
  endpoint: string;
  provider: TokenProvider;
  session: SessionProvider;
  guard: RecoveryGuard;
}

async function request(url: string, init: RequestInit, signal: AbortSignal, timeout: number) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, timeout);
  signal.addEventListener('abort', abort);
  try {
    signal.throwIfAborted();
    const response = await bounded(
      fetch(url, {
        ...init,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: controller.signal,
      }),
      controller.signal
    );
    if (response.redirected) throw new Error();
    const text = await readResponse(response, controller.signal);
    if (!text) throw new Error();
    const value = JSON.parse(text);
    if (
      JSON.stringify(value) !== text ||
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value)
    )
      throw new Error();
    return { status: response.status, value };
  } finally {
    signal.removeEventListener('abort', abort);
    clearTimeout(timer);
    abort();
  }
}

export async function discover(options: RichOptions, signal: AbortSignal) {
  const challenge = crypto.randomUUID();
  const { status, value } = await request(
    options.endpoint + '/policy',
    { method: 'GET', headers: { 'X-BugDrop-Challenge': challenge } },
    signal,
    8000
  );
  const now = Date.now();
  if (
    status !== 200 ||
    Object.keys(value).length !== 7 ||
    value.format !== 'rich-v1' ||
    value.applicationId !== options.applicationId ||
    value.origin !== location.origin ||
    location.origin === 'null' ||
    value.challenge !== challenge ||
    !Number.isSafeInteger(value.policyRevision) ||
    value.policyRevision < 1 ||
    !Number.isSafeInteger(value.expiresAt) ||
    value.expiresAt <= now ||
    value.expiresAt > now + 30000 ||
    !value.capabilities ||
    Object.keys(value.capabilities).length !== Object.keys(capabilities).length ||
    !Object.entries(capabilities).every(
      ([key, expected]) => JSON.stringify(value.capabilities[key]) === JSON.stringify(expected)
    )
  )
    return null;
  return { revision: Number(value.policyRevision), expiresAt: Number(value.expiresAt) };
}

function result(status: number, value: Record<string, unknown>): Delivered | Failure {
  const parsed = parseOutcome(value, status);
  if (parsed.status === 'delivered') return parsed;
  if (value.format === 'rich-v1' && Object.keys(value).length === 2) {
    if (
      (status === 400 && value.outcome === 'invalid') ||
      (status === 403 && value.outcome === 'refused')
    )
      return 'blocked';
    if (
      (status === 429 && value.outcome === 'busy') ||
      (status === 503 &&
        (value.outcome === 'unavailable' || value.outcome === 'delivery_unavailable'))
    )
      return 'unavailable';
  }
  return 'indeterminateWithoutSubmission';
}

export async function deliver(
  options: RichOptions,
  report: Report,
  signal: AbortSignal,
  refresh: () => Promise<number>,
  onDispatch: () => void
) {
  const { applicationId, endpoint, guard, provider } = options;
  const policyRevision = await refresh();
  const { body, binding } = await encodeReport(
    { applicationId, origin: location.origin, submissionId: crypto.randomUUID(), policyRevision },
    report
  );
  if (!(await guard.acquire())) return 'indeterminateWithoutSubmission';
  let outcome: Delivered | Failure = 'unavailable';
  try {
    await refresh();
    let token: string;
    try {
      token = await bounded(
        Promise.resolve(provider(binding)),
        AbortSignal.any([signal, AbortSignal.timeout(30000)])
      );
    } catch {
      return 'unavailable';
    }
    await refresh();
    signal.throwIfAborted();
    outcome = 'indeterminateWithoutSubmission';
    onDispatch();
    const response = await request(
      endpoint,
      {
        method: 'POST',
        body,
        headers: {
          Authorization: 'Bearer ' + token,
          'X-BugDrop-Submission-Id': binding.submissionId,
          'Content-Type': body.type,
        },
      },
      signal,
      60000
    );
    outcome = result(response.status, response.value);
  } catch (error) {
    // Let the session distinguish policy refusal from a discovery outage.
    if (outcome !== 'indeterminateWithoutSubmission') throw error;
    // Once dispatch starts, only an exact receipt or pre-write failure resolves the marker.
  } finally {
    if (outcome !== 'indeterminateWithoutSubmission') await guard.release();
  }
  return outcome;
}
