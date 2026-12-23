const MAX_ATTACHMENTS = 5;
const ALLOWED_ATTACHMENT_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'application/pdf',
  'video/mp4',
  'video/webm',
  'video/quicktime',
]);
export type EvidenceError =
  | 'INVALID_SCREENSHOT'
  | 'SCREENSHOT_TOO_LARGE'
  | 'INVALID_ATTACHMENT'
  | 'TOO_MANY_ATTACHMENTS'
  | 'UNSUPPORTED_ATTACHMENT_TYPE'
  | 'ATTACHMENT_TOO_LARGE';
type ScreenshotValidationResult =
  { valid: true } | { valid: false; error: string; code: EvidenceError };
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function validateScreenshotDataUrl(
  dataUrl: string,
  maxSizeMB: number
): ScreenshotValidationResult {
  const match = dataUrl.match(/^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match) {
    return {
      valid: false,
      error: 'Invalid screenshot format. Expected a PNG data URL.',
      code: 'INVALID_SCREENSHOT',
    };
  }

  const base64 = match[1];
  if (!base64) {
    return {
      valid: false,
      error: 'Invalid screenshot format. Expected a PNG data URL.',
      code: 'INVALID_SCREENSHOT',
    };
  }

  const estimatedSizeBytes =
    Math.floor((base64.length * 3) / 4) -
    (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);
  const estimatedSizeMB = estimatedSizeBytes / (1024 * 1024);
  if (estimatedSizeMB > maxSizeMB) {
    return {
      valid: false,
      error: `Screenshot too large: ${estimatedSizeMB.toFixed(1)}MB exceeds ${maxSizeMB}MB limit`,
      code: 'SCREENSHOT_TOO_LARGE',
    };
  }

  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(base64);
  } catch {
    return {
      valid: false,
      error: 'Invalid screenshot format. Expected valid base64 PNG data.',
      code: 'INVALID_SCREENSHOT',
    };
  }

  if (!hasPngSignature(bytes)) {
    return {
      valid: false,
      error: 'Invalid screenshot format. Expected PNG image data.',
      code: 'INVALID_SCREENSHOT',
    };
  }

  return { valid: true };
}

export function validateAttachments(
  attachments: unknown,
  maxSizeMB: number
): ScreenshotValidationResult {
  if (attachments === undefined) return { valid: true };
  if (!Array.isArray(attachments)) {
    return {
      valid: false,
      error: 'Invalid upload format. Expected a list of files.',
      code: 'INVALID_ATTACHMENT',
    };
  }
  if (attachments.length > MAX_ATTACHMENTS) {
    return {
      valid: false,
      error: `Too many files. Upload up to ${MAX_ATTACHMENTS} files.`,
      code: 'TOO_MANY_ATTACHMENTS',
    };
  }

  for (const attachment of attachments) {
    const validation = validateAttachment(attachment, maxSizeMB);
    if (!validation.valid) return validation;
  }

  return { valid: true };
}

function validateAttachment(attachment: unknown, maxSizeMB: number): ScreenshotValidationResult {
  if (!isPlainObject(attachment)) {
    return {
      valid: false,
      error: 'Invalid upload format. Expected file details.',
      code: 'INVALID_ATTACHMENT',
    };
  }

  const name = attachment.name;
  const type = attachment.type;
  const size = attachment.size;
  const dataUrl = attachment.dataUrl;
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    hasControlChars(name) ||
    typeof type !== 'string' ||
    typeof dataUrl !== 'string' ||
    typeof size !== 'number' ||
    !Number.isFinite(size)
  ) {
    return {
      valid: false,
      error: 'Invalid upload format. Expected file name, type, and data.',
      code: 'INVALID_ATTACHMENT',
    };
  }

  if (!ALLOWED_ATTACHMENT_TYPES.has(type)) {
    return {
      valid: false,
      error: `Unsupported file type: ${type || 'unknown'}.`,
      code: 'UNSUPPORTED_ATTACHMENT_TYPE',
    };
  }

  const match = dataUrl.match(/^data:([^;,]+);base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match || match[1] !== type || !match[2]) {
    return {
      valid: false,
      error: 'Invalid upload format. Expected a matching file data URL.',
      code: 'INVALID_ATTACHMENT',
    };
  }

  const estimatedSizeBytes =
    Math.floor((match[2].length * 3) / 4) -
    (match[2].endsWith('==') ? 2 : match[2].endsWith('=') ? 1 : 0);
  const largerSizeBytes = Math.max(estimatedSizeBytes, size);
  const estimatedSizeMB = largerSizeBytes / (1024 * 1024);
  if (estimatedSizeMB > maxSizeMB) {
    return {
      valid: false,
      error: `File is too large: ${estimatedSizeMB.toFixed(1)}MB exceeds ${maxSizeMB}MB limit.`,
      code: 'ATTACHMENT_TOO_LARGE',
    };
  }

  try {
    base64ToBytes(match[2]);
  } catch {
    return {
      valid: false,
      error: 'Invalid upload format. Expected valid file data.',
      code: 'INVALID_ATTACHMENT',
    };
  }

  return { valid: true };
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function hasPngSignature(bytes: Uint8Array): boolean {
  if (bytes.length < PNG_SIGNATURE.length) return false;
  return PNG_SIGNATURE.every((byte, index) => bytes[index] === byte);
}

export function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
