import assert from 'node:assert/strict';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalHash, canonicalize } from './canonical-json.mjs';
import { buildExpectedLive } from './live-release.mjs';
import { verifyRelease } from '../parity/evidence.mjs';

const repository = 'bugdrophq/bugdrop';
const required = {
  'Lint, Typecheck, Knip, Audit': ['Run checks (lint, typecheck, knip, audit)'],
  'Unit Tests & Build': [
    'Compare direct and packed Widget integrations',
    'Verify legacy compatibility provenance',
    'Run unit tests',
    'Build all',
    'Qualify managed script-tag and packed SDK parity',
    'Verify compatibility with the previous packed SDK',
  ],
  'E2E Tests (Shard 1/2)': ['Run E2E Tests (Shard 1/2)'],
  'E2E Tests (Shard 2/2)': ['Run E2E Tests (Shard 2/2)'],
  'Mobile WebKit E2E': ['Run mobile WebKit E2E'],
  'Radix Cross-Browser E2E (chromium)': ['Run Radix E2E Tests (chromium)'],
  'Radix Cross-Browser E2E (firefox)': ['Run Radix E2E Tests (firefox)'],
  'Radix Cross-Browser E2E (webkit)': ['Run Radix E2E Tests (webkit)'],
  'Deploy Preview': [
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
  ],
  'Live Preview Tests': ['Require successful preview critical section'],
};

// Only public, read-only Actions data. No release token, operator-provided URL or dispatch record.
async function github(path) {
  const response = await fetch('https://api.github.com/repos/' + repository + '/' + path, {
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(response.status, 200, 'Cannot read protected Widget CI results');
  return response.json();
}

async function observe(sha, get) {
  assert.match(sha, /^[a-f0-9]{40}$/);
  const runs = await get('actions/workflows/ci.yml/runs?event=merge_group&head_sha=' + sha);
  assert.equal(runs.total_count, 1);
  const [run] = runs.workflow_runs;
  assert.equal(run.repository.full_name, repository);
  assert.equal(run.path, '.github/workflows/ci.yml');
  assert.match(run.head_branch, /^gh-readonly-queue\/main\/pr-\d+-[a-f0-9]{40}$/);
  assert.equal(run.event, 'merge_group');
  assert.equal(run.head_sha, sha);
  assert.equal(run.status, 'completed');
  assert.equal(run.conclusion, 'success');
  const { id, run_attempt: attempt } = run;
  assert([id, attempt].every(n => Number.isSafeInteger(n) && n > 0));
  const results = await get(`actions/runs/${id}/attempts/${attempt}/jobs?per_page=100`);
  assert.equal(results.total_count, results.jobs.length);
  for (const [name, steps] of Object.entries(required)) {
    const matches = results.jobs.filter(job => job.name === name);
    assert.equal(matches.length, 1, name);
    const [job] = matches;
    assert.equal(job.run_id, id);
    assert.equal(job.run_attempt, attempt);
    assert.equal(job.head_sha, sha);
    assert.equal(job.status, 'completed');
    assert.equal(job.conclusion, 'success', name);
    for (const step of steps) {
      assert.deepEqual(
        job.steps.filter(s => s.name === step).map(s => s.conclusion),
        ['success'],
        step
      );
    }
  }
  return { id, attempt, issued: Math.floor(Date.now() / 1000) };
}

async function expected(root, env, observation) {
  assert.equal(env.GITHUB_REPOSITORY, repository);
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(
    env.GITHUB_WORKFLOW_REF,
    repository + '/.github/workflows/deploy.yml@refs/heads/main'
  );
  assert.match(env.GITHUB_RUN_ID, /^[1-9]\d*$/);
  assert.match(env.GITHUB_RUN_ATTEMPT, /^[1-9]\d*$/);
  const bundle = JSON.parse(await readFile(join(root, 'state2-bundle.json'), 'utf8'));
  assert.equal(bundle.requestPlan.protocol, 'release-plan/v2');
  assert.equal(bundle.finalPlan.repository, repository);
  assert.equal(bundle.requestPlan.source.controllerSha, env.GITHUB_SHA);
  const live = await buildExpectedLive({ bundle, staticPackageDir: join(root, 'static-package') });
  assert.equal(live.targetSha, env.RELEASE_TARGET);
  assert.equal(live.planIdentity, env.PLAN_IDENTITY);
  return {
    version: 1,
    scope: 'classic-widget',
    widgetSha: live.targetSha,
    widgetDigest: live.widgetSha256,
    widgetVersion: live.version,
    supported: ['0.2.1', '0.2.2', '0.3.0'],
    checks: ['widget-ci', 'preview', 'issue-readback', 'retention'],
    success: true,
    cleanup: true,
    // The protected approval step authorizes this exact plan. Dry runs never authorize mutation.
    approval: live.planIdentity.slice(7),
    run: canonicalHash({
      queue: observation,
      dispatch: env.GITHUB_RUN_ID,
      attempt: env.GITHUB_RUN_ATTEMPT,
    }).slice(7),
    issued: observation.issued,
    expires: observation.issued + 86400,
  };
}
export async function issueClassic(root, env, get = github) {
  const observation = await observe(env.RELEASE_TARGET, get);
  const record = await expected(root, env, observation);
  const bytes = canonicalize(record);
  verifyRelease(bytes, record);
  await writeFile(join(root, 'classic-widget.json'), bytes, { flag: 'wx' });
  return observation;
}

// The queue identity and issuance time come from a protected job output. Rebuild all
// other expectations from the authenticated plan and actual files on each runner.
export async function verifyClassic(root, env, observation) {
  const record = await expected(root, env, observation);
  return verifyRelease(await readFile(join(root, 'classic-widget.json'), 'utf8'), record);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [mode, root] = process.argv.slice(2);
  if (mode === 'issue') {
    const observed = await issueClassic(root, process.env);
    await appendFile(process.env.GITHUB_OUTPUT, 'observation=' + canonicalize(observed) + '\n');
  } else {
    assert.equal(mode, 'verify');
    const result = await verifyClassic(
      root,
      process.env,
      JSON.parse(process.env.CLASSIC_OBSERVATION)
    );
    console.log(
      'Verified classic Widget',
      result.widgetSha,
      result.widgetVersion,
      result.widgetDigest
    );
  }
}
