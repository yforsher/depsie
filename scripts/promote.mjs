// Makes a held release live (pnpm release --hold): moves all traffic to the revision tagged
// `candidate`, which already passed the smoke test, and points the daily cleanup job at its image,
// as the Promote step of cloudbuild.yaml does for a release that is not held.
// Usage: pnpm promote
import { execSync } from 'node:child_process';

const target = traffic().find((entry) => entry.tag === 'candidate');
if (!target) stop('No revision is tagged candidate.');
if (target.percent === 100) stop(`${target.revisionName} is already live.`);

const revision = JSON.parse(
  gcloud(`run revisions describe ${target.revisionName} --region=europe-west1 --format=json`),
);
const commit = revision.metadata.labels['commit-sha'] ?? 'unknown';
console.log(`Promoting ${target.revisionName} (commit ${commit.slice(0, 7)})...`);

gcloud('run services update-traffic depsie --to-tags=candidate=100 --region=europe-west1 --quiet');
// The revision's image by digest: the exact code that passed the smoke test.
gcloud(
  `run jobs update depsie-cleanup --image=${revision.spec.containers[0].image} --region=europe-west1 --quiet`,
);

const live = traffic().find((entry) => entry.percent === 100);
console.log(`Live: ${live.revisionName} gets all traffic, and the cleanup job runs its image.`);

function traffic() {
  return JSON.parse(
    gcloud('run services describe depsie --region=europe-west1 --format="json(status.traffic)"'),
  ).status.traffic;
}

// gcloud is a .cmd file on Windows, so it needs a shell; its arguments here are fixed or read from
// Cloud Run.
function gcloud(args) {
  return execSync(`gcloud ${args}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
}

function stop(message) {
  console.error(message);
  process.exit(1);
}
