// Inspect a decoded copy only. A source URL can contain an encoded header or
// query key, including one nested URL. Never emit decoded diagnostics.
function headerView(value: string): string {
  for (let i = 0; i < 2 && value.includes('%'); i++) {
    value = value.replace(/%([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  }
  // Serialized diagnostics can contain escaped line breaks between headers
  // or Unicode escapes within the field name. Only inspect their decoded form.
  return value
    .replace(/\\u([\da-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\[rnt]/g, ' ');
}

// Include header pairs and console substitutions that separate the field
// name from the scheme. Ordinary prose mentioning authorization stays intact.
const header =
  /\bauthorization(?:\]?[\s+]*[:=]|\\?["'][\s+]*[:,=]|,(?=\S)|\s+(?:(?:basic|bearer|digest)\s+|\[redacted\]))/i;

// Run before general redaction and truncation. Mask the entire entry when the
// value boundary is ambiguous, including old "Authorization: [redacted] tail"
// logs. A header tuple may use a comma instead of a colon.
export function redactAuthorizationHeader(value: string): string {
  if (!header.test(headerView(value))) return value;

  const bearer = /^(authorization[ \t]*[:=][ \t]*)Bearer[ \t]+(?:[\w.~+/=-]+|\[redacted\])$/i.exec(
    value
  );
  if (bearer) return bearer[1] + 'Bearer [redacted]';
  return /^authorization[ \t]*[:=][ \t]*\[redacted\]$/i.test(value) ? value : '[redacted]';
}
