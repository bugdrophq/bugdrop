import { park, takeHeld } from './held';
import { createRecoveryGuard } from './recovery';
import {
  discover,
  deliver,
  sendPrepared,
  type RichConsent,
  type RichOptions,
  type Failure,
  type Prepared,
} from './rich-transport';
import { printable, redactRichLog, type Report } from './report';
import { managedStrings, type ManagedLocale } from './strings';

export type RichInstall = Omit<RichOptions, 'guard'> & { locale: ManagedLocale };
// The console is page-wide. Forward synchronous consent diagnostics only to
// the original console, including when another form is checking its session.
let checkingConsent = false;
function consent(install: RichInstall): RichConsent | null {
  if (checkingConsent) return null;
  checkingConsent = true;
  try {
    return install.session();
  } finally {
    checkingConsent = false;
  }
}

export class RichSession {
  private retry?: Prepared;
  private heldUntil = 0;
  parked?: { signal: AbortSignal; expired: string };
  private readonly controller = new AbortController();
  readonly signal = this.controller.signal;
  private readonly options: RichOptions;
  private readonly principal: AbortSignal | null;
  private expires = 0;
  private revision = 0;
  private renewal?: ReturnType<typeof setTimeout>;
  private timer?: ReturnType<typeof setTimeout>;
  private pending?: Promise<number>;
  private attempted = false;
  private logs: string[] = [];
  private restore: (() => void)[] = [];
  private logVersion = 0;
  private failure: Failure = 'blocked';
  constructor(
    private readonly install: RichInstall,
    private readonly invalidate: (message: string) => void
  ) {
    this.options = {
      ...install,
      guard: createRecoveryGuard(
        install.applicationId,
        new URL('/v1/submissions', install.endpoint).href
      ),
    };
    this.principal = consent(install)?.signal ?? null;
    this.principal?.addEventListener('abort', this.deny, { signal: this.signal });
    window.addEventListener('pagehide', this.deny, { signal: this.signal });
    document.addEventListener('visibilitychange', this.deny, { signal: this.signal });
  }
  get submitting() {
    return this.attempted && !this.signal.aborted;
  }
  snapshot<T>(value: T): T {
    if (!this.hasConsent()) throw new Error(this.message);
    return structuredClone(value);
  }
  get status() {
    return this.failure === 'indeterminateWithoutSubmission' ? 'unresolved' : this.failure;
  }
  get message() {
    return managedStrings[this.install.locale][this.parked ? 'held' : this.failure];
  }
  private deny = () => {
    if (this.signal.aborted) return;
    this.close();
    this.invalidate(this.message);
  };
  close() {
    this.retry = undefined;
    clearTimeout(this.renewal);
    clearTimeout(this.timer);
    this.stopLogs();
    this.controller.abort();
  }
  hasConsent() {
    return (
      !this.signal.aborted &&
      !document.hidden &&
      this.principal &&
      !this.principal.aborted &&
      this.principal === consent(this.install)?.signal
    );
  }
  private matches(binding: Prepared['binding'], phase: 'held' | 'armed' | 'spent') {
    const current = consent(this.install);
    const value = current?.rootAuthorization;
    return (
      !!current &&
      this.principal === current.signal &&
      !this.signal.aborted &&
      !document.hidden &&
      !current.signal.aborted &&
      Date.now() < this.expires &&
      (phase === 'spent'
        ? value === undefined
        : value?.phase === phase &&
          value.submissionId === binding.submissionId &&
          value.payloadDigest === binding.payloadDigest)
    );
  }
  async startDefault() {
    const previous = takeHeld(this.install);
    if (!previous) {
      await this.start();
      return false;
    }
    // Take the only copy before awaiting discovery. Cancel, edits and deactivation
    // cannot make it available to another open.
    this.attempted = true;
    this.revision = previous.revision;
    this.heldUntil = this.expires = previous.expires;
    const { binding } = previous.prepared;
    const phase = this.matches(binding, 'held') ? 'held' : 'armed';
    if (this.principal !== previous.principal || !this.matches(binding, phase))
      throw new Error(this.message);
    await this.start();
    if (!this.matches(binding, phase)) throw new Error(this.message);
    if (phase === 'held') {
      // Opening early cannot arm the host or extend the original lease.
      this.save(previous.prepared);
      throw new Error(this.message);
    }
    this.retry = previous.prepared;
    return true;
  }
  async retryDefault() {
    const prepared = this.retry;
    this.retry = undefined;
    if (!prepared || !this.matches(prepared.binding, 'armed')) throw new Error(this.message);
    const retry = (phase: 'armed' | 'spent') => this.matches(prepared.binding, phase);
    return this.finish(
      sendPrepared(this.options, prepared, this.signal, this.refresh, this.onDispatch, { retry })
    );
  }
  async start() {
    if (!this.hasConsent()) throw new Error(this.message);
    if (this.options.guard.isBlocked()) {
      this.failure = 'indeterminateWithoutSubmission';
      throw new Error(this.message);
    }
    return this.refresh();
  }
  private refresh = () => {
    this.pending ??= this.check().finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  };
  private async check() {
    if (!this.hasConsent() || (this.expires && Date.now() >= this.expires))
      throw new Error(this.message);
    const policy = await discover(this.options, this.signal).catch(() => {
      this.failure = 'unavailable';
      return null;
    });
    if (
      !policy ||
      !this.hasConsent() ||
      (this.revision && this.revision !== policy.revision) ||
      (this.expires && Date.now() >= this.expires) ||
      Date.now() >= policy.expiresAt
    )
      throw new Error(this.message);
    this.revision = policy.revision;
    this.expires = this.heldUntil ? Math.min(this.heldUntil, policy.expiresAt) : policy.expiresAt;
    clearTimeout(this.timer);
    const remaining = this.expires - Date.now();
    this.timer = setTimeout(this.deny, Math.max(0, remaining));
    clearTimeout(this.renewal);
    // Keep an open draft usable while each short lease is still valid.
    if (!this.attempted && remaining > 2000)
      this.renewal = setTimeout(
        () => void this.refresh().catch(this.deny),
        remaining - Math.min(9000, remaining / 2)
      );
    return this.revision;
  }
  async collect() {
    try {
      await this.refresh();
      if (this.hasConsent() && Date.now() < this.expires && !this.attempted) return true;
    } catch {
      /* Close the active surface on denial. */
    }
    this.deny();
    return false;
  }
  private stopLogs() {
    ++this.logVersion;
    for (const restore of this.restore.splice(0)) restore();
    this.logs = [];
  }
  async consoleConsent(enabled: boolean) {
    if (!enabled && !this.restore.length && !this.pending) return;
    this.stopLogs();
    const version = this.logVersion;
    if (!enabled) return;
    // A submit can freeze the log snapshot while the opt-in is waiting. The
    // submission still verifies the policy, but must not install a late hook.
    try {
      await this.refresh();
    } catch {
      // Withdrawing log consent cancels hook installation, not policy denial.
      this.deny();
      return;
    }
    if (version !== this.logVersion || this.attempted) return;
    if (!this.hasConsent() || Date.now() >= this.expires) {
      this.deny();
      return;
    }
    for (const key of ['log', 'info', 'warn', 'error'] as const) {
      const original = console[key];
      const wrapper = (...args: unknown[]) => {
        original.apply(console, args);
        if (version !== this.logVersion || checkingConsent) return;
        if (!this.hasConsent() || Date.now() >= this.expires) {
          this.deny();
          return;
        }
        // Substitutions and terminal formatting can obscure secret boundaries.
        // Never join arguments or serialize objects, stacks or source URLs.
        if (!args.some(arg => typeof arg === 'string')) return;
        const raw = args[0];
        const message =
          args.length !== 1 || typeof raw !== 'string' || printable(raw) !== raw
            ? '[redacted]'
            : redactRichLog(raw)
                .slice(0, 1000)
                .replace(/[\uD800-\uDBFF]$/u, '');
        // The cap can split an expanded redaction marker.
        if (message.trim())
          this.logs.push(redactRichLog(message) === message ? message : '[redacted]');
        while (this.logs.length > 50 || this.logs.join('').length > 12000) this.logs.shift();
      };
      console[key] = wrapper;
      this.restore.push(() => {
        if (console[key] === wrapper) console[key] = original;
      });
    }
  }
  async send(report: Report, sendLogs = false, allowHold = false) {
    if (this.attempted || this.signal.aborted) throw new Error(this.message);
    this.attempted = true;
    clearTimeout(this.renewal);
    const logs = sendLogs ? [...this.logs] : undefined;
    this.stopLogs();
    const strings = managedStrings[this.install.locale];
    // Title-only configurations are valid. Never fill in omitted answers from
    // unmapped fields, even when all optional sections have been omitted.
    const title = printable(report.title, false).trim() || strings.titleLabel;
    const sections = report.sections.length
      ? report.sections.map(({ label, text }) => {
          const value = printable(text);
          return {
            label: printable(label, false).trim() || strings.missingText,
            text: value.trim() ? value : strings.missingText,
          };
        })
      : [{ label: strings.titleLabel, text: title }];
    return this.finish(
      deliver(
        this.options,
        { ...report, title, sections, logs },
        this.signal,
        this.refresh,
        this.onDispatch,
        allowHold ? binding => this.matches(binding, 'held') : undefined
      )
    );
  }
  private onDispatch = () => {
    this.failure = 'indeterminateWithoutSubmission';
    clearTimeout(this.timer);
  };
  private save(prepared: Prepared) {
    if (
      this.principal &&
      this.matches(prepared.binding, 'held') &&
      !this.options.guard.isBlocked()
    ) {
      const signal = park(this.install, this.principal, this.revision, this.expires, prepared);
      this.parked = { signal, expired: managedStrings[this.install.locale].holdExpired };
    }
  }
  private async finish(result: ReturnType<typeof deliver>) {
    const outcome = await result.catch(() => this.failure);
    if (typeof outcome !== 'string' && 'binding' in outcome) {
      this.save(outcome);
      this.deny();
      throw new Error(this.message);
    }
    if (typeof outcome === 'string') {
      this.failure = outcome;
      this.deny();
      throw new Error(this.message);
    }
    this.close();
    return outcome;
  }
}
