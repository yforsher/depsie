// The query of `pnpm users`, apart from the script so a test can run it: the script reads production.
// Last sign-in is updated_at: auth.ts rewrites the user row at every sign-in
// (overrideUserInfoOnSignIn), and it stays after sign-out deletes the session.
export const USERS_QUERY = `
  select u.github_login as github, u.gitlab_login as gitlab, u.name,
         u.created_at as first, u.updated_at as last,
         (select count(*)::int from reports r where r.user_id = u.id and r.expires_at > now())
           as reports,
         (select max(a.day)::text from ai_usage a where a.user_id = u.id) as "lastActive"
  from "user" u order by u.created_at`;
