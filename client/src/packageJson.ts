import type { Dependency } from 'shared';

/** Reads dependencies and devDependencies. Throws SyntaxError on invalid JSON. */
export function parsePackageJson(text: string): Dependency[] {
  const manifest = JSON.parse(text);
  // Merging also removes a name listed in both sections.
  const merged = { ...manifest?.dependencies, ...manifest?.devDependencies };
  return Object.entries(merged)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    .map(([name, range]) => ({ name, range }));
}

/** "@acme, foo" becomes ["@acme", "@foo"]. */
export function parseScopes(text: string): string[] {
  return text
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((scope) => (scope.startsWith('@') ? scope : `@${scope}`));
}
