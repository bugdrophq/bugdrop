import type { RecoveryGuard } from './recovery';
import type { ManagedAccent } from './presentation';
import type { Feedback, Outcome } from './protocol';
import type { ManagedLocale, ManagedStrings } from './strings';

type ManagedFeedback = Feedback;
type ManagedOutcome = Outcome;

interface PreparedSubmission {
  submit(): Promise<ManagedOutcome>;
}

export interface TextSubmission {
  theme: 'light' | 'dark' | 'auto';
  position: 'bottom-right' | 'bottom-left';
  buttonVisible: boolean;
  locale: ManagedLocale;
  accent?: ManagedAccent;
  guard: RecoveryGuard;
  createSubmission(feedback: ManagedFeedback): Promise<PreparedSubmission>;
}

const encoder = new TextEncoder();
const editableCodes = new Set(['invalid_request', 'forbidden', 'payload_too_large']);
// Each manual retry obtains a fresh capability; expired or spent tokens can be replaced.
const retryableCodes = new Set([
  'invalid_capability',
  'replay_detected',
  'rate_limited',
  'authority_unavailable',
  'delivery_unavailable',
  'internal_error',
]);

function required<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error('Managed widget failed to initialize');
  return element;
}

function hasForbiddenControls(value: string, allowLines: boolean): boolean {
  for (const symbol of value) {
    const point = symbol.codePointAt(0) ?? 0;
    if (point === 127 || (point >= 0xd800 && point <= 0xdfff)) return true;
    if (point < 32 && (!allowLines || (point !== 9 && point !== 10 && point !== 13))) return true;
  }
  return false;
}

function validateFields(
  title: string,
  description: string,
  strings: ManagedStrings
): string | null {
  if (!title.trim()) return strings.titleRequired;
  if (hasForbiddenControls(title, false) || encoder.encode(title).byteLength > 256)
    return strings.titleLimit;
  if (!description.trim()) return strings.descriptionRequired;
  if (hasForbiddenControls(description, true) || encoder.encode(description).byteLength > 16_384)
    return strings.descriptionLimit;
  return null;
}

function feedbackFrom(form: HTMLFormElement, strings: ManagedStrings): ManagedFeedback | string {
  const title = required<HTMLInputElement>(form, 'input[name="title"]').value;
  const description = required<HTMLTextAreaElement>(form, 'textarea[name="description"]').value;
  const category = required<HTMLSelectElement>(form, 'select[name="category"]').value;
  const error = validateFields(title, description, strings);
  if (error) return error;
  if (category && category !== 'bug' && category !== 'feature' && category !== 'question')
    return strings.invalidCategory;
  return Object.freeze({
    schemaVersion: 1,
    title,
    description,
    ...(category ? { category: category as 'bug' | 'feature' | 'question' } : {}),
  });
}

function statusText(
  strings: ManagedStrings,
  phase: ManagedOutcome['status'] | 'submitting',
  hasSubmission: boolean,
  code?: string
): string {
  if (phase === 'submitting') return strings.submitting;
  if (phase === 'delivered') return strings.delivered;
  if (phase === 'indeterminate')
    return hasSubmission
      ? strings.indeterminateWithSubmission
      : strings.indeterminateWithoutSubmission;
  if (phase === 'authorization_failed') return strings.authorizationFailed;
  if (retryableCodes.has(code ?? '')) return strings.retryableDelivery;
  return code === 'forbidden' ? strings.forbidden : strings.rejected;
}

/** V1 keeps its form and frozen submission across modal closes. */
export function bindTextSubmission(
  body: HTMLElement,
  options: TextSubmission,
  strings: ManagedStrings
) {
  const form = required<HTMLFormElement>(body, '[data-role="feedback"]');
  const titleInput = required<HTMLInputElement>(form, 'input[name="title"]');
  const error = required<HTMLElement>(body, '[data-role="error"]');
  const result = required<HTMLElement>(body, '[data-role="result"]');
  const status = required<HTMLElement>(body, '[data-role="status"]');
  const receipt = required<HTMLElement>(body, '[data-role="receipt"]');
  const checkButton = required<HTMLButtonElement>(body, '[data-action="check-result"]');
  const newReportButton = required<HTMLButtonElement>(body, '[data-action="new-report"]');
  let recoveryBlocked = options.guard.isBlocked();
  let phase: 'draft' | 'submitting' | ManagedOutcome['status'] = recoveryBlocked
    ? 'indeterminate'
    : 'draft';
  let submission: PreparedSubmission | undefined;
  let hadUncertainResult = false;
  let authorizationOnly = true;
  let lastCode: string | undefined;

  function render(): void {
    form.hidden = phase !== 'draft';
    result.hidden = phase === 'draft';
    if (phase !== 'draft')
      status.textContent = recoveryBlocked
        ? strings.recoveryBlocked
        : statusText(strings, phase, !!submission, lastCode);
    const retryable =
      phase === 'authorization_failed' ||
      (phase === 'rejected' && retryableCodes.has(lastCode ?? ''));
    checkButton.hidden = !submission || (phase !== 'indeterminate' && !retryable);
    checkButton.textContent = phase === 'indeterminate' ? strings.checkResult : strings.tryAgain;
    const editable = phase === 'rejected' && editableCodes.has(lastCode ?? '');
    newReportButton.hidden = phase !== 'delivered' && !editable;
    newReportButton.textContent = editable ? strings.editFeedback : strings.sendAnotherReport;
    if (body.isConnected && phase !== 'draft') status.focus();
  }

  async function runSubmission(): Promise<void> {
    if (!submission) return;
    if (!(await options.guard.acquire())) {
      recoveryBlocked = true;
      submission = undefined;
      phase = 'indeterminate';
      render();
      return;
    }
    try {
      const outcome = await submission.submit();
      // A later authorization failure cannot rule out an earlier delivery attempt.
      authorizationOnly &&= outcome.status === 'authorization_failed';
      lastCode = outcome.status === 'rejected' ? outcome.code : undefined;
      if (outcome.status === 'indeterminate') hadUncertainResult = true;
      phase =
        hadUncertainResult && outcome.status !== 'delivered' ? 'indeterminate' : outcome.status;
      if (
        outcome.status === 'delivered' ||
        (outcome.status === 'authorization_failed' && authorizationOnly) ||
        (outcome.status === 'rejected' && editableCodes.has(outcome.code) && !hadUncertainResult)
      )
        await options.guard.release();
      if ('receiptId' in outcome && outcome.receiptId)
        receipt.textContent = `${strings.receipt} ${outcome.receiptId}`;
    } catch {
      authorizationOnly = false;
      hadUncertainResult = true;
      phase = 'indeterminate';
    }
    render();
  }

  async function submitFresh(feedback: ManagedFeedback): Promise<void> {
    phase = 'submitting';
    render();
    try {
      submission = await options.createSubmission(feedback);
      await runSubmission();
    } catch {
      // Preparation has no network effect, so the draft can still be corrected.
      phase = 'draft';
      submission = undefined;
      error.textContent = strings.preparationFailed;
      error.hidden = false;
      render();
    }
  }

  for (const field of Array.from(form.querySelectorAll('input, textarea, select'))) {
    field.addEventListener('input', () => {
      if (phase === 'draft') {
        error.hidden = true;
        error.textContent = '';
      }
    });
  }
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!body.isConnected || phase !== 'draft') return;
    const feedback = feedbackFrom(form, strings);
    if (typeof feedback === 'string') {
      error.textContent = feedback;
      error.hidden = false;
      return;
    }
    void submitFresh(feedback);
  });
  checkButton.addEventListener('click', () => {
    const retryable =
      phase === 'authorization_failed' ||
      (phase === 'rejected' && retryableCodes.has(lastCode ?? ''));
    if (!body.isConnected || (phase !== 'indeterminate' && !retryable) || !submission) return;
    phase = 'submitting';
    render();
    void runSubmission();
  });
  newReportButton.addEventListener('click', () => {
    const editable = phase === 'rejected' && editableCodes.has(lastCode ?? '');
    if (!body.isConnected || (phase !== 'delivered' && !editable)) return;
    if (options.guard.isBlocked()) {
      recoveryBlocked = true;
      submission = undefined;
      phase = 'indeterminate';
      render();
      return;
    }
    if (!editable) form.reset();
    submission = undefined;
    hadUncertainResult = false;
    authorizationOnly = true;
    lastCode = undefined;
    receipt.textContent = '';
    error.textContent = '';
    error.hidden = true;
    phase = 'draft';
    render();
    titleInput.focus();
  });
  render();
  return () => (phase === 'draft' ? titleInput : status).focus();
}
