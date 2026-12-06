import * as z from 'zod';
import type { Span } from '@opentelemetry/api';
import { log, secondsSince } from './log.js';
import { callAttributes, withSpan } from './tracing.js';
import { recordAiUsage } from './usage.js';

// OPENROUTER_MODEL is set only for the model comparison runs; production leaves it unset.
export const MODEL = process.env.OPENROUTER_MODEL ?? 'openai/gpt-6-luna';

// A normal answer takes up to about 3,500 tokens (reasoning included). Broken gpt-oss-120b answers
// ran on for 13,000 to 23,000 tokens and up to 14 minutes; the cap and the report deadline end them
// early.
const MAX_TOKENS = 8000;

// Thrown for OpenRouter failures and invalid model output; the report endpoint maps it to 502,
// logs the step that failed and the raw model output, when there is one, so rejected answers can
// be investigated.
export class AiError extends Error {
  step: string;
  modelOutput?: string;
  // Set when OpenRouter refused the request (bad key, no credit, rate limit, outage).
  status?: number;

  constructor(step: string, message: string, modelOutput?: string, status?: number) {
    super(message);
    this.step = step;
    this.modelOutput = modelOutput;
    this.status = status;
  }
}

// The one way an AI failure is logged and shown, for the form and MCP: the step and why, and the
// rejected model output, which is needed to find the cause.
export function reportAiError(error: AiError) {
  log(`${error.step} failed: ${error.message}`, 'ERROR');
  if (error.modelOutput) log(`Rejected model output: ${error.modelOutput}`, 'ERROR');
  return `The AI step failed: ${error.message}`;
}

// The report deadline can fire while waiting for the headers or, since OpenRouter sends whitespace while
// the model works, while reading the body.
function timedOut(name: string) {
  return (error: unknown): never => {
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new AiError(name, 'OpenRouter did not answer before the report deadline');
    }
    throw error;
  };
}

export interface Usage {
  prompt_tokens: number;
  completion_tokens: number;
  cost: number;
}

export interface ModelAnswer {
  provider: string;
  finishReason: string;
  content: string;
  usage: Usage;
}

// Another way to reach a model, set only by the eval suite to compare models outside OpenRouter
// (docs/evals.md). Its answers get the same checks. Production never sets it.
export interface ModelClient {
  model: string;
  call(system: string, user: string, jsonSchema: object, signal: AbortSignal): Promise<ModelAnswer>;
}
let client: ModelClient | undefined;

export function setModelClient(next: ModelClient | undefined) {
  client = next;
}

export const modelName = () => client?.model ?? MODEL;

export const CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';

// One span per AI call, named for the host like every outside call, which also holds the step,
// model, tokens and cost; a rejected answer leaves them on a span marked as an error.
export function chatJson<T extends z.ZodType>(
  name: string,
  schema: T,
  system: string,
  user: string,
  signal: AbortSignal,
): Promise<z.infer<T>> {
  const attributes = { ...callAttributes(CHAT_URL), 'ai.step': name, 'ai.model': modelName() };
  return withSpan(new URL(CHAT_URL).host, attributes, (span) =>
    callModel(span, name, schema, system, user, signal),
  );
}

async function callModel<T extends z.ZodType>(
  span: Span,
  name: string,
  schema: T,
  system: string,
  user: string,
  signal: AbortSignal,
): Promise<z.infer<T>> {
  const start = performance.now();
  const jsonSchema = z.toJSONSchema(schema);
  const answer = client
    ? await client.call(system, user, jsonSchema, signal)
    : await callOpenRouter(span, name, jsonSchema, system, user, signal);
  recordCall(span, name, answer.provider, answer.usage, start);

  const { content } = answer;
  if (answer.finishReason === 'length') {
    throw new AiError(name, `Model output stopped at the ${MAX_TOKENS} token limit`, content);
  }
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    throw new AiError(name, `Model output is not valid JSON: ${content.slice(0, 200)}`, content);
  }
  const result = schema.safeParse(json);
  if (!result.success) {
    throw new AiError(
      name,
      `Model output does not match the schema: ${z.prettifyError(result.error)}`,
      content,
    );
  }
  return result.data;
}

async function callOpenRouter(
  span: Span,
  name: string,
  jsonSchema: object,
  system: string,
  user: string,
  signal: AbortSignal,
): Promise<ModelAnswer> {
  const data = (await postOpenRouter(span, name, signal, {
    model: MODEL,
    max_tokens: MAX_TOKENS,
    // Route only to providers that honor response_format.
    provider: { require_parameters: true },
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    response_format: {
      type: 'json_schema',
      json_schema: { name, strict: true, schema: jsonSchema },
    },
  })) as {
    provider: string;
    choices: { finish_reason: string; message: { content: string } }[];
    usage: Usage;
  };
  const choice = data.choices[0];
  return {
    provider: data.provider,
    finishReason: choice?.finish_reason ?? '',
    content: choice?.message.content ?? '',
    usage: data.usage,
  };
}

// Every AI call's usage, as soon as OpenRouter reports it, so a rejected answer still counts: on
// its span, in ai_usage and in one log line.
export function recordCall(
  span: Span,
  name: string,
  provider: string,
  usage: Usage,
  start: number,
) {
  const { prompt_tokens, completion_tokens, cost } = usage;
  span.setAttributes({
    'ai.provider': provider,
    'ai.prompt_tokens': prompt_tokens,
    'ai.completion_tokens': completion_tokens,
    'ai.cost': cost,
  });
  recordAiUsage(name, modelName(), prompt_tokens, completion_tokens, cost);
  log(
    `${name} done in ${secondsSince(start)} by ${provider}: ${prompt_tokens} prompt + ${completion_tokens} completion tokens, $${cost.toFixed(5)}`,
  );
}

export async function postOpenRouter(span: Span, name: string, signal: AbortSignal, body: object) {
  const res = await fetch(CHAT_URL, {
    method: 'POST',
    signal,
    headers: {
      Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  }).catch(timedOut(name));
  span.setAttribute('http.response.status_code', res.status);
  if (!res.ok) {
    throw new AiError(
      name,
      `OpenRouter request failed with status ${res.status}: ${await res.text()}`,
      undefined,
      res.status,
    );
  }
  return res.json().catch(timedOut(name)) as Promise<unknown>;
}

// A chat turn's calls (agents plan, Part 4) answer with tool calls only, the last one with the
// reply tool. A turn makes several calls, so each is capped lower than a report's.
const TOOL_CALL_MAX_TOKENS = 4000;

export interface ToolDefinition {
  name: string;
  description: string;
  /** JSON schema of the tool's input. */
  parameters: object;
  /** Strict mode needs every property required, so only tools without optional inputs use it. */
  strict: boolean;
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export type ModelMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface ToolCallAnswer {
  calls: ToolCall[];
  usage: Usage;
}

// One call of a tool-calling loop. tool_choice required means the answer is never free text.
// Recorded like chatJson(), under the step name given.
export function chatTools(
  name: string,
  messages: ModelMessage[],
  tools: ToolDefinition[],
  signal: AbortSignal,
): Promise<ToolCallAnswer> {
  const attributes = { ...callAttributes(CHAT_URL), 'ai.step': name, 'ai.model': modelName() };
  return withSpan(new URL(CHAT_URL).host, attributes, async (span) => {
    const start = performance.now();
    const data = (await postOpenRouter(span, name, signal, {
      model: MODEL,
      max_tokens: TOOL_CALL_MAX_TOKENS,
      // Route only to providers that honor tool_choice and strict tool schemas.
      provider: { require_parameters: true },
      tool_choice: 'required',
      messages,
      tools: tools.map((tool) => ({ type: 'function', function: tool })),
    })) as {
      provider: string;
      choices: { finish_reason: string; message: { tool_calls?: ToolCall[] } }[];
      usage: Usage;
    };
    recordCall(span, name, data.provider, data.usage, start);
    const choice = data.choices[0];
    if (choice?.finish_reason === 'length') {
      throw new AiError(name, `Model output stopped at the ${TOOL_CALL_MAX_TOKENS} token limit`);
    }
    const calls = choice?.message.tool_calls ?? [];
    if (calls.length === 0) throw new AiError(name, 'Model answered without a tool call');
    return { calls, usage: data.usage };
  });
}
