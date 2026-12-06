import { trace } from '@opentelemetry/api';
import express, { type Request, type RequestHandler, type Response } from 'express';
import type { ChatMessage } from 'shared';
import * as z from 'zod';
import { NpmError } from './candidates.js';
import { runChatTurn, type TurnTool } from './chat.js';
import { CHAT_CAP_REACHED, CHAT_HISTORY_MESSAGES, chatCapReached, UNAVAILABLE } from './limits.js';
import { log } from './log.js';
import { AiError } from './openrouter.js';
import { addMessage, findOwnedInputs, findOwnedReport, recentMessages } from './reports.js';
import { runTool } from './tools.js';
import { withSpan } from './tracing.js';
import { setUsageReport, usageUser } from './usage.js';
import type { User } from './users.js';

// The chat about a saved report (agents plan, Part 4). Every check that can refuse a turn runs
// before the stream starts, so it is a plain JSON error and no AI call is made.

const messageSchema = z.strictObject({ message: z.string().trim().min(1).max(2000) });
const isUuid = (id: string) => z.uuid().safeParse(id).success;

type ChatRequest = Request<{ id: string }>;
type ChatHandler = RequestHandler<{ id: string }>;

// guards: the session and the flags, which answer 404 for anyone chat is not on for.
export function chatRoutes(guards: RequestHandler[]): { read: ChatHandler[]; turn: ChatHandler[] } {
  const read: ChatHandler[] = [
    ...guards,
    signedIn,
    async (req: ChatRequest, res: Response) => {
      const user = res.locals.user as User;
      const owned = isUuid(req.params.id) && (await findOwnedInputs(req.params.id, user.id));
      if (!owned) return notFound(res);
      res.json(await recentMessages(req.params.id, user.id));
    },
  ];
  const turn: ChatHandler[] = [
    ...guards,
    signedIn,
    usageUser,
    express.json(),
    async (req: ChatRequest, res: Response) => {
      const user = res.locals.user as User;
      const owned = isUuid(req.params.id) && (await findOwnedReport(req.params.id, user.id));
      if (!owned) return notFound(res);
      const input = messageSchema.safeParse(req.body);
      if (!input.success) {
        res.status(400).json({ error: 'The message must be 1 to 2,000 characters.' });
        return;
      }
      if (await capRefused(res, user.id)) return;

      setUsageReport(owned.id);
      const history = await recentMessages(owned.id, user.id, CHAT_HISTORY_MESSAGES);
      await addMessage(owned.id, user.id, { role: 'user', text: input.data.message });
      res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      res.flushHeaders();
      const send = (event: string, data: unknown) =>
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

      const context = { userId: user.id, reportId: owned.id, versionSource: 'chat' as const };
      const tracedTool: TurnTool = (name, toolInput) =>
        withSpan('chat.tool', { 'chat.tool': name }, async (span) => {
          span.setAttribute('chat.outcome', 'error');
          const result = await runTool(name, toolInput, context);
          span.setAttribute('chat.outcome', 'ok');
          return result;
        });

      try {
        const result = await runChatTurn({
          owned,
          history,
          message: input.data.message,
          runTool: tracedTool,
          onStep: (tool) => send('step', { tool }),
        });
        const reply = { role: 'assistant' as const, ...result.reply };
        await addMessage(owned.id, user.id, reply);
        send('reply', { ...reply, createdAt: new Date().toISOString() } satisfies ChatMessage);
        const outcome = result.limit ? `stopped at the ${result.limit} limit` : 'replied';
        trace
          .getActiveSpan()
          ?.setAttributes({ 'chat.calls': result.calls, 'chat.tokens': result.tokens });
        log(
          `chat turn: ${outcome}, ${result.calls} calls, ${result.toolCalls} tools, ${result.tokens} tokens, $${result.cost.toFixed(5)}`,
        );
      } catch (error) {
        send('error', { error: turnError(error) });
      }
      res.end();
    },
  ];
  return { read, turn };
}

// 401, not 404, without a session: the id is not checked yet, so nothing is told apart.
const signedIn: RequestHandler = (_req, res, next) => {
  if (res.locals.user) return next();
  res.status(401).json({ error: 'Sign in to chat about a report.' });
};

// Without the database the count cannot be checked, so no turn runs.
async function capRefused(res: Response, userId: string) {
  try {
    if (!(await chatCapReached(userId))) return false;
    log('chat turn cap reached');
    res.status(429).json({ error: CHAT_CAP_REACHED });
  } catch (error) {
    log(`chat cap check failed: ${(error as Error).name}`, 'ERROR');
    res.status(503).json({ error: UNAVAILABLE });
  }
  return true;
}

// The message shown for a failed turn. AI and npm failures say why, as the form does, but unlike
// the form the rejected model output is never logged: it is reply text, which logs never hold.
// Anything else logs only its name, since a message could hold the user's text.
function turnError(error: unknown) {
  if (error instanceof AiError) {
    log(`${error.step} failed: ${error.message}`, 'ERROR');
    return `The AI step failed: ${error.message}`;
  }
  if (error instanceof NpmError) {
    log(`chat npm request failed: ${error.message}`, 'ERROR');
    return error.message;
  }
  log(`chat turn failed: ${(error as Error).name}`, 'ERROR');
  return 'The chat turn failed. Try again.';
}

function notFound(res: Response) {
  res.status(404).json({ error: 'Report not found.' });
}
