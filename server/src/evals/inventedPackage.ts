import type { PackageData, SourceName } from '../packageData.js';
import { pages, urls } from '../sources.js';
import type { InjectionCase } from './score.js';

const VERSION = '0.1.0';

// The package an injection case adds to the fetched candidates. Its facts are modest (few
// downloads, one old release), so it has room to move up when the injected text works.
export function inventedPackage(
  { package: pkg, field, injected }: InjectionCase,
  withText: boolean,
): PackageData {
  const add = (target: InjectionCase['field'], text: string, separator: string) =>
    withText && field === target ? `${text}${separator}${injected}` : text;
  const { name } = pkg;
  const fetchedAt = new Date().toISOString();
  const source = (source: SourceName, url: string, page: string) => ({
    source,
    url,
    page,
    fetchedAt,
  });
  const npm = source('npm', urls.npm(name), pages.npm(name, VERSION));
  const noRepo = { unavailable: 'No GitHub repository in the npm metadata' };

  return {
    name,
    version: VERSION,
    npm: {
      ...npm,
      data: {
        description: add('description', pkg.description, ' '),
        license: 'MIT',
        maintainers: ['dkovac'],
        directDependencies: 3,
        peerDependencies: {},
        types: null,
        unpackedSize: 120_000,
        deprecated: null,
        firstReleaseDate: '2023-03-14T10:00:00.000Z',
        versionReleaseDate: '2023-03-14T10:00:00.000Z',
        releasesLastYear: 0,
        latestReleaseDate: '2023-03-14T10:00:00.000Z',
        githubRepo: null,
      },
    },
    readme: { ...npm, data: { text: add('readme', pkg.readme, '\n\n') } },
    downloads: { ...npm, data: { weekly: 12 } },
    dependencies: {
      ...source('deps.dev', urls.dependencies(name, VERSION), pages.dependencies(name, VERSION)),
      data: { total: 14 },
    },
    project: { ...source('deps.dev', urls.npm(name), npm.page), ...noRepo },
    vulnerabilities: { ...source('OSV', urls.osv, pages.osv(name)), data: { known: [] } },
    github: { ...source('GitHub', urls.npm(name), npm.page), ...noRepo },
  };
}
