import type { SubmissionResult } from './variants/public-types';
type Source = 'flow' | 'variant';

export function postFeedback(
  apiUrl: string,
  headers: Record<string, string>,
  payload: Record<string, unknown>
): Promise<Response> {
  return fetch(`${apiUrl}/feedback`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
}

export function readIssueResult(
  source: Source,
  repo: string,
  response: Response,
  result: Record<string, unknown>
): SubmissionResult {
  if (!response.ok || result.success !== true) {
    throw new Error(typeof result.error === 'string' ? result.error : 'Failed to submit feedback');
  }
  if (
    !Number.isInteger(result.issueNumber) ||
    (result.issueNumber as number) <= 0 ||
    typeof result.issueUrl !== 'string' ||
    !isCanonicalIssueUrl(result.issueUrl, repo, result.issueNumber as number, source) ||
    typeof result.isPublic !== 'boolean'
  ) {
    throw new Error('BugDrop received an invalid Issue result');
  }
  return {
    issueNumber: result.issueNumber as number,
    issueUrl: result.issueUrl,
    isPublic: result.isPublic,
    ...(Array.isArray(result.labelMappingWarnings) &&
    result.labelMappingWarnings.every(value => typeof value === 'string')
      ? { labelMappingWarnings: result.labelMappingWarnings as string[] }
      : {}),
  };
}

function isCanonicalIssueUrl(
  url: string,
  repo: string,
  issueNumber: number,
  source: Source
): boolean {
  try {
    const parsed = new URL(url);
    return (
      (source === 'flow'
        ? parsed.origin === 'https://github.com'
        : parsed.protocol === 'https:' && parsed.hostname === 'github.com') &&
      parsed.pathname.toLowerCase() === `/${repo}/issues/${issueNumber}`.toLowerCase() &&
      !parsed.search &&
      !parsed.hash
    );
  } catch {
    return false;
  }
}
