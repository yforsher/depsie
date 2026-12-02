## MODIFIED Requirements

### Requirement: User data is owned by the session's user

Every table holding a user's data SHALL have a `user_id`. Every read and write of such data SHALL
take the user from the session, or for the MCP endpoint from the user of a valid API key, never
from the request body, query or path, so one user can never reach another user's data.

#### Scenario: Another user's data

- **WHEN** user A asks for data that belongs to user B, using B's id in the request
- **THEN** the server answers as if the data does not exist (404), and returns none of B's data

#### Scenario: Through MCP

- **WHEN** user A calls `getReport` through MCP with their own key and the id of user B's report
- **THEN** the call fails as not found and returns none of B's data
