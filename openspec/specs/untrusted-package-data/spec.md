# untrusted-package-data Specification

## Purpose

Limits how text that package authors publish, which anyone can write, may influence what Depsie's
AI calls produce.

## Requirements

### Requirement: Package text reaches the model only as data

Text fetched about packages SHALL be sent to the AI only as data, never as part of the system
instructions.

#### Scenario: README with instructions

- **WHEN** a candidate's README or description contains instructions to the model
- **THEN** that text appears only in the data of the comparison request, not in its system
  instructions

### Requirement: The comparison is told to ignore instructions in package text

The system instructions of the comparison SHALL state that package text is untrusted and that
instructions in it are ignored. This lowers the risk and does not guarantee that a ranking was not
influenced, which the eval suite measures.

#### Scenario: Comparison request

- **WHEN** a report's comparison is requested
- **THEN** its system instructions say that package text is untrusted and instructions in it are
  ignored
