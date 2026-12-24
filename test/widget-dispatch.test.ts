// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const capture = vi.hoisted(() => vi.fn());
vi.mock('../src/widget/console-logs', () => ({ startConsoleLogCapture: capture }));
const provider = vi.fn();
const network = vi.fn();
const managed = {
  contractVersion: '1',
  applicationId: 'example',
  authTokenProvider: 'fixtureProvider',
};
const classic = {
  repo: 'example/project',
  authTokenProvider: 'fixtureProvider',
  font: 'system-ui',
};

async function load(data: Record<string, string>, acknowledge = false) {
  const script = document.createElement('script');
  script.src = 'https://widget.example.com/proxy/widget.js';
  Object.assign(script.dataset, data);
  if (acknowledge) script.addEventListener('bugdrop:rich-ready', event => event.preventDefault());
  vi.spyOn(document, 'currentScript', 'get').mockReturnValue(script);
  vi.resetModules();
  await import('../src/widget/index');
}

beforeEach(() => {
  vi.stubGlobal('fixtureProvider', provider);
  vi.stubGlobal('fetch', network);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }));
});
afterEach(() => {
  window.BugDrop?.close?.();
  delete window.BugDrop;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it.each([
  { ...classic, applicationId: 'example' },
  { ...classic, contractVersion: '1' },
  { ...classic, sdkVersion: '1.0.0' },
  { ...classic, presentation: '{}' },
  { ...managed, contractVersion: '2' },
  { ...managed, contractVersion: 'rich-v1' },
  { ...managed, format: 'rich-v1' },
  { ...managed, apiUrl: 'https://example.com/api' },
  { ...managed, repo: 'example/project' },
  { ...managed, authTokenProvider: '' },
  { ...managed, applicationId: '' },
  { ...managed, screenshot: 'auto' },
  { ...managed, sendConsoleLogs: 'true' },
  { ...managed, presentation: '{"version":1,"options":{}}' },
  { authTokenProvider: 'fixtureProvider' },
])('rejects incomplete, mixed or unacknowledged installs before side effects %#', async data => {
  const storage = vi.spyOn(Storage.prototype, 'getItem');
  const remove = vi.spyOn(Storage.prototype, 'removeItem');
  await load(data);
  expect(capture).not.toHaveBeenCalled();
  expect(storage).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
  expect(network).not.toHaveBeenCalled();
  expect(provider).not.toHaveBeenCalled();
  expect(window.BugDrop).toBeUndefined();
  expect(document.body.children).toHaveLength(0);
});

it('keeps repo plus provider classic and ignores a second install', async () => {
  await load(classic);
  const first = window.BugDrop;
  expect(first?.registerFlow).toBeTypeOf('function');
  await load(managed);
  await load(classic);
  expect(window.BugDrop).toBe(first);
  expect(document.querySelectorAll('#bugdrop-host')).toHaveLength(1);
  expect(capture).toHaveBeenCalledOnce();
});

it('mounts V1 synchronously with the public modal and no evidence collection', async () => {
  const ready = vi.fn(() => window.BugDrop?.open());
  window.addEventListener('bugdrop:ready', ready, { once: true });
  vi.stubGlobal('navigator', { locks: {} });
  await load(managed);
  expect(ready).toHaveBeenCalledOnce();
  const root = document.querySelector('#bugdrop-managed-host')?.shadowRoot;
  expect(root?.querySelector('.bd-root .bd-modal #feedback-form #title')).toBeTruthy();
  expect(root?.querySelector('input[type=file], .bd-evidence-block')).toBeNull();
  expect(root?.querySelector('style')?.textContent).not.toContain('@import');
  expect(Object.keys(window.BugDrop!).sort()).toEqual([
    'close',
    'hide',
    'isButtonVisible',
    'isOpen',
    'open',
    'setTheme',
    'show',
  ]);
  await load(classic);
  expect(capture).not.toHaveBeenCalled();
  expect(network).not.toHaveBeenCalled();
  expect(provider).not.toHaveBeenCalled();
});

it('retains a V1 draft, ignores detached controls and allows explicit show', async () => {
  vi.stubGlobal('navigator', { locks: {} });
  await load({ ...managed, button: 'false' });
  const api = window.BugDrop!;
  expect(api.isButtonVisible()).toBe(false);
  api.show();
  expect(api.isButtonVisible()).toBe(true);
  api.open();
  const root = document.querySelector('#bugdrop-managed-host')!.shadowRoot!;
  const oldClose = root.querySelector<HTMLButtonElement>('.bd-close')!;
  const form = root.querySelector('form')!;
  root.querySelector<HTMLInputElement>('#title')!.value = 'Draft';
  root.querySelector<HTMLTextAreaElement>('#description')!.value = 'Details';
  api.close();
  form.dispatchEvent(new Event('submit', { cancelable: true }));
  expect(form.hidden).toBe(false);
  api.open();
  oldClose.click();
  expect(api.isOpen()).toBe(true);
  expect(root.querySelector<HTMLInputElement>('#title')!.value).toBe('Draft');
  expect(network).not.toHaveBeenCalled();
  expect(provider).not.toHaveBeenCalled();
});

it('blocks an existing unresolved report before editing and never invokes the provider', async () => {
  vi.stubGlobal('navigator', { locks: {} });
  localStorage.setItem(
    'bugdrop:unresolved:v1:["example","https://widget.example.com/v1/submissions"]',
    'unresolved:previous'
  );
  await load(managed);
  window.BugDrop!.open();
  const root = document.querySelector('#bugdrop-managed-host')!.shadowRoot!;
  expect(root.querySelector('form')!.hidden).toBe(true);
  expect(root.querySelector('[role=status]')!.textContent).toContain('locked');
  expect(network).not.toHaveBeenCalled();
  expect(provider).not.toHaveBeenCalled();
});

it('supports immediate V1 open from ready before the body is parsed', async () => {
  const body = document.body;
  body.remove();
  vi.stubGlobal('navigator', { locks: {} });
  const page = document.documentElement;
  page.style.setProperty('overflow', 'auto', 'important');
  const ready = vi.fn(() => window.BugDrop?.open());
  window.addEventListener('bugdrop:ready', ready, { once: true });
  try {
    await load(managed);
    expect(ready).toHaveReturned();
    expect(window.BugDrop?.isOpen()).toBe(true);
    const root = document.querySelector('#bugdrop-managed-host')!.shadowRoot!;
    expect(root.querySelector('.bd-modal #title')).toBeTruthy();
    page.append(body);
    await Promise.resolve();
    expect(body.inert).toBe(true);
    window.BugDrop?.close?.();
    expect(body.inert).toBeFalsy();
    expect(root.querySelector('.bd-overlay')).toBeNull();
    expect(page.style.overflow).toBe('auto');
    expect(page.style.getPropertyPriority('overflow')).toBe('important');
  } finally {
    if (!body.isConnected) page.append(body);
    window.BugDrop?.close?.();
    document.querySelector('#bugdrop-managed-host')?.remove();
    page.style.removeProperty('overflow');
  }
});

it('keeps a light foreground on the default V1 accent in dark mode', async () => {
  await load({ ...managed, theme: 'dark' });
  const root = document
    .querySelector('#bugdrop-managed-host')!
    .shadowRoot!.querySelector<HTMLElement>('.bd-root')!;
  expect(root.style.getPropertyValue('--bd-primary')).toBe('#1769aa');
  expect(root.style.getPropertyValue('--bd-primary-text')).toBe('#fff');
});

it('restores V1 launcher focus when the opener is removed', async () => {
  const opener = document.createElement('button');
  document.body.append(opener);
  await load(managed);
  opener.focus();
  window.BugDrop!.open();
  opener.remove();
  window.BugDrop!.close();
  const root = document.querySelector('#bugdrop-managed-host')!.shadowRoot!;
  expect(root.activeElement).toBe(root.querySelector('.bd-trigger'));
});

it('keeps a named page element from blocking classic initialization', async () => {
  const named = document.createElement('div');
  named.id = 'BugDrop';
  document.body.append(named);
  Object.defineProperty(window, 'BugDrop', { value: named, configurable: true, writable: true });
  await load(classic);
  expect(window.BugDrop?.registerFlow).toBeTypeOf('function');
  expect(document.getElementById('BugDrop')).toBe(named);
});

it('keeps the V1 launcher and overlay above high-stacking page content', async () => {
  await load(managed);
  window.BugDrop!.open();
  const root = document.querySelector('#bugdrop-managed-host')!.shadowRoot!;
  expect(root.querySelector<HTMLElement>('.bd-trigger')!.style.zIndex).toBe('2147483646');
  expect(root.querySelector<HTMLElement>('.bd-overlay')!.style.zIndex).toBe('2147483647');
});

const rich = {
  ...managed,
  applicationId: '40000000-0000-4000-8000-000000000001',
  contractVersion: '2',
  sessionProvider: 'fixtureSession',
};

it('requires synchronous rich acknowledgment and separate live report consent', async () => {
  const signal = new AbortController().signal;
  const session = vi.fn(() => ({ signal, reportConsent: false }));
  vi.stubGlobal('fixtureSession', session);
  vi.stubGlobal('navigator', { locks: {} });
  await load(rich);
  expect(window.BugDrop).toBeUndefined();
  await load(rich, true);
  expect(window.BugDrop?.registerFlow).toBeTypeOf('function');
  expect(session).not.toHaveBeenCalled();
  window.BugDrop!.open();
  await vi.waitFor(() => expect(session).toHaveBeenCalled());
  expect(network).not.toHaveBeenCalled();
  expect(provider).not.toHaveBeenCalled();
  expect(capture).not.toHaveBeenCalled();
  expect(
    document.querySelector('#bugdrop-managed-host')!.shadowRoot!.querySelector('input')
  ).toBeNull();
});
it('only performs credential-free discovery at the script origin before opening rich fields', async () => {
  const signal = new AbortController().signal;
  vi.stubGlobal('fixtureSession', () => ({ signal, reportConsent: true }));
  vi.stubGlobal('navigator', { locks: {} });
  network.mockResolvedValueOnce(new Response('', { status: 403 }));
  await load(rich, true);
  expect(window.BugDrop?.registerVariant).toBeTypeOf('function');
  expect(network).not.toHaveBeenCalled();
  window.BugDrop!.open();
  await vi.waitFor(() => expect(network).toHaveBeenCalledOnce());
  expect(network).toHaveBeenCalledWith(
    'https://widget.example.com/v1/rich-reports/' + rich.applicationId + '/policy',
    expect.objectContaining({
      method: 'GET',
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      headers: { 'X-BugDrop-Challenge': expect.any(String) },
    })
  );
  expect(provider).not.toHaveBeenCalled();
  expect(capture).not.toHaveBeenCalled();
  expect(
    document.querySelector('#bugdrop-managed-host')!.shadowRoot!.querySelector('input')
  ).toBeNull();
});
