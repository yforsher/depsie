# candidate-search Specification

## Purpose

Chooses the npm packages a report compares, from the packages the model names and from npm
search, so that the comparison sees only packages that could answer the need.

## Requirements

### Requirement: At most 5 candidates, named packages first

The pipeline SHALL compare at most 5 candidates, each at its latest version: first the existing
packages the model names, then npm search results, without duplicates. Names that do not exist on
npm SHALL be dropped. When the filters below leave fewer than 5, the report SHALL compare fewer.
When the named packages fill all 5 slots, search results SHALL NOT be looked up further, so a
package the report does not show cannot fail it.

#### Scenario: Search fills the slots the model leaves

- **WHEN** the model names 3 existing packages and search finds 4 other packages that pass the
  filters
- **THEN** the candidates are the 3 named packages followed by the first 2 search results

#### Scenario: Named packages fill every slot

- **WHEN** the model names 5 existing packages and search finds others
- **THEN** the candidates are the 5 named packages and no search result is looked up

#### Scenario: Fewer candidates after filtering

- **WHEN** the model names 2 packages and every search result is filtered out
- **THEN** the report compares those 2 packages

### Requirement: The user's own dependencies are not candidates

A package listed in the request's dependencies SHALL NOT be a candidate, whether the model names it
or search finds it.

#### Scenario: Installed package left out

- **WHEN** the request lists `react-hook-form` and `zod` as dependencies and search finds
  `react-hook-form`
- **THEN** `react-hook-form` is not a candidate

### Requirement: Packages for another UI framework are not candidates

A package found only by npm search whose required peer dependencies include a UI framework package
(`react`, `react-dom`, `react-native`, `next`, `vue`, `nuxt`, `svelte`, `@angular/core`,
`solid-js`) that does not belong to the picked framework SHALL NOT be a candidate. Optional peer
dependencies SHALL NOT count. A package the model names SHALL NOT be held to this.

#### Scenario: React package for a Svelte need

- **WHEN** the framework is Svelte and search finds `react-hot-toast`, which requires `react` as a
  peer
- **THEN** `react-hot-toast` is not a candidate

#### Scenario: Package for the picked framework kept

- **WHEN** the framework is Next.js and a package requires `react` and `next` as peers
- **THEN** the package can be a candidate

#### Scenario: Optional peer ignored

- **WHEN** the framework is Vue and a package lists `react` only as an optional peer
- **THEN** the package can be a candidate

#### Scenario: UI package from search for a server need

- **WHEN** the framework is Express and search finds a package that requires `react` as a peer
- **THEN** the package is not a candidate

#### Scenario: Named server package that renders with React

- **WHEN** the framework is Node.js and the model names `ink`, which requires `react` as a peer
- **THEN** `ink` can be a candidate

### Requirement: Search results need some use

A package found only by npm search SHALL have at least 1,000 weekly downloads, as reported by npm
search, to be a candidate. A package the model names SHALL NOT be held to this.

#### Scenario: Little-used search result left out

- **WHEN** search finds `kiss-jwt` with 7 weekly downloads and the model did not name it
- **THEN** `kiss-jwt` is not a candidate

#### Scenario: Named package kept with few downloads

- **WHEN** the model names a package with 200 weekly downloads
- **THEN** the package can be a candidate
