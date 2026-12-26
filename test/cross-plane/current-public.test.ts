import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import baseline from './fixtures/current-public-baseline.v2.json';
import mobileBaseline from './fixtures/current-public-baseline.v3.json';
import deferredBaseline from './fixtures/current-public-baseline.v4.json';
import current from './fixtures/current-public-baseline.v5.json';
import accessible from './fixtures/current-public-baseline.v6.json';
import flowCapture from './fixtures/current-public-baseline.v7.json';
import acquisition from './fixtures/current-public-baseline.v8.json';
import productionCanary from './fixtures/current-public-baseline.v9.json';
import totals from './fixtures/current-public-baseline.v10.json';
import thumbnails from './fixtures/current-public-baseline.v11.json';
import pickerCancellation from './fixtures/current-public-baseline.v12.json';
import modalColors from './fixtures/current-public-baseline.v13.json';
import additions from './fixtures/current-public-baseline.v14.json';
import feedbackTab from './fixtures/current-public-baseline.v15.json';
import areaScroll from './fixtures/current-public-baseline.v16.json';
import czechLocale from './fixtures/current-public-baseline.v17.json';
import sharedLocale from './fixtures/current-public-baseline.v18.json';
import informalGerman from './fixtures/current-public-baseline.v19.json';
import svgCapture from './fixtures/current-public-baseline.v20.json';
import workerExports from './fixtures/current-public-baseline.v21.json';
import widgetFlow from './fixtures/current-public-baseline.v22.json';
import screenshotExports from './fixtures/current-public-baseline.v23.json';
import installationExports from './fixtures/current-public-baseline.v24.json';
import parity from './fixtures/current-public-baseline.v25.json';
import unified from './fixtures/current-public-baseline.v26.json';
import held from './fixtures/current-public-baseline.v27.json';
import notices from './fixtures/current-public-baseline.v28.json';

function isPublicPath(path: string): boolean {
  return (
    (path.startsWith('src/') &&
      !path.startsWith('src/managed/') &&
      !path.startsWith('src/widget/managed/')) ||
    path.startsWith('public/') ||
    ['wrangler.toml', 'scripts/build-widget.js', 'tsconfig.widget.json'].includes(path)
  );
}

// Only historical manifests predate the shared browser entry.
function shippedPath(path: string) {
  return isPublicPath(path) || path.startsWith('src/widget/managed/');
}

function publicFiles(): string[] {
  return execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
    encoding: 'utf8',
  })
    .split('\0')
    .filter(shippedPath)
    .sort();
}

function publicFilesAt(commit: string, filter = isPublicPath): string[] {
  return execFileSync('git', ['ls-tree', '-r', '-z', '--name-only', commit], { encoding: 'utf8' })
    .split('\0')
    .filter(filter)
    .sort();
}

function publicChangesAt(base: string, commit: string, filter = isPublicPath): string[] {
  return execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', base, commit], {
    encoding: 'utf8',
  })
    .split('\0')
    .filter(filter)
    .sort();
}

function fingerprint(paths: string[], read: (path: string) => Uint8Array): string {
  const hash = createHash('sha256');
  for (const path of paths) hash.update(path).update('\0').update(read(path)).update('\0');
  return hash.digest('hex');
}

describe('legacy public plane preserves its explicit compatibility boundary', () => {
  it('pins the reviewed v2 baseline to the exact merged public tree', () => {
    expect(baseline.baseCommit).toBe('73bb9db0a9ad69a508007bb39c5f23f174c338ef');
    const paths = publicFilesAt(baseline.baseCommit);
    expect(paths).toContain('src/widget/locales/zh-CN.ts');
    expect(paths.length).toBe(baseline.fileCount);
    expect(
      fingerprint(paths, path => execFileSync('git', ['show', `${baseline.baseCommit}:${path}`]))
    ).toBe(baseline.sha256);
  }, 30_000);

  it('pins the reviewed v3 mobile annotation baseline to PR #424', () => {
    const commit = 'fb0c3e34a012c7827ccc34577651f799dce39621';
    const paths = publicFilesAt(commit);
    expect(paths).toContain('src/widget/locales/zh-CN.ts');
    expect(paths.length).toBe(mobileBaseline.fileCount);
    expect(fingerprint(paths, path => execFileSync('git', ['show', `${commit}:${path}`]))).toBe(
      mobileBaseline.sha256
    );
  }, 30_000);

  it('pins the reviewed v4 release deferral to PR #425', () => {
    const commit = 'f6ca6a6cdba9704edf87a40cf6a4f15f814ba2fc';
    const paths = publicFilesAt(commit);
    expect(paths).not.toContain('src/widget/locales/zh-CN.ts');
    expect(paths.length).toBe(deferredBaseline.fileCount);
    expect(fingerprint(paths, path => execFileSync('git', ['show', `${commit}:${path}`]))).toBe(
      deferredBaseline.sha256
    );
  }, 30_000);

  it('pins the reviewed v5 public tree before the standard-modal accessibility change', () => {
    const commit = '5f302286f1c1831910fc6038881ac8bcc77c621c';
    const paths = publicFilesAt(commit);
    expect(paths.length).toBe(current.fileCount);
    expect(fingerprint(paths, path => execFileSync('git', ['show', `${commit}:${path}`]))).toBe(
      current.sha256
    );
  }, 30_000);

  it('pins the reviewed v6 accessibility tree before Flow screenshot integration', () => {
    const commit = 'daf7e5da';
    const paths = publicFilesAt(commit);
    expect(paths.length).toBe(accessible.fileCount);
    expect(fingerprint(paths, path => execFileSync('git', ['show', `${commit}:${path}`]))).toBe(
      accessible.sha256
    );
  }, 30_000);

  it('pins the reviewed v7 Flow capture tree before acquisition counting', () => {
    const commit = 'aaf71e8d306e7736d8badcc3842fd9ecd6a6f435';
    const paths = publicFilesAt(commit);
    expect(paths.length).toBe(flowCapture.fileCount);
    expect(fingerprint(paths, path => execFileSync('git', ['show', `${commit}:${path}`]))).toBe(
      flowCapture.sha256
    );
  }, 30_000);

  it('pins the acquisition baseline before the production canary compatibility change', () => {
    const commit = productionCanary.approvedDelta.baseCommit;
    const paths = publicFilesAt(commit);
    expect(paths.length).toBe(acquisition.fileCount);
    expect(fingerprint(paths, path => execFileSync('git', ['show', `${commit}:${path}`]))).toBe(
      acquisition.sha256
    );
  }, 30_000);

  it('pins the reviewed v9 production canary tree before public total publication', () => {
    const commit = totals.approvedDelta.baseCommit;
    const paths = publicFilesAt(commit);
    expect(paths.length).toBe(productionCanary.fileCount);
    expect(fingerprint(paths, path => execFileSync('git', ['show', `${commit}:${path}`]))).toBe(
      productionCanary.sha256
    );
  }, 30_000);

  it('pins the reviewed v10 public tree before uploaded-image thumbnails', () => {
    const commit = thumbnails.approvedDelta.baseCommit;
    const paths = publicFilesAt(commit);
    expect(paths.length).toBe(totals.fileCount);
    expect(fingerprint(paths, path => execFileSync('git', ['show', `${commit}:${path}`]))).toBe(
      totals.sha256
    );
  }, 30_000);

  it('pins uploaded-image thumbnails to the exact reviewed PR tree', () => {
    expect(thumbnails.reviewedCommit).toBe('518658c3f51a3e9c7d909da89ddb7cfa2f20322c');
    expect(thumbnails.approvedDelta.previousBaseline).toBe('current-public-baseline.v10.json');
    expect(thumbnails.approvedDelta.previousSha256).toBe(totals.sha256);
    const paths = publicFilesAt(thumbnails.reviewedCommit);
    expect(paths.length).toBe(thumbnails.fileCount);
    expect(
      fingerprint(paths, path =>
        execFileSync('git', ['show', `${thumbnails.reviewedCommit}:${path}`])
      )
    ).toBe(thumbnails.sha256);
  }, 30_000);

  it('pins the v11 public tree before picker cancellation recovery', () => {
    const commit = pickerCancellation.approvedDelta.baseCommit;
    expect(commit).toBe('ce65a2a290728708c975f95a8426c75e5bf8ef55');
    expect(pickerCancellation.approvedDelta.previousBaseline).toBe(
      'current-public-baseline.v11.json'
    );
    expect(pickerCancellation.approvedDelta.previousSha256).toBe(thumbnails.sha256);
    const paths = publicFilesAt(commit);
    expect(paths.length).toBe(thumbnails.fileCount);
    expect(fingerprint(paths, path => execFileSync('git', ['show', `${commit}:${path}`]))).toBe(
      thumbnails.sha256
    );
  }, 30_000);

  it('pins the v12 public tree before modal theme colors', () => {
    const commit = modalColors.approvedDelta.baseCommit;
    expect(commit).toBe('1540dd22ccabdfe24c37da768060d3e94c8c6dcf');
    expect(modalColors.approvedDelta.previousBaseline).toBe('current-public-baseline.v12.json');
    expect(modalColors.approvedDelta.previousSha256).toBe(pickerCancellation.sha256);
    const paths = publicFilesAt(commit);
    expect(paths.length).toBe(pickerCancellation.fileCount);
    expect(fingerprint(paths, path => execFileSync('git', ['show', `${commit}:${path}`]))).toBe(
      pickerCancellation.sha256
    );
  }, 30_000);

  it('pins the v13 public tree before alternative final flow actions', () => {
    const paths = publicFilesAt(additions.approvedDelta.baseCommit);
    const base = modalColors.approvedDelta.baseCommit;
    const prior = publicFilesAt(base);
    const changed = paths.filter(
      path =>
        !prior.includes(path) ||
        !execFileSync('git', ['show', `${additions.approvedDelta.baseCommit}:${path}`]).equals(
          execFileSync('git', ['show', `${base}:${path}`])
        )
    );
    expect(modalColors.approvedDelta.changedPublicSources).toEqual(['src/widget/ui.ts']);
    expect(changed).toEqual(modalColors.approvedDelta.changedPublicSources);
    expect(prior.filter(path => !paths.includes(path))).toEqual([]);
    expect(paths.length).toBe(modalColors.fileCount);
    expect(
      fingerprint(paths, path =>
        execFileSync('git', ['show', `${additions.approvedDelta.baseCommit}:${path}`])
      )
    ).toBe(modalColors.sha256);
    expect(additions.approvedDelta.previousBaseline).toBe('current-public-baseline.v13.json');
    expect(additions.approvedDelta.previousSha256).toBe(modalColors.sha256);
  }, 30_000);

  it('pins the v14 public tree before adding the vertical launcher', () => {
    const commit = feedbackTab.approvedDelta.baseCommit;
    expect(feedbackTab.approvedDelta.previousBaseline).toBe('current-public-baseline.v14.json');
    expect(feedbackTab.approvedDelta.previousSha256).toBe(additions.sha256);
    const paths = publicFilesAt(commit);
    const base = additions.approvedDelta.baseCommit;
    const prior = publicFilesAt(base);
    const changed = paths.filter(
      path =>
        !prior.includes(path) ||
        !execFileSync('git', ['show', `${commit}:${path}`]).equals(
          execFileSync('git', ['show', `${base}:${path}`])
        )
    );
    expect(changed).toEqual(additions.approvedDelta.changedPublicSources);
    expect(prior.filter(path => !paths.includes(path))).toEqual([]);
    expect(paths.length).toBe(additions.fileCount);
    expect(fingerprint(paths, path => execFileSync('git', ['show', `${commit}:${path}`]))).toBe(
      additions.sha256
    );
  }, 30_000);

  it('pins the v15 public tree before correcting area capture in overflow containers', () => {
    const commit = areaScroll.approvedDelta.baseCommit;
    expect(areaScroll.approvedDelta.previousBaseline).toBe('current-public-baseline.v15.json');
    expect(areaScroll.approvedDelta.previousSha256).toBe(feedbackTab.sha256);
    const paths = publicFilesAt(commit);
    const base = feedbackTab.approvedDelta.baseCommit;
    const prior = publicFilesAt(base);
    const changed = paths.filter(
      path =>
        !prior.includes(path) ||
        !execFileSync('git', ['show', `${commit}:${path}`]).equals(
          execFileSync('git', ['show', `${base}:${path}`])
        )
    );
    expect(changed).toEqual(feedbackTab.approvedDelta.changedPublicSources);
    expect(prior.filter(path => !paths.includes(path))).toEqual([]);
    expect(paths.length).toBe(feedbackTab.fileCount);
    expect(fingerprint(paths, path => execFileSync('git', ['show', `${commit}:${path}`]))).toBe(
      feedbackTab.sha256
    );
  }, 30_000);

  it('pins the v16 public tree before adding Czech', () => {
    const commit = czechLocale.approvedDelta.baseCommit;
    expect(czechLocale.approvedDelta.previousBaseline).toBe('current-public-baseline.v16.json');
    expect(czechLocale.approvedDelta.previousSha256).toBe(areaScroll.sha256);
    const paths = publicFilesAt(commit);
    expect(publicChangesAt(areaScroll.approvedDelta.baseCommit, commit)).toEqual(
      areaScroll.approvedDelta.changedPublicSources
    );
    expect(paths.length).toBe(areaScroll.fileCount);
    expect(fingerprint(paths, path => execFileSync('git', ['show', `${commit}:${path}`]))).toBe(
      areaScroll.sha256
    );
  }, 30_000);

  it('pins the v17 Classic Czech tree before sharing locale resolution and labels', () => {
    const commit = sharedLocale.approvedDelta.baseCommit;
    expect(sharedLocale.approvedDelta.previousBaseline).toBe('current-public-baseline.v17.json');
    expect(sharedLocale.approvedDelta.previousSha256).toBe(czechLocale.sha256);
    const paths = publicFilesAt(commit);
    expect(publicChangesAt(czechLocale.approvedDelta.baseCommit, commit)).toEqual(
      czechLocale.approvedDelta.changedPublicSources
    );
    expect(paths.length).toBe(czechLocale.fileCount);
    expect(fingerprint(paths, path => execFileSync('git', ['show', `${commit}:${path}`]))).toBe(
      czechLocale.sha256
    );
  }, 30_000);

  it('pins the v18 shared localization tree before adding informal German', () => {
    const commit = informalGerman.approvedDelta.baseCommit;
    expect(informalGerman.approvedDelta.previousBaseline).toBe('current-public-baseline.v18.json');
    expect(informalGerman.approvedDelta.previousSha256).toBe(sharedLocale.sha256);
    const paths = publicFilesAt(commit);
    expect(publicChangesAt(sharedLocale.approvedDelta.baseCommit, commit)).toEqual(
      sharedLocale.approvedDelta.changedPublicSources
    );
    expect(paths.length).toBe(sharedLocale.fileCount);
    expect(fingerprint(paths, path => execFileSync('git', ['show', `${commit}:${path}`]))).toBe(
      sharedLocale.sha256
    );
  }, 30_000);

  it('pins the v19 informal German tree before fixing SVG screenshots', () => {
    const commit = svgCapture.approvedDelta.baseCommit;
    expect(svgCapture.approvedDelta.previousBaseline).toBe('current-public-baseline.v19.json');
    expect(svgCapture.approvedDelta.previousSha256).toBe(informalGerman.sha256);
    const paths = publicFilesAt(commit);
    expect(publicChangesAt(informalGerman.approvedDelta.baseCommit, commit)).toEqual(
      informalGerman.approvedDelta.changedPublicSources
    );
    expect(paths.length).toBe(informalGerman.fileCount);
    expect(fingerprint(paths, path => execFileSync('git', ['show', `${commit}:${path}`]))).toBe(
      informalGerman.sha256
    );
  }, 30_000);

  it('pins the reviewed v20 source tree and its exact public changes', () => {
    const commit = workerExports.approvedDelta.baseCommit;
    expect(commit).toBe('f5611f31d87f38ddd8f211073da19f4be0c60762');
    expect(workerExports.approvedDelta.previousBaseline).toBe('current-public-baseline.v20.json');
    expect(workerExports.approvedDelta.previousSha256).toBe(svgCapture.sha256);
    const paths = publicFilesAt(commit);
    expect(publicChangesAt(svgCapture.approvedDelta.baseCommit, commit)).toEqual(
      svgCapture.approvedDelta.changedPublicSources
    );
    expect(paths.length).toBe(svgCapture.fileCount);
    expect(fingerprint(paths, path => execFileSync('git', ['show', `${commit}:${path}`]))).toBe(
      svgCapture.sha256
    );
  }, 30_000);

  it('pins the reviewed v21 source tree and its exact public changes', () => {
    const commit = widgetFlow.approvedDelta.baseCommit;
    expect(commit).toBe('9035ebfab150aa7c69da1f2d95bc05ff80ca8bbe');
    expect(widgetFlow.approvedDelta.previousBaseline).toBe('current-public-baseline.v21.json');
    expect(widgetFlow.approvedDelta.previousSha256).toBe(workerExports.sha256);
    const paths = publicFilesAt(commit);
    expect(publicChangesAt(workerExports.approvedDelta.baseCommit, commit)).toEqual(
      workerExports.approvedDelta.changedPublicSources
    );
    expect(paths.length).toBe(workerExports.fileCount);
    expect(fingerprint(paths, path => execFileSync('git', ['show', `${commit}:${path}`]))).toBe(
      workerExports.sha256
    );
  }, 30_000);

  it('pins the reviewed v22 source tree and its exact public changes', () => {
    const commit = screenshotExports.approvedDelta.baseCommit;
    expect(commit).toBe('8fcb327529b48cb76cad78570d72ba1c0aef996a');
    expect(screenshotExports.approvedDelta.previousBaseline).toBe(
      'current-public-baseline.v22.json'
    );
    expect(screenshotExports.approvedDelta.previousSha256).toBe(widgetFlow.sha256);
    const paths = publicFilesAt(commit);
    expect(publicChangesAt(widgetFlow.approvedDelta.baseCommit, commit)).toEqual(
      widgetFlow.approvedDelta.changedPublicSources
    );
    expect(paths.length).toBe(widgetFlow.fileCount);
    expect(fingerprint(paths, path => execFileSync('git', ['show', `${commit}:${path}`]))).toBe(
      widgetFlow.sha256
    );
  }, 30_000);

  it('pins the reviewed v23 source tree and its exact public changes', () => {
    const commit = installationExports.approvedDelta.baseCommit;
    expect(commit).toBe('364c5b1aa357f91b85992cf635faf5026791bece');
    expect(installationExports.approvedDelta.previousBaseline).toBe(
      'current-public-baseline.v23.json'
    );
    expect(installationExports.approvedDelta.previousSha256).toBe(screenshotExports.sha256);
    const paths = publicFilesAt(commit);
    expect(publicChangesAt(screenshotExports.approvedDelta.baseCommit, commit)).toEqual(
      screenshotExports.approvedDelta.changedPublicSources
    );
    expect(paths.length).toBe(screenshotExports.fileCount);
    expect(fingerprint(paths, path => execFileSync('git', ['show', `${commit}:${path}`]))).toBe(
      screenshotExports.sha256
    );
  }, 30_000);

  it('pins the reviewed v24 source tree and its exact public changes', () => {
    const commit = parity.approvedDelta.baseCommit;
    expect(commit).toBe('176e5b6a6caf97ff9c9bdbefddb94674beef7826');
    expect(parity.approvedDelta.previousBaseline).toBe('current-public-baseline.v24.json');
    expect(parity.approvedDelta.previousSha256).toBe(installationExports.sha256);
    const paths = publicFilesAt(commit);
    expect(publicChangesAt(installationExports.approvedDelta.baseCommit, commit)).toEqual(
      installationExports.approvedDelta.changedPublicSources
    );
    expect(paths.length).toBe(installationExports.fileCount);
    expect(fingerprint(paths, path => execFileSync('git', ['show', `${commit}:${path}`]))).toBe(
      installationExports.sha256
    );
  }, 30_000);

  it('preserves the pre-unification contract and its historical filter', () => {
    const commit = unified.approvedDelta.baseCommit;
    const paths = publicFilesAt(commit);
    const base = parity.approvedDelta.baseCommit;
    const prior = publicFilesAt(base);
    const changed = paths.filter(
      path =>
        !prior.includes(path) ||
        !execFileSync('git', ['show', `${commit}:${path}`]).equals(
          execFileSync('git', ['show', `${base}:${path}`])
        )
    );
    expect([...changed, ...prior.filter(path => !paths.includes(path))].sort()).toEqual(
      parity.approvedDelta.changedPublicSources
    );
    expect(prior.filter(path => !paths.includes(path))).toEqual([]);
    expect(paths.length).toBe(parity.fileCount);
    expect(fingerprint(paths, path => execFileSync('git', ['show', `${commit}:${path}`]))).toBe(
      parity.sha256
    );
  }, 30_000);

  it('preserves the exact v26 shared renderer baseline', () => {
    const commit = held.approvedDelta.baseCommit;
    expect(commit).toBe('08533d1cbcb9cca9d09c9082d39b2c54ce765dd5');
    const paths = publicFilesAt(commit, shippedPath);
    expect(unified.approvedDelta.previousSha256).toBe(parity.sha256);
    const base = unified.approvedDelta.baseCommit;
    const prior = publicFilesAt(base);
    const changed = paths.filter(
      path =>
        !prior.includes(path) ||
        !execFileSync('git', ['show', commit + ':' + path]).equals(
          execFileSync('git', ['show', `${base}:${path}`])
        )
    );
    expect([...changed, ...prior.filter(path => !paths.includes(path))].sort()).toEqual(
      unified.approvedDelta.changedPublicSources
    );
    expect(prior.filter(path => !paths.includes(path))).toEqual([]);
    expect(paths.length).toBe(unified.fileCount);
    expect(fingerprint(paths, path => execFileSync('git', ['show', commit + ':' + path]))).toBe(
      unified.sha256
    );
  }, 30_000);

  it('preserves the exact v27 held report baseline', () => {
    const commit = notices.approvedDelta.baseCommit;
    expect(commit).toBe('ddded006c8ea822242a4f3607c01081facb82df6');
    expect(held.approvedDelta.previousSha256).toBe(unified.sha256);
    const paths = publicFilesAt(commit, shippedPath);
    expect(publicChangesAt(held.approvedDelta.baseCommit, commit, shippedPath)).toEqual(
      held.approvedDelta.changedPublicSources
    );
    expect(paths.length).toBe(held.fileCount);
    expect(fingerprint(paths, path => execFileSync('git', ['show', `${commit}:${path}`]))).toBe(
      held.sha256
    );
  }, 30_000);

  it('limits the latest change to its declared public source delta', () => {
    const paths = publicFiles();
    expect(notices.approvedDelta.previousSha256).toBe(held.sha256);
    const base = notices.approvedDelta.baseCommit;
    const prior = publicFilesAt(base, shippedPath);
    const changed = paths.filter(
      path =>
        !prior.includes(path) ||
        !readFileSync(path).equals(execFileSync('git', ['show', `${base}:${path}`]))
    );
    expect([...changed, ...prior.filter(path => !paths.includes(path))].sort()).toEqual(
      notices.approvedDelta.changedPublicSources
    );
    expect(prior.filter(path => !paths.includes(path))).toEqual([]);
    expect(paths.length).toBe(notices.fileCount);
    expect(fingerprint(paths, readFileSync)).toBe(notices.sha256);
  }, 30_000);

  it.each([
    'src/index.ts',
    'src/widget/managed/transport.ts',
    'src/widget/managed/receipt.ts',
    'src/widget/managed/rich-transport.ts',
    'src/widget/managed/report.ts',
    'src/widget/managed/held.ts',
    'src/widget/managed/session.ts',
    'src/widget/managed/index.ts',
    'src/widget/classic-delivery.ts',
    'src/lib/evidence.ts',
    'wrangler.toml',
    'scripts/build-widget.js',
    'src/widget/locales/zh-CN.ts',
    'src/widget/index.ts',
    'src/widget/ui.ts',
    'src/widget/capture-flow.ts',
    'src/widget/area-capture-scroll.ts',
    'src/widget/i18n.ts',
    'src/widget/locale.ts',
    'src/widget/locales/cs.ts',
    'src/widget/locales/de-informal.ts',
    'src/widget/locales/en.ts',
    'src/widget/locales/shared-feedback.ts',
  ])('detects a public boundary mutation in %s', target => {
    const hash = fingerprint(publicFiles(), path => {
      const bytes = readFileSync(path);
      return path === target ? Buffer.concat([bytes, Buffer.from('\nMANAGED_MUTATION')]) : bytes;
    });
    expect(hash).not.toBe(notices.sha256);
  });
});
