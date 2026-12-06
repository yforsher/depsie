import { BaseLlm, type BaseLlmConnection, type LlmRequest, type LlmResponse } from '@google/adk';
import { WATCH_TOKENS } from 'server/limits.js';
import {
  AiError,
  CHAT_URL,
  MODEL,
  modelName,
  type ModelMessage,
  postOpenRouter,
  recordCall,
  type ToolCall,
  type Usage,
} from 'server/openrouter.js';
import { REPORT_TIMEOUT_MS } from 'server/report.js';
import { callAttributes, withSpan } from 'server/tracing.js';

// ADK's message type, from @google/genai, which ADK does not re-export.
type Content = LlmRequest['contents'][number];

// Each call of the agent is capped as a chat call is: it answers with tool calls, not a report.
const MAX_TOKENS = 4000;

// ADK's model interface over OpenRouter (agents plan, Part 5): ADK contents become OpenAI chat
// messages and tool calls, and back. Every call goes through the server's postOpenRouter() and
// recordCall(), so it gets the same span, ai_usage row and log line as every AI call. One instance
// per investigation: its first call is recorded as watch_investigation (the daily caps count those)
// and later ones as watch_step, and a call is refused once the investigation has used WATCH_TOKENS.
export class OpenRouterLlm extends BaseLlm {
  // This investigation's calls and usage so far, for the run's summary line and the evals.
  calls = 0;
  tokens = 0;
  cost = 0;

  constructor() {
    super({ model: MODEL });
  }

  async *generateContentAsync(request: LlmRequest): AsyncGenerator<LlmResponse, void> {
    const name = this.calls === 0 ? 'watch_investigation' : 'watch_step';
    if (this.tokens >= WATCH_TOKENS) {
      throw new AiError(name, `Investigation stopped at the ${WATCH_TOKENS} token limit`);
    }
    this.calls++;
    const attributes = { ...callAttributes(CHAT_URL), 'ai.step': name, 'ai.model': modelName() };
    const answer = await withSpan(new URL(CHAT_URL).host, attributes, async (span) => {
      const start = performance.now();
      const data = (await postOpenRouter(span, name, AbortSignal.timeout(REPORT_TIMEOUT_MS), {
        model: MODEL,
        max_tokens: MAX_TOKENS,
        // Route only to providers that honor tool calling as asked.
        provider: { require_parameters: true },
        messages: toMessages(request),
        tools: toTools(request),
      })) as {
        provider: string;
        choices: {
          finish_reason: string;
          message: { content: string | null; tool_calls?: ToolCall[] };
        }[];
        usage: Usage;
      };
      recordCall(span, name, data.provider, data.usage, start);
      return data;
    });
    const { usage } = answer;
    this.tokens += usage.prompt_tokens + usage.completion_tokens;
    this.cost += usage.cost;
    const choice = answer.choices[0]!;
    if (choice.finish_reason === 'length') {
      throw new AiError(name, `Model output stopped at the ${MAX_TOKENS} token limit`);
    }
    yield {
      content: toContent(choice.message),
      usageMetadata: {
        promptTokenCount: usage.prompt_tokens,
        candidatesTokenCount: usage.completion_tokens,
      },
    };
  }

  connect(): Promise<BaseLlmConnection> {
    throw new Error('The watch agent makes no live connection');
  }
}

function toMessages({ config, contents }: LlmRequest): ModelMessage[] {
  const messages: ModelMessage[] = [];
  const system = config?.systemInstruction;
  if (system) {
    const text = typeof system === 'string' ? system : partsText(system as Content);
    messages.push({ role: 'system', content: text });
  }
  for (const content of contents) {
    const parts = content.parts ?? [];
    const calls = parts.flatMap((p) => (p.functionCall ? [p.functionCall] : []));
    const results = parts.flatMap((p) => (p.functionResponse ? [p.functionResponse] : []));
    const text = partsText(content);
    if (content.role === 'model') {
      messages.push({
        role: 'assistant',
        content: text || null,
        ...(calls.length > 0 && {
          tool_calls: calls.map((c) => ({
            id: c.id!,
            type: 'function' as const,
            function: { name: c.name!, arguments: JSON.stringify(c.args ?? {}) },
          })),
        }),
      });
    } else if (results.length > 0) {
      for (const r of results) {
        messages.push({ role: 'tool', tool_call_id: r.id!, content: JSON.stringify(r.response) });
      }
    } else if (text) {
      messages.push({ role: 'user', content: text });
    }
  }
  return messages;
}

function partsText(content: Content) {
  return (content.parts ?? []).flatMap((p) => (p.text ? [p.text] : [])).join('\n');
}

function toTools({ config }: LlmRequest) {
  const declarations = (config?.tools ?? []).flatMap((tool) =>
    'functionDeclarations' in tool ? (tool.functionDeclarations ?? []) : [],
  );
  return declarations.map((d) => ({
    type: 'function',
    function: {
      name: d.name,
      description: d.description,
      parameters: d.parametersJsonSchema ?? lowerTypes(d.parameters),
    },
  }));
}

// ADK gives a Zod tool's schema in Gemini's form, with upper-case types; OpenAI wants JSON Schema.
function lowerTypes(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(lowerTypes);
  if (!schema || typeof schema !== 'object') return schema;
  return Object.fromEntries(
    Object.entries(schema).map(([key, value]) => [
      key,
      key === 'type' && typeof value === 'string' ? value.toLowerCase() : lowerTypes(value),
    ]),
  );
}

function toContent(message: { content: string | null; tool_calls?: ToolCall[] }): Content {
  return {
    role: 'model',
    parts: [
      ...(message.content ? [{ text: message.content }] : []),
      ...(message.tool_calls ?? []).map((call) => ({
        functionCall: {
          id: call.id,
          name: call.function.name,
          args: JSON.parse(call.function.arguments) as Record<string, unknown>,
        },
      })),
    ],
  };
}
