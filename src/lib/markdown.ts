export function formatMarkdownCodeSpan(value: string): string {
  const backtickRuns = value.match(/`+/g);
  if (!backtickRuns) return `\`${value}\``;

  const longestRun = Math.max(...backtickRuns.map(run => run.length));
  const fence = '`'.repeat(longestRun + 1);
  return `${fence} ${value} ${fence}`;
}

export function escapeMarkdownTableCell(value: string): string {
  let escaped = '';

  for (const character of value) {
    if (character === '|') {
      escaped += '\\|';
    } else {
      escaped += character;
    }
  }

  return escaped;
}

export function formatMarkdownTableCodeSpan(value: string): string {
  return escapeMarkdownTableCell(formatMarkdownCodeSpan(value));
}

export function escapeMarkdownLiteral(value: string): string {
  const markdownCharacters = new Set(['\\', '`', '*', '_', '{', '}', '[', ']', '<', '>', '#', '|']);
  return Array.from(value, character =>
    markdownCharacters.has(character) ? `\\${character}` : character
  ).join('');
}

export function formatFencedBlock(value: string): string {
  const matches = value.match(/`+/g);
  const longestBacktickRun = matches ? Math.max(...matches.map(match => match.length)) : 0;
  const fence = '`'.repeat(Math.max(3, longestBacktickRun + 1));
  return `${fence}\n${value}\n${fence}`;
}
