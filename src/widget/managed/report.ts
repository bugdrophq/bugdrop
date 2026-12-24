import { redactAuthorizationHeader } from '../console-authorization';
import { sanitizeAttachmentFilename } from '../../lib/attachment-filename';
import { redactConsoleLogMessage } from '../console-log-redaction';

export const capabilities = {
  manifestLimit: 65536,
  contentLimit: 524288,
  fileLimit: 5242880,
  maxAttachments: 5,
  screenshot: 'image/png',
  mediaTypes: [
    'image/png',
    'image/jpeg',
    'image/gif',
    'image/webp',
    'application/pdf',
    'video/mp4',
    'video/webm',
    'video/quicktime',
  ],
  console: true,
};

interface Identity {
  applicationId: string;
  origin: string;
  submissionId: string;
  policyRevision: number;
}
interface Attachment {
  name: string;
  type: string;
  size: number;
  dataUrl: string;
}
export interface Report {
  title: string;
  appVersion?: string;
  sections: { label: string; text: string }[];
  logs?: string[];
  screenshot?: string | null;
  attachments?: Attachment[];
}

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid report');
}

// Project host console text and compiled display strings onto the wire alphabet.
// The encoder still rejects noncanonical values presented to it directly.
export function printable(value: string, lines = true) {
  return value.replace(/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/gu, c =>
    /[\t\n\r]/.test(c) ? (lines ? c : ' ') : ''
  );
}

function checkText(value: string, limit: number, lines = false) {
  check(value.trim() && value.length <= limit && printable(value, lines) === value);
}

// A first pass may mask just an authorization scheme. If anything was
// masked, keep only complete placeholders with optional field labels.
// A stable second pass alone cannot rule out a remaining credential.
export function redactRichLog(value: string) {
  const text = redactConsoleLogMessage(redactAuthorizationHeader(value));
  const marker = '[redacted]';
  if (!text.includes(marker)) return text;
  const labels = text.split(marker);
  if (labels.pop()?.trim()) return marker;
  return labels.every(label => /^(?:[a-z_-]+\s*[:=]|Bearer)?$/i.test(label.trim())) ? text : marker;
}

export function validField(value: string, limit: number, lines = false) {
  try {
    checkText(value, limit, lines);
    return true;
  } catch {
    return false;
  }
}

function media(url: string, type: string) {
  const prefix = 'data:' + type + ';base64,';
  check(
    capabilities.mediaTypes.includes(type) &&
      url.startsWith(prefix) &&
      url.length - prefix.length <= 4 * Math.ceil(capabilities.fileLimit / 3)
  );
  const binary = atob(url.slice(prefix.length));
  check(binary.length && binary.length <= capabilities.fileLimit);
  // Copy the binary string directly to avoid a callback for every byte.
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function digest(bytes: Uint8Array<ArrayBuffer>) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return btoa(String.fromCharCode(...hash))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export async function encodeReport(identity: Identity, report: Report) {
  const { applicationId, origin, submissionId, policyRevision } = identity;
  const { title, appVersion = null, sections, logs = [], screenshot, attachments = [] } = report;
  checkText(title, 256);
  if (appVersion !== null) checkText(appVersion, 128);
  check(
    sections.length > 0 &&
      sections.length <= 100 &&
      attachments.length <= capabilities.maxAttachments
  );
  for (const { label, text } of sections) {
    checkText(label, 256);
    checkText(text, 65536, true);
  }
  check(logs.length <= 50 && logs.reduce((n, m) => n + m.length, 0) <= 12000);
  for (const message of logs) {
    checkText(message, 1000, true);
    check(redactRichLog(message) === message);
  }
  const encoder = new TextEncoder();
  const content = encoder.encode(
    JSON.stringify({ sections: sections.map(({ label, text }) => ({ label, text })), logs })
  );
  check(content.length <= capabilities.contentLimit);
  const data = [{ kind: 'content', name: '', type: 'application/json', bytes: content }];
  if (screenshot != null)
    data.push({
      kind: 'screenshot',
      name: 'screenshot.png',
      type: 'image/png',
      bytes: media(screenshot, 'image/png'),
    });
  for (const file of attachments) {
    const bytes = media(file.dataUrl, file.type);
    check(bytes.length === file.size);
    data.push({
      kind: 'attachment',
      name: sanitizeAttachmentFilename(file.name),
      type: file.type,
      bytes,
    });
  }
  const consent = {
    report: true,
    screenshot: screenshot != null,
    attachments: attachments.length > 0,
    console: report.logs !== undefined,
  };
  const parts = await Promise.all(
    data.map(async ({ kind, name, type, bytes }) => ({
      kind,
      name,
      type,
      length: bytes.length,
      digest: await digest(bytes),
    }))
  );
  const manifest = encoder.encode(
    JSON.stringify({
      format: 'rich-v1',
      applicationId,
      origin,
      submissionId,
      policyRevision,
      title,
      appVersion,
      consent,
      parts,
    })
  );
  check(manifest.length <= capabilities.manifestLimit);
  const prefix = new ArrayBuffer(4);
  new DataView(prefix).setUint32(0, manifest.length);
  const body = new Blob([prefix, manifest, ...data.map(part => part.bytes)], {
    type: 'application/vnd.bugdrop.rich-report.v1',
  });
  check(body.size <= 32047108);
  return { binding: Object.freeze({ submissionId, payloadDigest: await digest(manifest) }), body };
}
