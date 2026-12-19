/**
 * Minimal glob matcher for config `exclude` and `overrides` patterns.
 *
 * Supports `*` (one path segment), `**` (any depth), `?` (one character) and
 * matches forward-slash paths regardless of platform. A pattern without a
 * slash also matches at any depth, so "vendor" excludes a vendor directory
 * anywhere in the tree.
 */
function escapeRegex(char: string): string {
  return char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
}

export function hasGlobChars(value: string): boolean {
  return /[*?]/.test(value);
}

/** Return the static directory prefix before the first glob wildcard segment. */
export function globBaseDir(pattern: string): string {
  const normalized = pattern.replace(/\\/g, '/');
  const isAbs = normalized.startsWith('/');
  const drive = /^[A-Za-z]:\//.exec(normalized)?.[0];
  const rest = drive ? normalized.slice(drive.length) : isAbs ? normalized.slice(1) : normalized;
  const segments = rest.split('/');
  const prefix: string[] = [];
  for (const segment of segments) {
    if (hasGlobChars(segment)) break;
    if (segment === '.' && prefix.length === 0 && !isAbs && !drive) continue;
    prefix.push(segment);
  }
  if (prefix.length === 0) return drive ?? (isAbs ? '/' : '.');
  return `${drive ?? (isAbs ? '/' : '')}${prefix.join('/')}`;
}

export function matchPattern(path: string, pattern: string): boolean {
  const target = path.replace(/\\/g, '/').replace(/^\.\//, '');
  const sourcePattern = pattern.replace(/\\/g, '/').replace(/^\.\//, '');

  let source = '';
  for (let i = 0; i < sourcePattern.length; i++) {
    const char = sourcePattern[i]!;
    if (char === '*') {
      if (sourcePattern[i + 1] === '*') {
        i++;
        if (sourcePattern[i + 1] === '/') {
          i++;
          source += '(?:.*/)?';
        } else {
          source += '.*';
        }
      } else {
        source += '[^/]*';
      }
    } else if (char === '?') {
      source += '[^/]';
    } else {
      source += escapeRegex(char);
    }
  }

  const body = sourcePattern.includes('/') ? source : `(?:.*/)?${source}(?:/.*)?`;
  return new RegExp(`^${body}$`).test(target);
}
