import { describe, expect, it } from 'vitest';
import { parsePackageJson, parseScopes } from './packageJson';

describe('parsePackageJson', () => {
  it('reads dependencies and devDependencies', () => {
    const text = JSON.stringify({
      name: 'private-app',
      dependencies: { react: '^19.0.0' },
      devDependencies: { vitest: '~5.0.0' },
      scripts: { build: 'vite build' },
    });

    expect(parsePackageJson(text)).toEqual([
      { name: 'react', range: '^19.0.0' },
      { name: 'vitest', range: '~5.0.0' },
    ]);
  });

  it('lists a package found in both sections once', () => {
    const text = JSON.stringify({
      dependencies: { react: '^19.0.0' },
      devDependencies: { react: '^19.0.0' },
    });

    expect(parsePackageJson(text)).toEqual([{ name: 'react', range: '^19.0.0' }]);
  });

  it('returns nothing when there are no dependency sections', () => {
    expect(parsePackageJson('{"name": "x"}')).toEqual([]);
  });

  it('throws on invalid JSON', () => {
    expect(() => parsePackageJson('{ not json')).toThrow(SyntaxError);
  });
});

describe('parseScopes', () => {
  it('splits on commas and spaces and adds the @ prefix', () => {
    expect(parseScopes('@acme, foo  bar')).toEqual(['@acme', '@foo', '@bar']);
  });
});
