# Contributing

## Development Setup

Use a current Node.js 22 release. If you use nvm, run `nvm install` and
`nvm use` from the checkout to select the version in [.nvmrc](.nvmrc).

```bash
git clone https://github.com/bugdrophq/bugdrop
cd bugdrop
npm ci
npm run hooks:install
npm run hooks:status
npx playwright install chromium
```

On Linux, use `make install-playwright` to install Chromium and its system dependencies.

To try the widget locally, run `npm run build:widget` and `make dev`, then
open <http://bugdrop.localhost:8787/test/?localQa=1>. This mode stores
submissions in your browser. To test real GitHub Issue creation, configure a
test GitHub App and repository using the [self-hosting guide](SELF_HOSTING.md),
then open `/test/` with the QA flag omitted.

## Native Git hooks

Setup is explicit. Installing dependencies leaves Git configuration alone.
Use Node 22 and npm on the PATH of your shell or GUI Git client. From the
checkout root run `npm ci`, `npm run hooks:install` and `npm run hooks:status`.
Look for **BugDrop native hooks active**. CI runs its own checks without
installing hooks.

- Before commit, Git checks staged whitespace and conflict markers. ESLint
  checks staged TypeScript and Prettier checks supported staged files using
  the index snapshot. Fix and stage errors yourself. The hooks do not edit
  the index. Commit messages must follow the conventional rules in
  `commitlint.config.cjs`.
- Before push, Git checks each distinct outgoing branch tip in a disposable
  checkout with history. It installs the locked dependencies offline with
  lifecycle scripts disabled, then runs the type checks, Vitest and
  `npm run verify:unused`. Tag and deletion updates are skipped. For an
  offline cache miss, run `npm ci` on the outgoing revision. Keep full Git
  history for compatibility tests. The hook needs no remote tracking branch.

### Switching from Husky

Run the setup above in each migrated checkout. It recognizes the old
`.husky/_` setting. An independent clone uses repository-local config
unless worktree configuration is enabled. Linked worktrees require
`extensions.worktreeConfig` and use their own settings. If setup refuses
shared settings or a custom hook, inspect
`git config --show-origin --get-all core.hooksPath` and any existing Git
hooks. Keep custom hooks intact and use an independent clone if needed.
Setup never enables shared extensions. Check status again after switching
branches, especially when an older branch lacks the native hook files.

Use `npm run hooks:uninstall` to restore the former setting in the same
scope. A restored Husky path is inactive on migrated branches. Uninstall
before returning to a legacy checkout, then use that checkout's setup.
Hook scripts run from the current checkout. Only enable them in trusted
working copies.

## Running Tests

- Run `npm run validate` for lint, formatting, type checking, both Knip scans, and Vitest.
- Run `make check` for changes to dependencies, CI, or release tooling.
- Run `make test-e2e` for local Chromium tests. Playwright builds the widget
  and starts its own server on port 8787. Stop any manually started server
  first so the tests use the current checkout.
- Use `make ci` to run the local checks, builds, and Chromium suite together.
  GitHub Actions also runs additional browser projects and the merge-queue
  preview checks.

Start new behavior with a test that fails for the expected reason. For examples,
see the [Vitest capture flow tests](test/captureFlow.test.ts) and the
[Playwright compatibility tests](e2e/default-flow-compatibility.spec.ts).
The browser tests open the real widget and intercept its API requests so they
can assert both the visible outcome and the submitted data without creating
a GitHub Issue.

### Managed widget parity

The Widget repository owns the shared Chromium tests. Both repositories run
`npm run test:widget:managed` from this checkout with `BUGDROP_MANAGED_SDK_ROOT`
pointing to a built SDK checkout. The test consumer installs the packed browser
SDK. The direct managed script tag and that SDK each load the same SHA-256-addressed
widget build and run the same presentation, accessibility, and delivery scenarios.
Delivery requests are intercepted in the browser. The classic self-hosted script
continues to use its existing compatibility suites.

The `bugdrop` package declarations describe classic `data-repo` installs.
Classic pages can call `window.BugDrop.registerFlow` and `registerVariant`
after checking that the widget is present. SDK clients should use the
controller returned by their SDK entry. A direct V1 tag has only the seven
lifecycle and presentation methods. Loading identical bytes does not add
registration support to a V1 handshake.

The direct managed tag accepts `data-locale`. Without it, the managed tag and
packed SDK use the host page's `<html lang>`. Managed supports Czech and falls
back to English. The pinned SDKs do not require a locale option.

`npm run build:widget` builds the single browser entry at `public/widget.js`.
The parity fixture computes the digest from those bytes, serves them at an
isolated checksum-addressed URL, and verifies the browser response. The SDK
consumer in `dist/managed-widget/` is a test harness. Run `npm run test:parity`
to compare both published SDK entries with their original hosted default and
an explicit local candidate override. This check reads the public registry and
the pinned script. It sends no reports. Local builds never change a hosted pin.

Widget CI tests changes against a pinned SDK revision. SDK CI tests changes
against a pinned Widget revision. Update those pins through reviewed PRs when
qualifying a new counterpart. Widget CI also exercises the previous supported
SDK with presentation disabled for that older package.

### Reciprocal checks and independent releases

Use a clean checkout before any development build, with Node 22.22.3,
npm 11.19.1 and Playwright Chromium, WebKit and Firefox installed. Run
`node scripts/parity/reciprocal.mjs /absolute/sdk /absolute/new-output`
with a disposable checkout of the exact public SDK revision from CI. The
runner installs and builds that SDK, checks the actual tarball and compiled
pin, and exercises both packed entries with the same Widget-owned journeys
as the direct tag. It checks settled rich form pixels separately from the
intermediate screenshots. Synthetic media tests compare browser transport
bytes only. They do not establish that an upload service accepts the media.

Keep the SDK checkout, tarball and released defaults fixed for Widget-only work.
Review the canonical release-mode digest in `scripts/parity/reciprocal.mjs`
alongside any intentional product change. A mismatch blocks CI. The SDK's
independent qualification runner retains its own historic Widget and test
hashes. Neither check selects a new hosted default. Classify new public surface
in the parity inventory with an owner, compatibility rationale and positive and
negative tests. Widget owns the pending rich handshake and registration cases
until separate SDK adoption. Published V1 clients keep their seven methods,
explicit show and unsent drafts. Classic keeps close cancellation and launcher
policy. Rich requires explicit authorization and consent, omits classic device
metadata and identity, and returns a receipt in place of an Issue link.
Conditional screens work. Conditional Issue sections remain unsupported on
both paths. Keep integrations requiring them on their existing pins.

The release workflow requires a full successful queue run for the exact
target, including both preview paths, independent Issue readback and cleanup.
It binds the classic record to that observation, the dispatch attempt, the
plan and the actual release bytes. Dry runs verify the same record without
authorizing a deployment. Missing, expired (24 hours), ambiguous or mismatched
evidence blocks promotion. Preserve rollback and requalify before proceeding.
This gate requires no SDK publication or signing key.

### Exercising the candidate rich contract

Run `npm run test:parity:paired -- /path/to/widget.js /path/to/screenshots`
with one locally built release artifact. Both modes load those bytes in isolated
browsers. Requests go to recording substitutes with synthetic data. The runner
also exports `paired(path, out, loader)` for an integration fixture supplying
the same host controls. Released packages keep their existing V1 handshake and
default URL. The paired rich fixture emulates a future loader.

Contract 2 requires a UUID application ID, the existing binding provider and a
separate `data-session-provider` callback. The initiating loader must acknowledge
the cancelable `bugdrop:rich-ready` event on its own script synchronously with
`preventDefault()` for detail `rich-v1`. Check the presentation acknowledgment
separately when passing presentation options. The synchronous host callback
returns null until the signed-in user explicitly consents to reporting. It then
returns `{ reportConsent: true, signal }` with the same live AbortSignal for that
session. Abort on sign-out, account changes, consent withdrawal or teardown.
The Widget checks the session and requests fresh policy before opening a form
and before collecting evidence. Hidden pages discard the draft. Reopen with
fresh consent and policy. Files, screenshots and console capture require
separate user choices. Console capture includes only strings logged while
enabled. String calls with multiple arguments or unsupported control characters
are replaced with a redaction. Synchronous consent checks are excluded.
Automatic and native screen sharing, identity mapping, prefilled
evidence, client-selected IDs and Issue links are unavailable in this profile.

Use the scoped types in `src/widget/managed/rich-api.ts` for this handshake.
Inline reset is ignored while submitting or after unmount. Otherwise it starts
a fresh session without the original answers or context. Await the new `ready`
promise before interaction. A rich result is an opaque receipt or a generic failure. An
unresolved send blocks replacement submissions, including across reloads.
There is no automatic retry, protocol fallback or hosted enablement.

### Checking unused code

Run `npm run knip` for the full project and `npm run knip:production` for
runtime reachability. Both raw commands exit nonzero on findings. Use
`npm run --silent knip:report -- production` (or `standard`) for JSON with
the scanner version, processed count, reachable sources and individual findings.
The reporter exits unsuccessfully on scan or coverage errors. Run
`npm run test:knip` to exercise both graphs and the failure controls.

The production profile includes the public Worker, the widget and its V1 adapter, package
declarations and managed staging Worker manifests. The latter exercise runtime
code including PostgreSQL, even though they are separate from the public service.
Keep the explicit Worker and declaration entries marked with `!` for production
even when standard Knip suggests removing them. Tools, local harness entry
points and test consumers belong to standard analysis. Production still follows
imports into shared local modules. Check the caller before removing an export
that only tests import.

Run `npm run build:managed:v2` to build the private Node-compatible ESM
library in `dist/private/managed-v2/`. The outcomes entry supports current
selection, peer envelope signing, scoped receipt handling and pending outcome
consumption. The admission entry supports catalog digests, admission,
verification, pending work and the shared storage alarm. It requires the
existing authority host's storage schema, including its `revocation` table.
Keep both ESM entries with their shared chunks. Each has a production Knip root.
The build installs no route, peer, credentials or database connection.
Keep this library outside
the public Worker, widget and npm package. Run the opt-in tests with
`npx vitest run test/managed/opt-in`.

Run `npm run verify:unused` to enforce **zero findings in each mode**.
It runs in `npm run validate`, `make check` and the native push hook.
Local runs check your working tree. The hook checks outgoing commits.
CI checks the exact PR head or queue candidate and validates the event
history. No finding carries over from the base, even if it already exists
on main. Keep the locked dependencies current with `npm ci`.

Each mode cross-checks the coverage report against the raw CLI. A failed
or incomplete scan, missing required root or suppression file blocks the
check. The two standard configuration hints for the public Worker and
declarations are expected. Keep their production markers. When changing
the scanner version, configuration or reporter, review both graphs and
the failure controls before updating the policy pins in
`scripts/knip-gate.mjs`.

## Pull Request Guidelines

- Work on a feature branch. If you lack push access, use a fork.
- Keep the PR focused and use conventional commits.
- Describe the user-visible change, link the issue, and note any compatibility
  impact. Update user-facing docs when behavior changes.
- Record the checks you ran, the results, and any verification gaps. Name the
  tested commit and browser or environment where they matter.

See [AGENTS.md](AGENTS.md) for the repository's review, merge, and release gates.

### Production heartbeat recovery after merging

- For each merge to `main`, review the exact new SHA against the watchdog's
  approved pin, including workflow, admission, and resolved dependency changes.
- If the revision is approved, update the watchdog pin and verify the live
  recovery gates. Keep four-hour scheduling enabled. A fresh scheduled
  heartbeat can coexist with a blocked automatic recovery gate.

## Code Style

- Regenerate `package-lock.json` with npm when changing dependencies.
- TypeScript strict mode
- No unused exports (enforced by knip)
- Prefer explicit types over inference for function signatures

## Project Structure

```
src/
├── index.ts           # Worker entry point
├── routes/api.ts      # API endpoints
├── lib/github.ts      # GitHub API client
└── widget/            # Client-side widget
    ├── index.ts       # Widget entry
    ├── ui.ts          # UI components + theming
    ├── screenshot.ts  # Screen capture
    └── annotator.ts   # Drawing tools
```

## Questions?

Open an issue or start a discussion.
