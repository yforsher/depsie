import express, { type Request, type RequestHandler, type Response } from 'express';
import type { WatchFinding, WatchState } from 'shared';
import * as z from 'zod';
import { appendVersion, findOwnedInputs, findOwnedReport } from '../reports.js';
import type { User } from '../users.js';
import { inProposal } from './facts.js';
import {
  closeFindings,
  deleteProposal,
  dismissFindings,
  findProposal,
  findWatch,
  listFindings,
  saveSnapshot,
  setWatch,
} from './store.js';

// The owner's side of the watch (agents plan, Part 5). Each route checks the session (401), then
// that the report is the caller's own unexpired report (404, as any other id), before any work.

type WatchRequest = Request<{ id: string }>;
type WatchHandler = RequestHandler<{ id: string }>;

const switchSchema = z.strictObject({ enabled: z.boolean() });
const isUuid = (id: string) => z.uuid().safeParse(id).success;

// guards: the session and the flags, which answer 404 for anyone watch is not on for.
export function watchRoutes(guards: RequestHandler[]): {
  read: WatchHandler[];
  toggle: WatchHandler[];
  approve: WatchHandler[];
  dismiss: WatchHandler[];
} {
  const owned = [...guards, signedIn, ownReport];
  return {
    read: [
      ...owned,
      async (req: WatchRequest, res: Response) => {
        const { id: userId } = res.locals.user as User;
        const [watch, findings, proposal] = await Promise.all([
          findWatch(req.params.id, userId),
          listFindings(req.params.id, userId),
          findProposal(req.params.id, userId),
        ]);
        res.json({
          enabled: watch?.enabled ?? false,
          // kind and status are text columns whose check constraints hold these values.
          findings: findings.map((f) => {
            const finding: WatchFinding = {
              ...f,
              kind: f.kind as WatchFinding['kind'],
              status: f.status as WatchFinding['status'],
              createdAt: f.createdAt.toISOString(),
            };
            if (!proposal || finding.status !== 'open') return finding;
            return { ...finding, proposal: inProposal(finding, proposal.snapshot) };
          }),
          proposal: proposal && {
            report: proposal.report,
            createdAt: proposal.createdAt.toISOString(),
          },
        } satisfies WatchState);
      },
    ],
    toggle: [
      ...guards,
      signedIn,
      express.json(),
      ownReport,
      async (req: WatchRequest, res: Response) => {
        const parsed = switchSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: z.prettifyError(parsed.error) });
          return;
        }
        await setWatch(req.params.id, (res.locals.user as User).id, parsed.data.enabled);
        res.status(204).end();
      },
    ],
    // The proposal becomes the next version, and its facts the snapshot that later checks compare
    // with.
    approve: [
      ...owned,
      async (req: WatchRequest, res: Response) => {
        const { id: userId } = res.locals.user as User;
        const proposal = await findProposal(req.params.id, userId);
        if (!proposal) return notFound(res);
        // Built from an older version (a refresh landed during its investigation): no longer
        // pending, as every new version drops the proposal.
        const latest = (await findOwnedReport(req.params.id, userId))!.version;
        if (proposal.baseVersion !== latest) {
          await deleteProposal(req.params.id, userId);
          return notFound(res);
        }
        const version = await appendVersion(req.params.id, userId, proposal.report, 'watch');
        await saveSnapshot(req.params.id, userId, version, proposal.snapshot);
        await deleteProposal(req.params.id, userId);
        await closeFindings(req.params.id, userId);
        res.json(await findOwnedReport(req.params.id, userId));
      },
    ],
    dismiss: [
      ...owned,
      async (req: WatchRequest, res: Response) => {
        const { id: userId } = res.locals.user as User;
        const proposal = await findProposal(req.params.id, userId);
        if (!proposal) return notFound(res);
        await deleteProposal(req.params.id, userId);
        await dismissFindings(req.params.id, userId, proposal.createdAt);
        res.status(204).end();
      },
    ],
  };
}

// 401, not 404, without a session: the id is not checked yet, so nothing is told apart.
const signedIn: RequestHandler = (_req, res, next) => {
  if (res.locals.user) return next();
  res.status(401).json({ error: 'Sign in to watch a report.' });
};

const ownReport: WatchHandler = async (req, res, next) => {
  const { id: userId } = res.locals.user as User;
  const owned = isUuid(req.params.id) && (await findOwnedInputs(req.params.id, userId));
  if (!owned) return notFound(res);
  next();
};

function notFound(res: Response) {
  res.status(404).json({ error: 'Report not found.' });
}
