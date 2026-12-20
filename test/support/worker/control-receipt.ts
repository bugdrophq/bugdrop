import { Buffer } from 'node:buffer';
import {
  json,
  readBounded,
  record,
  reject,
  utf8,
  verifyHmac,
} from '../../../src/managed/local/protocol';
import {
  matches,
  selector,
  type ControlReceipt,
  type ControlSelector,
} from '../../../src/managed/staging/control-receipt';

const receiptMessage = (raw: Uint8Array): Uint8Array =>
  Buffer.concat([utf8('bugdrop:staging:control-receipt:v1\n'), raw]);

/** Publisher conformance check. HTTP success alone cannot acknowledge a write. */
export async function verifyReceipt(
  response: Response,
  key: string,
  expected: ControlSelector
): Promise<ControlReceipt> {
  if (response.status !== 200) reject();
  const raw = await readBounded(response, 2048);
  if (
    !(await verifyHmac(
      key,
      receiptMessage(raw),
      response.headers.get('X-BugDrop-Control-Receipt-Signature') ?? ''
    ))
  )
    reject();
  const value = record(json(raw));
  if (value.accepted !== true) reject();
  const { accepted: _, ...rest } = value;
  const parsed = { ...selector(rest, expected.applicationId), accepted: true as const };
  if (!matches(parsed, selector(expected, expected.applicationId))) reject();
  return parsed;
}
