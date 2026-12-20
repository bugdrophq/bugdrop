import { build, type Plugin } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { Log, LogLevel } from 'miniflare';
import { createLocalMiniflare } from '../../scripts/local-miniflare.mjs';
import { createHmac } from 'node:crypto';

export const webhookSecret = 'synthetic-local-webhook-secret-32-bytes';
export const acquisitionSecret = 'synthetic-local-acquisition-secret-32-bytes';
export const origin = 'https://webhook-retry.bugdrop.localhost';
export const sourceRevision = 'ec4aec36cef708a018e9a14a1cea1f1fc56bb75a';
export function payload(action: 'created' | 'deleted', id: number, at: string): string {
  return JSON.stringify({
    action,
    installation: {
      id,
      app_id: 2508027,
      created_at: at,
      account: {
        login: 'retry-org',
        type: 'Organization',
        html_url: 'https://github.com/retry-org',
      },
    },
  });
}
export function acquisitionReceipt(id: number): string {
  return createHmac('sha256', acquisitionSecret)
    .update(`installation-created:v1:2508027:${id}`)
    .digest('hex');
}

// Both runs share the same local clock, transport, storage and failure controls.
function fixtureSource(historical: boolean) {
  return `
import { Hono } from 'hono';
import ${historical ? '{ createGitHubWebhook }' : 'githubWebhook'} from './src/routes/github-webhook';
import { FeedbackCounter } from './src/lib/feedback-counter';
const OriginalDate = Date;
let clock = null, fault = null, block = null, operations = [];
let inactive = false, checks = 0, inactiveAfter = null;
globalThis.Date = class extends OriginalDate {
 constructor(...args) { super(...(args.length ? args : [clock ?? OriginalDate.now()])); }
 static now() { return clock ?? OriginalDate.now(); }
};
async function boundary(operation, stage) {
 operations.push(stage + ':' + operation);
 if (block === stage + ':' + operation) {
  block = null;
  const waited = await fetch('https://webhook-retry.bugdrop.localhost/__test/barrier');
  if (!waited.ok) throw new Error('Local barrier unavailable');
 }
 if (fault === stage + ':' + operation) {
  fault = null;
  throw new Error('Injected local boundary failure: ' + stage + ':' + operation);
 }
}
function wrappedEnv(env) {
 const kv = env.INSTALLATION_ANALYTICS;
 const store = {
  get: kv.get.bind(kv), list: kv.list.bind(kv), getWithMetadata: kv.getWithMetadata.bind(kv),
  async put(key, ...args) {
   await boundary('put:' + key, 'before');
   await kv.put(key, ...args);
   await boundary('put:' + key, 'after');
  },
  async delete(key) {
   await boundary('delete:' + key, 'before');
   await kv.delete(key);
   await boundary('delete:' + key, 'after');
  }
 };
 const namespace = env.FEEDBACK_COUNTER;
 return { ...env, INSTALLATION_ANALYTICS: store, FEEDBACK_COUNTER: {
  idFromName: namespace.idFromName.bind(namespace),
  get(id) {
   const stub = namespace.get(id);
   return { async fetch(resource, init) {
    const request = new Request(resource, init);
    const operation = 'counter:' + new URL(request.url).pathname;
    await boundary(operation, 'before');
    const response = await stub.fetch(request);
    await boundary(operation, 'after');
    return response;
   }};
  }
 }};
}
export class TestCounter extends FeedbackCounter {
 constructor(state, env) { super(state, env); this.testState = state; }
 async fetch(request) {
  const path = new URL(request.url).pathname;
  if (path === '/__test/state') return Response.json([...await this.testState.storage.list()]);
  if (path === '/__test/seed') {
   const entries = await request.json();
   for (const [key, value] of entries) await this.testState.storage.put(key, value);
   return new Response(null, {status:204});
  }
  if (path === '/__test/alarm') { await this.alarm(); return new Response(null, {status:204}); }
  return super.fetch(request);
 }
}
async function confirmInstallationIsInactive() {
 checks++;
 return inactive || (inactiveAfter !== null && checks >= inactiveAfter);
}
${historical ? '' : 'globalThis.checkInactive = confirmInstallationIsInactive;'}
const app = new Hono().route('/api', ${historical ? 'createGitHubWebhook({confirmInstallationIsInactive})' : 'githubWebhook'});
export default { async fetch(request, env) {
 const url = new URL(request.url);
 if (url.pathname === '/__test/config') {
  const input = await request.json();
  clock = input.now ?? null; fault = input.fault ?? null; block = input.block ?? null;
  inactive = input.inactive ?? false; inactiveAfter = input.inactiveAfter ?? null;
  checks = 0; operations = [];
  env.INSTALLATION_USAGE_ENABLED = input.usage === false ? 'false' : 'true';
  globalThis.testUsage = env.INSTALLATION_USAGE_ENABLED;
  return new Response(null, {status:204});
 }
 if (url.pathname === '/__test/operations') return Response.json({operations, checks});
 if (url.pathname.startsWith('/__test/counter/')) {
  const name = url.searchParams.get('name');
  const stub = env.FEEDBACK_COUNTER.get(env.FEEDBACK_COUNTER.idFromName(name));
  url.pathname = '/__test/' + url.pathname.split('/').at(-1);
  return stub.fetch(new Request(url, request));
 }
 return app.fetch(request, wrappedEnv({ ...env,
  INSTALLATION_USAGE_ENABLED: globalThis.testUsage ?? 'true'
 }));
}};
`;
}

// Keep the current route's default mount. Substitute only its external installation lookup.
const localLookup: Plugin = {
  name: 'local-installation-lookup',
  setup(builder) {
    builder.onResolve({ filter: /installation-retention$/ }, args => {
      if (args.importer === resolve('src/routes/github-webhook.ts'))
        return { path: 'lookup', namespace: 'local' };
    });
    builder.onLoad({ filter: /^lookup$/, namespace: 'local' }, () => ({
      resolveDir: process.cwd(),
      contents: `
        export * from './src/lib/installation-retention';
        export const confirmGitHubInstallationIsInactive = (...args) => globalThis.checkInactive(...args);
      `,
    }));
  },
};

async function bundleReceiver(historical: boolean) {
  const archive = historical
    ? mkdtempSync(join(realpathSync(tmpdir()), 'bugdrop-retry-'))
    : undefined;
  try {
    if (archive) {
      const tar = join(archive, 'source.tar');
      execFileSync('git', ['archive', '--output', tar, sourceRevision, 'src']);
      execFileSync('tar', ['-xf', tar, '-C', archive]);
    }
    const built = await build({
      stdin: {
        contents: fixtureSource(historical),
        resolveDir: archive ?? process.cwd(),
        loader: 'js',
      },
      nodePaths: [resolve('node_modules')],
      plugins: historical ? [] : [localLookup],
      bundle: true,
      platform: 'browser',
      format: 'esm',
      write: false,
      metafile: true,
    });
    if (archive) {
      const inputs = Object.keys(built.metafile.inputs).filter(
        file => file !== '<stdin>' && !file.includes('node_modules/')
      );
      const paths = inputs.map(file => {
        const absolute = resolve(file);
        if (!absolute.startsWith(archive + sep))
          throw new Error('Historical receiver mixed with candidate source: ' + file);
        const path = absolute.slice(archive.length + 1);
        if (
          !readFileSync(absolute).equals(execFileSync('git', ['show', sourceRevision + ':' + path]))
        )
          throw new Error('Historical receiver byte mismatch: ' + path);
        return path;
      });
      for (const path of [
        'src/routes/github-webhook.ts',
        'src/lib/installation-retention.ts',
        'src/lib/feedback-counter.ts',
      ])
        if (!paths.includes(path)) throw new Error('Missing pinned receiver dependency: ' + path);
    }
    return built.outputFiles[0].text;
  } finally {
    if (archive) rmSync(archive, { recursive: true, force: true });
  }
}

export async function retryFixture(revision: 'historical' | 'current') {
  let releaseBarrier: (() => void) | undefined;
  const script = await bundleReceiver(revision === 'historical');
  const runtime = createLocalMiniflare({
    host: 'webhook-retry.bugdrop.localhost',
    modules: true,
    script,
    compatibilityDate: '2026-06-10',
    durableObjects: { FEEDBACK_COUNTER: { className: 'TestCounter', useSQLite: true } },
    kvNamespaces: ['INSTALLATION_ANALYTICS'],
    bindings: {
      GITHUB_APP_ID: '2508027',
      GITHUB_WEBHOOK_SECRET: webhookSecret,
      INSTALLATION_USAGE_ENABLED: 'true',
      INSTALLATION_ACQUISITION_STARTED_AT: '2026-01-01T00:00:00.000Z',
      INSTALLATION_ACQUISITION_HMAC_SECRET: acquisitionSecret,
    },
    outboundService: request => {
      if (request.method === 'GET' && request.url === origin + '/__test/barrier') {
        if (releaseBarrier) throw new Error('Unexpected overlapping fixture barrier');
        return new Promise<Response>(resolve => {
          releaseBarrier = () => {
            releaseBarrier = undefined;
            resolve(new Response(null, { status: 204 }));
          };
        });
      }
      throw new Error('No external request is permitted in receiver retry proof');
    },
    log: new Log(LogLevel.NONE),
  });
  const kv = await runtime.getKVNamespace('INSTALLATION_ANALYTICS');
  async function config(input: Record<string, unknown> = {}) {
    return runtime.dispatchFetch(origin + '/__test/config', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }
  async function send(body: string, delivery = 'retry-delivery', signature?: string) {
    return runtime.dispatchFetch(origin + '/api/github/webhook', {
      method: 'POST',
      body,
      headers: {
        'x-github-event': 'installation',
        'x-github-delivery': delivery,
        'x-hub-signature-256':
          signature ?? 'sha256=' + createHmac('sha256', webhookSecret).update(body).digest('hex'),
      },
    });
  }
  async function counter(name: string, action: string, entries?: Array<[string, unknown]>) {
    return runtime.dispatchFetch(
      origin + '/__test/counter/' + action + '?name=' + encodeURIComponent(name),
      entries ? { method: 'POST', body: JSON.stringify(entries) } : {}
    );
  }
  async function state(name: string) {
    const result = await counter(name, 'state');
    if (!result.ok) throw new Error('Counter state unavailable');
    return new Map((await result.json()) as Array<[string, unknown]>);
  }
  async function operations() {
    return (await (await runtime.dispatchFetch(origin + '/__test/operations')).json()) as {
      operations: string[];
      checks: number;
    };
  }
  async function waitBlocked() {
    const deadline = Date.now() + 5_000;
    while (!releaseBarrier) {
      if (Date.now() > deadline) throw new Error('Expected deterministic barrier was not reached');
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  }
  function release() {
    if (!releaseBarrier) throw new Error('Expected active local transport barrier');
    releaseBarrier();
  }
  return { runtime, kv, config, send, counter, state, operations, waitBlocked, release };
}
