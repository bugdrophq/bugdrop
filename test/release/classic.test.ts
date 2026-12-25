import { rmSync, mkdirSync, unlinkSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi, onTestFinished } from 'vitest';
import { bootstrapV2WorkflowBundle } from '../fixtures/release/workflow/bundle';
import { issueClassic, verifyClassic } from '../../scripts/release/classic.mjs';

const sha = 'a'.repeat(40);
const run = {
  id: 33,
  run_attempt: 2,
  head_sha: sha,
  path: '.github/workflows/ci.yml',
  head_branch: 'gh-readonly-queue/main/pr-123-' + 'e'.repeat(40),
  event: 'merge_group',
  status: 'completed',
  conclusion: 'success',
  repository: { full_name: 'bugdrophq/bugdrop' },
};
function job(name: string, steps: string[] = []) {
  return {
    name,
    head_sha: sha,
    run_id: 33,
    run_attempt: 2,
    status: 'completed',
    conclusion: 'success',
    steps: steps.map(name => ({ name, conclusion: 'success' })),
  };
}
function fixture() {
  const bundle = bootstrapV2WorkflowBundle({ repository: 'bugdrophq/bugdrop' });
  const root = mkdtempSync(join(tmpdir(), 'classic-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'static-package');
  const widget = bundle.assets['widget.v1.55.1.js'];
  const env = {
    GITHUB_REPOSITORY: 'bugdrophq/bugdrop',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_WORKFLOW_REF: 'bugdrophq/bugdrop/.github/workflows/deploy.yml@refs/heads/main',
    GITHUB_SHA: 'b'.repeat(40),
    GITHUB_RUN_ID: '14',
    GITHUB_RUN_ATTEMPT: '1',
    RELEASE_TARGET: sha,
    PLAN_IDENTITY: bundle.finalPlan.planIdentity,
  };
  mkdirSync(dir);
  for (const name of Object.keys(bundle.releaseContent.staticPackage.fileHashes))
    writeFileSync(join(dir, name), name === 'versions.json' ? bundle.assets[name] : widget);
  writeFileSync(
    join(root, 'state2-bundle.json'),
    JSON.stringify({
      ...bundle,
      assets: Object.fromEntries(
        Object.entries(bundle.assets).map(([key, bytes]) => [
          key,
          { base64: bytes.toString('base64') },
        ])
      ),
    })
  );
  const jobs = [
    job('Deploy Preview', [
      'Wait for exact preview Worker',
      'Wait for exact preview widget asset',
      'Wait for exact classic preview widget asset',
      'Verify fixed preview venue',
      'Run one structured real-Issue canary',
      'Verify canary Issue independently',
      'Cleanup current canary marker',
      'Final reserved-prefix sweep',
      'Run candidate legacy and default live E2E tests',
      'Run classic legacy and default live E2E tests',
      'Require identical candidate and classic legacy outcomes',
      'Run composable FlowConfig live E2E tests',
      'Run candidate live Radix E2E tests',
      'Run classic live Radix E2E tests',
      'Run candidate Chromium live cross-browser smoke',
      'Run classic Chromium live cross-browser smoke',
      'Run candidate Firefox live cross-browser smoke',
      'Run classic Firefox live cross-browser smoke',
      'Run candidate WebKit live cross-browser smoke',
      'Run classic WebKit live cross-browser smoke',
    ]),
    job('Live Preview Tests', ['Require successful preview critical section']),
    job('Lint, Typecheck, Knip, Audit', ['Run checks (lint, typecheck, knip, audit)']),
    job('Unit Tests & Build', [
      'Compare direct and packed Widget integrations',
      'Verify legacy compatibility provenance',
      'Run unit tests',
      'Build all',
      'Qualify managed script-tag and packed SDK parity',
      'Verify compatibility with the previous packed SDK',
    ]),
    job('E2E Tests (Shard 1/2)', ['Run E2E Tests (Shard 1/2)']),
    job('E2E Tests (Shard 2/2)', ['Run E2E Tests (Shard 2/2)']),
    job('Mobile WebKit E2E', ['Run mobile WebKit E2E']),
    ...['chromium', 'firefox', 'webkit'].map(engine =>
      job('Radix Cross-Browser E2E (' + engine + ')', ['Run Radix E2E Tests (' + engine + ')'])
    ),
  ];
  const get = vi.fn(async (path: string) =>
    path.includes('/workflows/')
      ? { total_count: 1, workflow_runs: [{ ...run }] }
      : { total_count: jobs.length, jobs }
  );
  return { root, dir, env, jobs, get };
}

it('binds the approved release to actual bytes and successful Widget checks without SDK signing', async () => {
  const { root, env, get } = fixture();
  const observed = await issueClassic(root, env, get);
  expect(get.mock.calls.map(([path]) => path)).toEqual([
    'actions/workflows/ci.yml/runs?event=merge_group&head_sha=' + sha,
    'actions/runs/33/attempts/2/jobs?per_page=100',
  ]);
  expect(await verifyClassic(root, env, observed)).toMatchObject({
    scope: 'classic-widget',
    widgetSha: sha,
    widgetVersion: '1.55.1',
    cleanup: true,
  });
});

it.each([
  'missing',
  'expired',
  'other attempt',
  'other approval',
  'wrong scope',
  'wrong bytes',
  'tampered',
  'wrong observation',
  'wrong source',
])('blocks %s before any release action', async fault => {
  const { root, dir, env, get } = fixture();
  const observed = await issueClassic(root, env, get);
  const file = join(root, 'classic-widget.json');
  const record = JSON.parse(readFileSync(file, 'utf8'));
  if (fault === 'missing') unlinkSync(file);
  if (fault === 'expired') vi.spyOn(Date, 'now').mockReturnValue((record.expires + 1) * 1000);
  if (fault === 'other attempt') env.GITHUB_RUN_ATTEMPT = '2';
  if (fault === 'other approval') env.PLAN_IDENTITY = 'sha256:' + 'e'.repeat(64);
  if (fault === 'wrong scope')
    writeFileSync(file, JSON.stringify({ ...record, scope: 'sdk-package' }));
  if (fault === 'wrong bytes') writeFileSync(join(dir, 'widget.v1.55.1.js'), 'other');
  if (fault === 'tampered') writeFileSync(file, JSON.stringify({ ...record, cleanup: false }));
  if (fault === 'wrong observation') observed.id++;
  if (fault === 'wrong source') env.RELEASE_TARGET = 'e'.repeat(40);
  try {
    await expect(verifyClassic(root, env, observed)).rejects.toThrow();
  } finally {
    vi.restoreAllMocks();
  }
});

it.each([
  'missing job',
  'skipped browser',
  'skipped live suite',
  'skipped reciprocal',
  'skipped canary',
  'failed cleanup',
  'wrong attempt',
  'wrong SHA',
  'metadata only',
])('refuses %s in queue evidence', async fault => {
  const { root, env, jobs, get } = fixture();
  if (fault === 'skipped browser') jobs[4].steps[0].conclusion = 'skipped';
  if (fault === 'skipped live suite') jobs[0].steps.at(-1)!.conclusion = 'skipped';
  if (fault === 'skipped reciprocal') jobs[3].steps[0].conclusion = 'skipped';
  if (fault === 'missing job') jobs.pop();
  if (fault === 'skipped canary') jobs[0].steps[4].conclusion = 'skipped';
  if (fault === 'failed cleanup') jobs[0].steps[6].conclusion = 'failure';
  if (fault === 'wrong attempt') jobs[0].run_attempt++;
  if (fault === 'wrong SHA') jobs[0].head_sha = 'f'.repeat(40);
  if (fault === 'metadata only') jobs[0].steps = [];
  await expect(issueClassic(root, env, get)).rejects.toThrow();
});
