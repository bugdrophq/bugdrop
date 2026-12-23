import assert from 'node:assert/strict';
import members from './members.json';
import { expect, it } from 'vitest';
import { widgetSurface, memberPaths, assertScenario } from '../../scripts/parity/surface.mjs';
import inventory from './surface.json';
import { canonicalFlowCoverage } from '../fixtures/flow-coverage';

const compatibility = 'classic v1.65.2 and this revision, managed v1, SDK 0.2.1, 0.2.2 and 0.3.0';
const managed = 'test/managed-widget-browser/entry-points.spec.ts#';
const defaults = 'e2e/default-flow-compatibility.spec.ts#';
const rules = [
  [
    'legacy',
    'Widget',
    'Classic discards dismissed drafts. Managed v1 retains unsent text',
    'draft-lifetime',
    'test/managed-widget-browser/interaction-baseline.spec.ts#${entryPoint} opens, closes, and handles an unsent draft',
    'test/managed-widget-browser/reload.spec.ts#lost response followed by cold reload blocks a replacement report',
  ],
  [
    'legacy',
    'Widget',
    'Classic validates up to five attachments independently of screenshot capture',
    'attachments',
    'test/api.test.ts#should upload selected files and include attachment links in issue body',
    'test/api.test.ts#should reject unsupported uploaded file types',
  ],
  [
    'legacy',
    'Widget',
    'Classic inline reset and unmount stay isolated from other reviews',
    'inline-reset inline-unmount',
    'e2e/variant-inline.spec.ts#submits an exact star-review draft only after explicit Submit and supports reset',
    'e2e/variant-inline.spec.ts#keeps two mounted reviews isolated and disposes only the requested instance',
  ],
  [
    'legacy',
    'Widget',
    'Only a stale capability response permits retry without app version',
    'variant-retry',
    'test/variantSubmission.test.ts#retries once without appVersion after a stale positive capability result',
    'test/variantSubmission.test.ts#does not retry an appVersion rejection from a non-validation response',
  ],
  [
    'legacy',
    'Widget',
    'Conditional screens clear abandoned credit. Section conditions are unsupported',
    'conditional-credit quote-permission',
    'test/flowPublicationPermission.test.ts#retries with the chosen permission and edited credit',
    'test/flowPublicationPermission.test.ts#Back to a lower rating clears abandoned credit and quote',
  ],
  [
    'legacy',
    'Widget',
    'Submission metadata requires a final action. Closing makes no choice',
    'reply-preference',
    'test/flowSubmitActions.test.ts#validates before attaching action metadata and retries the chosen action',
    'test/flowSubmitActions.test.ts#closing without choosing an action sends nothing',
  ],
  [
    'service policy',
    'Widget',
    'Classic Issue visibility depends on repository and script policy',
    'issue-link',
    defaults + 'pairs issue-link policy ${policy.query}',
    'e2e/widget.spec.ts#rejects failed and noncanonical structured submission responses',
  ],
  [
    'shared',
    'Widget',
    'Keyboard focus and validation must survive host dialogs',
    'focus-trap keyboard',
    managed + 'dialog is keyboard reachable and restores focus on close',
    'e2e/variant-modal.spec.ts#focuses errors, traps focus, restores focus/scroll, and closes on Escape',
  ],

  [
    'shared',
    'Widget',
    'Both tags signal readiness and expose synchronous controls',
    'public-api managed/ui close hide isButtonVisible isOpen open setTheme show bugdrop:ready button position theme',
    'e2e/theme.spec.ts#setTheme("dark") adds bd-dark to the root',
    'e2e/theme.spec.ts#setTheme("blue") warns and does not change the class',
  ],
  [
    'shared',
    'Widget',
    'Page language selects supported translations with English fallback',
    'locale',
    'e2e/locale.spec.ts#html lang selects Czech when data-locale is absent',
    'e2e/locale.spec.ts#unsupported locale falls back to English and warns',
  ],
  [
    'legacy',
    'Widget',
    'Classic trigger styling, drag, dismissal and welcome persist independently',
    'bg borderColor borderWidth buttonDismissible buttonStyle color dismissDuration font formality icon label radius shadow showRestore text welcome',
    'e2e/widget.spec.ts#dragging the feedback button persists after reload',
    'e2e/widget.spec.ts#hidden feedback button keeps saved position across viewport resize',
  ],
  [
    'legacy',
    'Widget',
    'Only classic registers custom flows, including conditional consent, quotes, transitions, evidence and submit actions',
    'flows/public-types registerFlow',
    'test/flowCoverageMatrix.test.ts#gives every supported primitive and state exactly one primary proof owner',
    'test/flowConfig.test.ts#rejects unknown screen transition strategies and properties',
  ],
  [
    'legacy',
    'Widget',
    'Only classic exposes modal, mounted and headless variant handles and Issue outcomes',
    'variants/public-types registerVariant',
    'e2e/variant-modal.spec.ts#creates the exact draft only after explicit Submit and settles submitted',
    'e2e/variant-inline.spec.ts#focuses invalid rating, supports keyboard selection, and never submits on selection',
  ],
  [
    'legacy',
    'Widget',
    'Classic captures, annotates and masks screenshots. The v1 managed envelope is text only',
    'redaction screenshot screenshotScale elementContextMaxArea',
    defaults + 'area capture reports redaction and annotation Undo restores its baseline',
    defaults + 'automatic capture failure offers only skip and submits without a screenshot',
  ],
  [
    'service policy',
    'Widget',
    'Identity fields require explicit classic configuration. Host defaults remain editable',
    'prefill prefillProvider requireEmail requireName showEmail showName',
    'e2e/widget-prefill.spec.ts#built-in reporter edits stop at the Worker identity limits',
    'e2e/widget-prefill.spec.ts#clearing a prefilled email omits it from the actual feedback request',
  ],
  [
    'service policy',
    'Widget',
    'Classic checks reporter consent for console data on each draft',
    'sendConsoleLogs',
    'e2e/widget.spec.ts#checked console logs option submits captured browser logs',
    'e2e/widget.spec.ts#console logs checkbox is unchecked by default',
  ],
  [
    'service policy',
    'Widget',
    'Classic sends a repository and optional labels. Managed selects destinations server-side',
    'repo apiUrl categoryLabels',
    'test/api.test.ts#should honor client-provided category labels when ALLOW_CLIENT_CATEGORY_LABELS=true',
    'test/api.test.ts#should ignore client-provided category labels unless explicitly enabled',
  ],
  [
    'service policy',
    'Widget',
    'Classic authorization is configurable. Managed requires a bound provider',
    'auth-token authTokenProvider',
    'test/api.test.ts#should create issue with a valid bearer token when token auth is configured',
    'test/api.test.ts#should reject feedback without a bearer token when token auth is configured',
  ],
  [
    'service policy',
    'Widget',
    'Only classic returns Issue links and probes Worker app version support',
    'appVersion showIssueLink',
    'test/variantSubmission.test.ts#sends the exact URL, method, headers, authentication, payload, and redacted metadata',
    'test/variantSubmission.test.ts#omits appVersion for an older Worker and detects an upgrade on the next submission',
  ],
  [
    'service policy',
    'Managed',
    'V1 binds text and keeps ambiguous results separate from confirmed receipts',
    'managed/protocol applicationId contractVersion',
    managed + 'lost response retries one frozen submission',
    managed + 'verifier-only success cannot become a delivered confirmation',
  ],
  [
    'integration-only',
    'SDK',
    'Root and opt-in wrap the seven controls asynchronously. Only 0.3.0 also exports server modules',
    'sdk root optIn sdkVersion',
    managed + 'slow authorization leaves time to confirm the first delivery',
    managed + 'a rejected expired token can be replaced without losing the report',
  ],
  [
    'integration-only',
    'SDK',
    'Accent requires an acknowledgment from the initiating script',
    'managed/presentation-types presentation bugdrop:presentation-ready',
    'test/managed-widget-browser/presentation.spec.ts#build only mounts valid presentation after a script-scoped acknowledgment',
    'test/managed-widget-browser/presentation.spec.ts#a classic repository cannot be smuggled through managed presentation',
  ],
].map(([classification, owner, reason, items, positive, negative]) => ({
  classification,
  owner,
  reason,
  items: items.split(' '),
  positive,
  negative,
  compatibility,
}));

const { methods, sdk, interactions, ...widget } = inventory;
function check(observed: typeof widget, rows = rules) {
  assert.deepEqual(observed, widget);
  const required = new Set([
    ...Object.keys(observed).filter(key => key !== 'classic' && key !== 'managed'),
    ...observed.classic.attributes,
    ...observed.managed.attributes,
    ...observed.classic.events,
    ...observed.managed.events,
    ...methods.classic,
    ...methods.shared,
    ...interactions,
    'sdk',
    'root',
    'optIn',
  ]);
  const groups = { ...observed, sdk: sdk.types };
  const actual = Object.fromEntries(
    Object.entries(groups)
      .filter(([, entries]) => Array.isArray(entries))
      .map(([key, entries]) => [key, memberPaths(entries)])
  );
  assert.deepEqual(actual, members);
  const covered = rows.flatMap(row => row.items);
  assert.deepEqual(covered.sort(), [...required].sort());
  for (const row of rows) {
    assert(
      row.classification &&
        row.owner &&
        row.reason &&
        row.compatibility &&
        row.positive !== row.negative
    );
    for (const proof of [row.positive, row.negative]) {
      const [path, title] = proof.split('#');
      assertScenario(path, title);
    }
  }
}
it('classifies every signature, attribute, event and interaction family', () => {
  check(widgetSurface());
  expect(methods.shared).toHaveLength(7);
  expect(sdk.types.length).toBeGreaterThan(0);
  expect(
    canonicalFlowCoverage
      .filter(row => row.gapStatus !== 'covered')
      .map(row => row.primitiveOrState)
  ).toEqual(['unsupported.multi-select']);
});
it('fails on drift, an excluded registration or an unclassified new option', () => {
  const changed = structuredClone(widget);
  changed['flows/public-types'][0] += 'changed';
  expect(() => check(changed)).toThrow();
  expect(() =>
    check(
      widget,
      rules.filter(row => !row.items.includes('registerFlow'))
    )
  ).toThrow();
  const extended = structuredClone(widget);
  extended.classic.attributes.push('newFeature');
  expect(() => check(extended)).toThrow();
  expect(() =>
    check(
      widget,
      rules.map(row => ({ ...row, negative: 'e2e/theme.spec.ts#excluded' }))
    )
  ).toThrow();
});
