// Read access to the production database for the operator scripts (`pnpm activity`, `pnpm users`).
// The address comes from Secret Manager, as on Cloud Run, so .env (the dev branch) is not used.
import { exec as execCallback } from 'node:child_process';
import { promisify } from 'node:util';
import { neon } from '@neondatabase/serverless';

const exec = promisify(execCallback);

export async function productionSql() {
  const { stdout } = await exec('gcloud secrets versions access latest --secret=DATABASE_URL');
  return neon(stdout.trim());
}
