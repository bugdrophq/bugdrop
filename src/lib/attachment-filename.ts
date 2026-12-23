export function sanitizeAttachmentFilename(name: string): string {
  const safe = name
    .trim()
    .replace(/[/\\]/g, '-')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);

  return safe || 'upload';
}
