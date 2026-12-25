import { createRecoveryGuard } from './recovery';
import { createSubmission } from './transport';
import { isSubmissionToken, type Binding, type TokenProvider } from './protocol';
import type { RichConsent } from './rich-transport';
import type { RichInstall } from './session';
import type { TextSubmission } from './receipt';
import type { ManagedWidgetAPI, ManagedWidgetHost } from './ui';
import { parsePresentation } from './presentation';
import { resolveWidgetLocale, widgetLocaleSetting } from '../locale';
import { managedStrings } from './strings';

const providerName = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const allowedAttributes = new Set([
  'contractVersion',
  'sessionProvider',
  'applicationId',
  'authTokenProvider',
  'sdkVersion',
  'theme',
  'position',
  'button',
  'presentation',
  'locale',
]);

function validApplicationId(value: string | undefined): value is string {
  return (
    typeof value === 'string' && value.length >= 3 && value.length <= 200 && value === value.trim()
  );
}

function endpointFromScript(script: HTMLScriptElement): string | null {
  try {
    const url = new URL(script.src);
    const local =
      url.hostname.endsWith('.localhost') ||
      url.hostname === 'localhost' ||
      url.hostname === '127.0.0.1' ||
      url.hostname === '[::1]';
    if (
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.origin === 'null'
    )
      return null;
    return `${url.origin}/v1/submissions`;
  } catch {
    return null;
  }
}

function resolveProvider(script: HTMLScriptElement): TokenProvider | null {
  const name = script.dataset.authTokenProvider;
  if (!name || !providerName.test(name)) return null;
  const callable: unknown = Reflect.get(window, name);
  if (typeof callable !== 'function') return null;
  const rich = script.dataset.contractVersion === '2';
  return async (binding: Binding): Promise<string> => {
    try {
      if (rich && Reflect.get(window, name) !== callable) throw new Error();
      const token: unknown = await Reflect.apply(callable, window, [binding]);
      if (!isSubmissionToken(token)) throw new Error();
      return token;
    } catch {
      // Provider diagnostics and token values stay outside the widget UI.
      throw new Error('Managed authorization unavailable');
    }
  };
}

// A classic provider alone is not a managed handshake. Any SDK-only
// attribute commits this tag to strict validation, even an empty attribute.
export function requestsManaged(script: HTMLScriptElement): boolean {
  return (
    script.dataset.applicationId !== undefined ||
    script.dataset.contractVersion !== undefined ||
    script.dataset.sessionProvider !== undefined ||
    script.dataset.sdkVersion !== undefined ||
    script.dataset.presentation !== undefined
  );
}

export type ManagedInstall =
  TextSubmission | (Omit<TextSubmission, 'guard' | 'createSubmission'> & { rich: RichInstall });

function resolveSession(name: string | undefined): RichInstall['session'] | null {
  if (!name || !providerName.test(name)) return null;
  const callback: unknown = Reflect.get(window, name);
  if (typeof callback !== 'function') return null;
  return () => {
    try {
      if (Reflect.get(window, name) !== callback) return null;
      const current: RichConsent | null = Reflect.apply(callback, window, []);
      if (current?.reportConsent !== true || !(current.signal instanceof AbortSignal)) return null;
      const { signal, rootAuthorization } = current;
      if (!rootAuthorization) return { signal, reportConsent: true };
      const { phase, submissionId, payloadDigest } = rootAuthorization;
      return {
        signal,
        reportConsent: true,
        rootAuthorization: { phase, submissionId, payloadDigest },
      };
    } catch {
      return null;
    }
  };
}

export function bootstrapManagedWidget(): ManagedInstall | null {
  const script = document.currentScript;
  if (!(script instanceof HTMLScriptElement)) return null;
  const applicationId = script.dataset.applicationId;
  const rich = script.dataset.contractVersion === '2';
  const session = rich ? resolveSession(script.dataset.sessionProvider) : null;
  if (
    (rich
      ? !session ||
        script.dataset.sessionProvider === script.dataset.authTokenProvider ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          applicationId ?? ''
        )
      : script.dataset.contractVersion !== '1' || script.dataset.sessionProvider !== undefined) ||
    !validApplicationId(applicationId) ||
    !Object.keys(script.dataset).every(key => allowedAttributes.has(key))
  )
    return null;
  const theme = script.dataset.theme ?? 'auto';
  const position = script.dataset.position ?? 'bottom-right';
  const button = script.dataset.button ?? 'true';
  if (
    (theme !== 'light' && theme !== 'dark' && theme !== 'auto') ||
    (position !== 'bottom-left' && position !== 'bottom-right') ||
    (button !== 'true' && button !== 'false')
  )
    return null;
  const endpoint = endpointFromScript(script);
  const tokenProvider = resolveProvider(script);
  if (!endpoint || !tokenProvider) return null;

  const parent = document.body ?? document.documentElement;
  if (!parent || document.getElementById('bugdrop-managed-host')) return null;
  const request = script.dataset.presentation;
  try {
    const presentation = request === undefined ? {} : parsePresentation(request, parent);
    if (!presentation) return null;
    // An opted-in widget mounts only if the initiating loader accepts the staged configuration.
    if (
      request !== undefined &&
      script.dispatchEvent(
        new CustomEvent('bugdrop:presentation-ready', { detail: request, cancelable: true })
      )
    )
      return null;
    if (
      (rich &&
        script.dispatchEvent(
          new CustomEvent('bugdrop:rich-ready', { detail: 'rich-v1', cancelable: true })
        )) ||
      'BugDrop' in window ||
      document.getElementById('bugdrop-host') ||
      document.getElementById('bugdrop-managed-host')
    )
      return null;
    const locale = resolveWidgetLocale(widgetLocaleSetting(script), managedStrings);
    if (session)
      return {
        theme,
        position,
        buttonVisible: button !== 'false',
        locale,
        accent: presentation.accent,
        rich: {
          applicationId,
          endpoint: new URL('/v1/rich-reports/' + applicationId, endpoint).href,
          session,
          provider: tokenProvider,
          locale,
        },
      };
    return {
      locale,
      theme,
      position,
      buttonVisible: button !== 'false',
      accent: presentation.accent,
      guard: createRecoveryGuard(applicationId, endpoint),
      createSubmission: feedback => createSubmission(feedback, endpoint, tokenProvider),
    };
  } catch {
    return null;
  }
}

export function publishManaged(host: ManagedWidgetHost, api: ManagedWidgetAPI) {
  host.BugDrop = api;
  host.dispatchEvent(new CustomEvent('bugdrop:ready'));
}
