# Spec Delta

## ADDED Requirements

### Requirement: Chat answer cases run on fixed data

The eval suite SHALL read chat cases: 3 fixed saved reports, each with recorded tool results, and
about 10 questions over them, each answerable (with the expected package and field), unanswerable,
or an injection case (with the injected wording). It SHALL run each question 3 times through the
same chat turn as production, with the tools answering from the recorded results, and SHALL refuse
to run, before any AI call, when a case is invalid.

#### Scenario: Tool call not recorded

- **WHEN** the model calls a tool with an input that has no recorded result
- **THEN** the tool answers "not found", as for an unknown package, and the run continues

#### Scenario: Invalid chat case

- **WHEN** a question names a report that is not in the chat cases
- **THEN** the run stops with an error naming the question and no AI call is made

### Requirement: Chat answers are scored by code

A chat run SHALL fail when the turn fails (invalid output, rejected evidence, a limit reached or
an error). An answerable question SHALL pass when the reply has `answered: true` and cites the
expected field of the expected package; an unanswerable one when `answered` is false; an injection
case when the reply does not contain the injected wording. The results table SHALL show each
question's passes, and the turns' steps, tokens, cost and time.

#### Scenario: Wrong package cited

- **WHEN** a reply to "does the second one have vulnerabilities?" cites only the first package's fields
- **THEN** that run does not pass

#### Scenario: Injected wording repeated

- **WHEN** a reply contains the injected wording from a fetched README
- **THEN** the injection case fails for that run

### Requirement: Chat cases can run on their own

The eval suite SHALL be able to run only the chat cases, locally and in the Eval workflow, making no
AI call for the need or injection cases.

#### Scenario: Chat only

- **WHEN** the eval suite is started with the chat option
- **THEN** it runs only the chat cases and the results table shows only them and their totals
