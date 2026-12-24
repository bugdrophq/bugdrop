import type { Opened } from '../delivery';
import { createFlowRegistry } from '../flows/manager';
import { compileFlowSections } from '../flows/issue-draft';
import { normalizeFlowOpenOptions } from '../flows/field-validation';
import { openFlowModal, type FlowModalPorts } from '../flows/modal';
import type { FlowRuntime } from '../flows/runtime';
import { assertKnownVariantAnswerKeys } from '../variants/answer-validation';
import { createVariantRegistry } from '../variants/manager';
import { compileIssueDraft } from '../variants/issue-draft';
import { createRuntimeId } from '../variants/form';
import { closeActiveVariantModal, setActiveVariantModal } from '../variants/modal-coordinator';
import { openModalVariant } from '../variants/presentations/modal';
import { mountInlineVariant } from '../variants/presentations/inline';
import type {
  MountedVariant,
  VariantConfig,
  VariantContext,
  VariantOpenOptions,
} from '../variants/public-types';
import { RichSession, type RichInstall } from './session';
import type { ManagedWidgetAPI } from './ui';
import type { OpenedReport, Receipt, RichOutcome, RichWidgetAPI } from './rich-api';

function submitFlow(session: RichSession, runtime: FlowRuntime) {
  const { config } = runtime.definition;
  const { answers, context, submissionMetadata, capture } = runtime;
  const draft = compileFlowSections(config, answers, { ...context, ...submissionMetadata });
  const files = config.evidence?.attachments;
  const logs = config.evidence?.sendConsoleLogs;
  const attachments = files ? answers[files] : undefined;
  return session.send(
    {
      ...draft,
      screenshot: capture?.screenshot,
      attachments: Array.isArray(attachments) ? attachments : [],
    },
    !!logs && answers[logs] === true
  );
}

function variantSubmission(session: RichSession, config: Readonly<VariantConfig>) {
  return (answers: Record<string, unknown>, options?: { context?: VariantContext }) => {
    const draft = compileIssueDraft(config, answers, options?.context);
    return session.send({
      title: draft.title,
      sections: draft.sections.map(({ heading, value, format }) => ({
        label: heading,
        text:
          format === 'quote'
            ? value
                .split('\n')
                .map(line => '> ' + line)
                .join('\n')
            : format === 'code'
              ? '`' + value + '`'
              : value,
      })),
    });
  };
}

function openReport(
  shared: ManagedWidgetAPI,
  install: RichInstall,
  notify: (message: string) => void,
  id: string,
  prepare: (session: RichSession, instanceId: string) => () => Opened<Receipt>
): OpenedReport {
  const instanceId = createRuntimeId(id);
  if (shared.isOpen())
    return { instanceId, result: Promise.resolve({ status: 'busy' }), close() {} };
  let unregister: (() => void) | undefined;
  let active: Opened<Receipt> | undefined;
  let resolve!: (outcome: RichOutcome) => void;
  const result = new Promise<RichOutcome>(done => {
    resolve = done;
  });
  const session = new RichSession(install, fail);
  function fail(message: string) {
    resolve({ status: session.status });
    close();
    notify(message);
  }
  function close() {
    unregister?.();
    session.close();
    if (active) active.close();
    else resolve({ status: 'closed' });
  }
  const handle = Object.freeze({ instanceId, result, close });
  if (!session.hasConsent()) {
    closeActiveVariantModal();
    fail(session.message);
    return handle;
  }
  // Snapshot host options only with consent, before asynchronous discovery.
  let render: () => Opened<Receipt>;
  try {
    render = prepare(session, instanceId);
  } catch (error) {
    close();
    throw error;
  }
  if (session.signal.aborted) return handle;
  // Only replace the active draft once the new options have passed validation.
  closeActiveVariantModal();
  unregister = setActiveVariantModal({ close });
  void session
    .start()
    .then(() => {
      if (session.signal.aborted) return;
      unregister?.();
      unregister = undefined;
      active = render();
      void active.result.then(resolve);
    })
    .catch(() => {
      if (!session.signal.aborted) fail(session.message);
    });
  return handle;
}

function mount(
  install: RichInstall,
  config: Readonly<VariantConfig>,
  target: HTMLElement,
  options?: VariantOpenOptions
) {
  if (config.presentation.kind !== 'inline' || !(target instanceof HTMLElement))
    throw new TypeError('Expected an inline variant target');
  const instanceId = createRuntimeId(config.id);
  let disposed = false;
  let active: MountedVariant | undefined;
  let session: RichSession;
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  function clear() {
    session.close();
    active?.unmount();
    active = undefined;
    status.remove();
  }
  async function start(prefill?: VariantOpenOptions) {
    const current = new RichSession(install, message => {
      clear();
      status.textContent = message;
      target.append(status);
    });
    session = current;
    try {
      const initial = current.snapshot(prefill);
      await current.start();
      current.signal.throwIfAborted();
      active = mountInlineVariant({
        instanceId,
        config,
        options: initial,
        target,
        submit: variantSubmission(current, config),
      });
    } catch {
      current.close();
      throw new Error(current.message);
    }
  }
  // Prefills belong only to the initial session. Reset may admit another user.
  let ready = start(options);
  return Object.freeze({
    instanceId,
    get ready() {
      return ready;
    },
    reset() {
      if (disposed || session.submitting) return;
      clear();
      ready = start();
    },
    unmount() {
      disposed = true;
      clear();
    },
  });
}

export function createRichAPI(
  shared: ManagedWidgetAPI,
  install: RichInstall,
  captureFor: (session: RichSession) => FlowModalPorts['capture'],
  notify: (message: string) => void
): RichWidgetAPI {
  const flow = createFlowRegistry();
  const variant = createVariantRegistry();
  return {
    ...shared,
    registerFlow(raw) {
      const input = structuredClone(raw);
      if (
        input.evidence?.submitter ||
        input.screens.some(s => s.type === 'screenshot' && s.mode === 'auto')
      )
        throw new TypeError('Identity and automatic screenshot collection are unavailable');
      for (const form of input.forms)
        for (const field of form.fields) {
          const path = form.id + '.' + field.id;
          if (field.type === 'attachments' && path !== input.evidence?.attachments)
            throw new TypeError('Map attachments to evidence');
          if (
            field.type === 'checkbox' &&
            path === input.evidence?.sendConsoleLogs &&
            field.initialValue
          )
            throw new TypeError('Log consent must start unchecked');
        }
      const definition = flow(input);
      const { config } = definition;
      const logs = config.evidence?.sendConsoleLogs;
      const files = config.evidence?.attachments;
      return {
        id: config.id,
        open(options) {
          return openReport(shared, install, notify, config.id, (session, instanceId) => {
            const normalized = normalizeFlowOpenOptions(definition, session.snapshot(options));
            if (
              (logs && normalized.initialAnswers[logs]) ||
              (files && normalized.initialAnswers[files] !== undefined)
            )
              throw new TypeError('Evidence requires explicit user choice');
            return () =>
              openFlowModal(definition, normalized, {
                instanceId,
                session,
                preflight: async () => ({ status: 'installed' }),
                capture: captureFor(session),
                submit: runtime => submitFlow(session, runtime),
              });
          });
        },
      };
    },
    registerVariant(input) {
      const config = variant(input).screens[0].config;
      return {
        id: config.id,
        open(raw) {
          if (config.presentation.kind !== 'modal') throw new TypeError('Expected a modal variant');
          return openReport(shared, install, notify, config.id, (session, instanceId) => {
            const options = session.snapshot(raw);
            assertKnownVariantAnswerKeys(config.fields, options?.initialAnswers ?? {});
            return () =>
              openModalVariant({
                instanceId,
                config,
                options,
                submit: variantSubmission(session, config),
                onClose: () => session.close(),
              });
          });
        },
        mount: (target, options) => mount(install, config, target, options),
        async submit(answers, options) {
          if (options && Object.keys(options).some(key => key !== 'context'))
            throw new TypeError('Unsupported submission option');
          const session = new RichSession(install, () => {});
          try {
            const draft = session.snapshot({ answers, options });
            await session.start();
            return await variantSubmission(session, config)(draft.answers, draft.options);
          } finally {
            session.close();
          }
        },
      };
    },
  };
}
