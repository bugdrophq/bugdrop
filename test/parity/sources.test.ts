import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { validateAttachments, validateScreenshotDataUrl } from '../../src/lib/evidence';
import { sanitizeAttachmentFilename } from '../../src/lib/attachment-filename';
import {
  formatMarkdownCodeSpan,
  formatFencedBlock,
  escapeMarkdownLiteral,
  formatMarkdownTableCodeSpan,
} from '../../src/lib/markdown';
import {
  redactConsoleLogMessage,
  MAX_CONSOLE_LOG_ENTRIES,
  MAX_CONSOLE_LOG_MESSAGE_CHARS,
  MAX_CONSOLE_LOG_BODY_CHARS,
} from '../../src/widget/console-log-redaction';
import manifest from './sources.json';

it('pins the four import-free sources relative to the consuming commit', () => {
  expect(Object.keys(manifest.files)).toHaveLength(4);
  for (const [file, digest] of Object.entries(manifest.files)) {
    const source = readFileSync(file);
    expect(createHash('sha256').update(source).digest('hex')).toBe(digest);
    expect(source.toString()).not.toMatch(/\b(import|require|fetch|window|document)\b/);
  }
});
it('preserves classic filename and Markdown token rules', () => {
  expect(sanitizeAttachmentFilename(' folder/a b.pdf ')).toBe('folder-a-b.pdf');
  expect(sanitizeAttachmentFilename(' / ')).toBe('upload');
  expect(sanitizeAttachmentFilename('x'.repeat(81))).toHaveLength(80);
  expect(formatMarkdownTableCodeSpan('a|b')).toBe('`a\\|b`');
  expect(formatMarkdownCodeSpan('a`b')).toBe('`` a`b ``');
  expect(escapeMarkdownLiteral('[a]*')).toBe('\\[a\\]\\*');
  expect(formatFencedBlock('```')).toBe('````\n```\n````');
  expect(redactConsoleLogMessage('token=example Bearer abc')).toBe(
    'token=[redacted] Bearer [redacted]'
  );
  expect([
    MAX_CONSOLE_LOG_ENTRIES,
    MAX_CONSOLE_LOG_MESSAGE_CHARS,
    MAX_CONSOLE_LOG_BODY_CHARS,
  ]).toEqual([50, 1000, 12000]);
});
it('checks classic envelopes and limits without claiming full file validation', () => {
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  expect(validateScreenshotDataUrl(png, 1)).toEqual({ valid: true });
  expect(validateScreenshotDataUrl('data:image/png;base64,YQ==', 1)).toMatchObject({
    code: 'INVALID_SCREENSHOT',
  });
  expect(validateScreenshotDataUrl(png, 0)).toMatchObject({ code: 'SCREENSHOT_TOO_LARGE' });
  const attachment = (type: string) => ({
    name: 'file',
    size: 1,
    type,
    dataUrl: 'data:' + type + ';base64,YQ==',
  });
  for (const type of [
    'image/png',
    'image/jpeg',
    'image/gif',
    'image/webp',
    'application/pdf',
    'video/mp4',
    'video/webm',
    'video/quicktime',
  ]) {
    const file = attachment(type);
    expect(validateAttachments([file], 1)).toEqual({ valid: true });
    expect(validateAttachments([{ ...file, name: 'bad\nname' }], 1)).toMatchObject({
      code: 'INVALID_ATTACHMENT',
    });
    expect(validateAttachments([file], 0)).toMatchObject({ code: 'ATTACHMENT_TOO_LARGE' });
    expect(validateAttachments(Array(6).fill(file), 1)).toMatchObject({
      code: 'TOO_MANY_ATTACHMENTS',
    });
  }
  expect(validateAttachments([attachment('text/html')], 1)).toMatchObject({
    code: 'UNSUPPORTED_ATTACHMENT_TYPE',
  });
});
