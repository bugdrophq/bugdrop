import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { expect, it } from 'vitest';

function steps(file: string, job: string) {
  return parse(readFileSync('.github/workflows/' + file + '.yml', 'utf8')).jobs[job].steps;
}

it('qualifies the clean release before development builds and keeps both older SDKs', () => {
  const lane = steps('ci', 'test');
  const checkout = lane.filter(
    step => step.with?.repository === 'bugdrophq/bugdrop-sdk-typescript'
  );
  expect(checkout.map(step => step.with.ref)).toEqual([
    '483ad4b8d4b77d3eff4e47e605f61084b6045ac7',
    'af8b047a2c8d5ded55a46dad597d0b21e4b633b4',
    'bab479314914dad3372b043b3dbcf17f132fff3a',
  ]);
  for (const step of checkout) expect(step.with['persist-credentials']).toBe(false);
  const gate = lane.filter(step => step.name === 'Compare direct and packed Widget integrations');
  expect(gate).toHaveLength(1);
  expect(gate[0].if).toBeUndefined();
  expect(gate[0]['continue-on-error']).toBeUndefined();
  expect(gate[0].run.trim().split('\n').at(-1)).toBe(
    'node scripts/parity/reciprocal.mjs "$RUNNER_TEMP/reciprocal-sdk" "$RUNNER_TEMP/reciprocal"'
  );
  expect(lane.indexOf(checkout[0])).toBeLessThan(lane.indexOf(gate[0]));
  const commands = lane.map(step => step.run || '').join('\n');
  const comparison = commands.indexOf('node scripts/parity/reciprocal.mjs');
  expect(comparison).toBeGreaterThan(0);
  for (const build of ['npm test -- --coverage', 'make build-all', 'npm run test:widget:managed'])
    expect(commands.indexOf(build)).toBeGreaterThan(comparison);
  expect(commands.match(/npm run test:widget:managed/g)).toHaveLength(2);
});

it('issues classic evidence only after verification and before uploading the immutable bundle', () => {
  const lane = steps('deploy', 'verify-candidate');
  const index = lane.findIndex(step => step.run?.includes('classic.mjs issue'));
  const bundle = lane.findIndex(step => step.id === 'bundle');
  expect(bundle).toBeGreaterThan(0);
  expect(index).toBeGreaterThan(bundle);
  expect(lane[index].if).toBeUndefined();
  expect(lane[index]['continue-on-error']).toBeUndefined();
  expect(index).toBeLessThan(lane.findIndex(step => step.id === 'upload'));
});

it.each([
  ['dry-run-summary', 'workflow.mjs state2'],
  ['approval-baseline', 'live-release.mjs baseline'],
  ['deploy-candidate', 'live-release.mjs deploy'],
  ['attest-release', 'attestation.mjs stage'],
  ['publish-release', 'live-release.mjs publish'],
])('rechecks classic evidence before %s', (job, operation) => {
  const lane = steps('deploy', job);
  const check = lane.findIndex(step => step.run?.includes('classic.mjs verify'));
  expect(check).toBeGreaterThan(0);
  expect(check).toBeLessThan(lane.findIndex(step => step.run?.includes(operation)));
  expect(lane[check]['continue-on-error']).toBeUndefined();
  expect(lane[check].if).toBe(
    job === 'approval-baseline' ? "steps.revalidate.outputs.proceed == 'true'" : undefined
  );
  expect(lane[check].env).toEqual({
    RELEASE_TARGET: '${{ inputs.target_sha }}',
    PLAN_IDENTITY: '${{ needs.verify-candidate.outputs.plan_identity }}',
    CLASSIC_OBSERVATION: '${{ needs.verify-candidate.outputs.classic_observation }}',
  });
});

it('preserves only the synthetic mismatch diagnostics when reciprocal comparison fails', () => {
  const lane = steps('ci', 'test');
  const compare = lane.findIndex(step => step.id === 'reciprocal');
  expect(compare).toBeGreaterThan(0);
  expect(lane[compare].run).toContain('node scripts/parity/reciprocal.mjs');
  const upload = lane[compare + 1];
  expect(upload.if).toBe("failure() && steps.reciprocal.outcome == 'failure'");
  expect(upload.uses).toMatch(/^actions\/upload-artifact@[a-f0-9]{40}$/);
  expect(upload.with.path).toBe('${{ runner.temp }}/reciprocal/mismatch/');
  expect(upload.with['retention-days']).toBe(1);
});
