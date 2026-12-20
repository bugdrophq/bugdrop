import { createHmac } from 'node:crypto';
import type { verifyBugDropAuthToken } from '../../../src/lib/authToken';

export async function createBugDropAuthTokenForTest(
  payload: Awaited<ReturnType<typeof verifyBugDropAuthToken>>,
  secret: string
): Promise<string> {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signed = `bd1.${encoded}`;
  const signature = createHmac('sha256', secret).update(signed).digest('base64url');
  return `${signed}.${signature}`;
}
