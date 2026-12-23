import { postFeedback, readIssueResult } from '../classic-delivery';
import { getAuthHeaders, type BugDropAuthTokenProvider } from '../auth-token';
import { getConsoleLogSnapshot } from '../console-logs';
import { getDomNodeCount, isFullPageDisabled } from '../screenshot';
import type { SubmissionResult } from '../variants/public-types';
import type { CaptureEvidence } from './runtime';
import type { FlowConfig, FlowScalar } from './public-types';
import { compileFlowIssueDraft } from './issue-draft';

export interface FlowTransportConfig {
  repo: string;
  apiUrl: string;
  authTokenProvider?: BugDropAuthTokenProvider;
  categoryLabels?: Partial<Record<'bug' | 'feature' | 'question', string | string[]>>;
  appVersion?: string;
}

export async function submitFlow(
  transport: FlowTransportConfig,
  config: Readonly<FlowConfig>,
  answers: Readonly<Record<string, unknown>>,
  context: Readonly<Record<string, FlowScalar>>,
  capture: CaptureEvidence | null
): Promise<SubmissionResult> {
  const issue = compileFlowIssueDraft(config, answers, context);
  const attachmentsPath = config.evidence?.attachments;
  const logsPath = config.evidence?.sendConsoleLogs;
  const namePath = config.evidence?.submitter?.name;
  const emailPath = config.evidence?.submitter?.email;
  const submitter =
    namePath || emailPath
      ? { name: readString(answers[namePath ?? '']), email: readString(answers[emailPath ?? '']) }
      : undefined;
  const headers = {
    'Content-Type': 'application/json',
    ...(await getAuthHeaders(transport.authTokenProvider)),
  };
  const report = {
    repo: transport.repo,
    title: issue.title,
    description: issue.description,
    category: issue.category,
    categoryLabels: transport.categoryLabels,
    screenshot: capture?.screenshot ?? null,
    attachments: attachmentsPath ? (answers[attachmentsPath] ?? []) : [],
    consoleLogs: logsPath && answers[logsPath] === true ? getConsoleLogSnapshot() : undefined,
    submitter: submitter && (submitter.name || submitter.email) ? submitter : undefined,
    metadata: collectMetadata(capture, transport.appVersion),
  };
  const response = await postFeedback(transport.apiUrl, headers, report);
  if (response.status === 429) throw new Error('Too many submissions. Please try again later.');
  const result = (await response.json()) as Record<string, unknown>;
  return readIssueResult('flow', transport.repo, response, result);
}
function collectMetadata(capture: CaptureEvidence | null, appVersion?: string) {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  return {
    url: url.toString(),
    userAgent: navigator.userAgent,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    timestamp: new Date().toISOString(),
    appVersion,
    elementSelector: capture?.elementSelector ?? null,
    fullElementSelector: capture?.fullElementSelector ?? null,
    domNodeCount: getDomNodeCount(),
    fullPageDisabled: isFullPageDisabled(),
    devicePixelRatio: window.devicePixelRatio,
    language: navigator.language,
  };
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
