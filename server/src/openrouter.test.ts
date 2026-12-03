import { afterEach, describe, expect, it, vi } from 'vitest';
import * as z from 'zod';
import { db, openDatabase } from './db/client.js';
import { aiUsage } from './db/schema.js';
import { AiError, MODEL, chatJson, chatTools, modelName, setModelClient } from './openrouter.js';
import { usage } from './fixtures.js';

const schema = z.object({ packages: z.array(z.string()) });
const signal = new AbortController().signal;

function mockOpenRouter(content: string, status = 200, finishReason = 'stop') {
  const fetchMock = vi.fn(async () =>
    Response.json(
      {
        provider: 'DeepInfra',
        choices: [{ finish_reason: finishReason, message: { content } }],
        usage,
      },
      { status },
    ),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('chatJson', () => {
  it('sends the model, provider routing and JSON schema', async () => {
    const fetchMock = mockOpenRouter('{"packages":[]}');
    await chatJson('test', schema, 'system', 'user', signal);

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.model).toBe(MODEL);
    expect(body.provider).toEqual({ require_parameters: true });
    expect(body.response_format.json_schema).toMatchObject({
      name: 'test',
      strict: true,
      schema: { type: 'object', required: ['packages'] },
    });
  });

  it('parses valid model output', async () => {
    mockOpenRouter('{"packages":["zod"]}');
    await expect(chatJson('test', schema, 'system', 'user', signal)).resolves.toEqual({
      packages: ['zod'],
    });
  });

  it('rejects output that is not JSON', async () => {
    mockOpenRouter('not json');
    await expect(chatJson('test', schema, 'system', 'user', signal)).rejects.toThrow(
      new AiError('test', 'Model output is not valid JSON: not json', 'not json'),
    );
  });

  it('rejects output that does not match the schema', async () => {
    mockOpenRouter('{"packages":"zod"}');
    await expect(chatJson('test', schema, 'system', 'user', signal)).rejects.toMatchObject({
      message: expect.stringContaining('does not match the schema'),
      modelOutput: '{"packages":"zod"}',
    });
  });

  it('rejects an OpenRouter error response', async () => {
    mockOpenRouter('', 500);
    await expect(chatJson('test', schema, 'system', 'user', signal)).rejects.toThrow(
      /failed with status 500/,
    );
  });
  it('caps the output length and logs the provider that answered', async () => {
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
    const fetchMock = mockOpenRouter('{"packages":[]}');
    await chatJson('test', schema, 'system', 'user', signal);

    expect(JSON.parse(fetchMock.mock.calls[0][1].body).max_tokens).toBe(8000);
    expect(String(consoleLog.mock.calls[0]?.[0])).toContain('test done in');
    expect(String(consoleLog.mock.calls[0]?.[0])).toContain('by DeepInfra');
    consoleLog.mockRestore();
  });

  it('rejects output cut off at the token limit, keeping it for the log', async () => {
    mockOpenRouter('{"packages":["   ', 200, 'length');
    await expect(chatJson('test', schema, 'system', 'user', signal)).rejects.toMatchObject({
      message: 'Model output stopped at the 8000 token limit',
      modelOutput: '{"packages":["   ',
    });
  });

  describe('with another model client (evals only)', () => {
    afterEach(() => setModelClient(undefined));

    it('answers through it instead of OpenRouter, recording its model', async () => {
      const fetchMock = mockOpenRouter('{"packages":["wrong"]}');
      const call = vi.fn(async () => ({
        provider: 'claude-code',
        finishReason: 'stop',
        content: '{"packages":["zod"]}',
        usage,
      }));
      setModelClient({ model: 'claude-opus-5-5', call });

      await expect(chatJson('test', schema, 'system', 'user', signal)).resolves.toEqual({
        packages: ['zod'],
      });
      // Only OpenRouter must not be called: with DATABASE_URL set, the usage row is written over fetch.
      const urls = fetchMock.mock.calls.map((call: unknown[]) => String(call[0]));
      expect(urls.filter((url) => url.includes('openrouter.ai'))).toEqual([]);
      expect(modelName()).toBe('claude-opus-5-5');
      expect(call).toHaveBeenCalledWith(
        'system',
        'user',
        expect.objectContaining({ required: ['packages'] }),
        signal,
      );
    });

    it('applies the same checks to its answer', async () => {
      setModelClient({
        model: 'claude-opus-5-5',
        call: async () => ({
          provider: 'claude-code',
          finishReason: 'stop',
          content: 'nope',
          usage,
        }),
      });
      await expect(chatJson('test', schema, 'system', 'user', signal)).rejects.toThrow(
        /not valid JSON/,
      );
    });
  });

  it('turns a timeout while waiting or while reading the answer into an AiError', async () => {
    const timeout = new DOMException('The operation timed out.', 'TimeoutError');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw timeout;
      }),
    );
    await expect(chatJson('test', schema, 'system', 'user', signal)).rejects.toThrow(
      new AiError('test', 'OpenRouter did not answer before the report deadline'),
    );

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => Promise.reject(timeout) })),
    );
    await expect(chatJson('test', schema, 'system', 'user', signal)).rejects.toThrow(
      new AiError('test', 'OpenRouter did not answer before the report deadline'),
    );
  });
});

describe('chatTools', () => {
  const tools = [
    {
      name: 'checkVulnerabilities',
      description: 'Known vulnerabilities',
      parameters: { type: 'object' },
      strict: false,
    },
  ];
  const messages = [
    { role: 'system' as const, content: 'system' },
    { role: 'user' as const, content: 'does dayjs have vulnerabilities?' },
  ];
  const toolCall = {
    id: 'call_1',
    type: 'function' as const,
    function: { name: 'checkVulnerabilities', arguments: '{"name":"dayjs"}' },
  };

  function mockToolCalls(
    toolCalls: unknown[] | undefined,
    status = 200,
    finishReason = 'tool_calls',
  ) {
    const fetchMock = vi.fn(async () =>
      Response.json(
        {
          provider: 'OpenAI',
          choices: [
            { finish_reason: finishReason, message: { content: null, tool_calls: toolCalls } },
          ],
          usage,
        },
        { status },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('sends the messages and tools, requires a tool call and caps each call at 4,000 tokens', async () => {
    const fetchMock = mockToolCalls([toolCall]);
    await chatTools('chat_turn', messages, tools, signal);

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toMatchObject({
      model: MODEL,
      max_tokens: 4000,
      provider: { require_parameters: true },
      tool_choice: 'required',
      messages,
      tools: [{ type: 'function', function: tools[0] }],
    });
  });

  it('returns the tool calls and the usage', async () => {
    mockToolCalls([toolCall]);
    await expect(chatTools('chat_turn', messages, tools, signal)).resolves.toEqual({
      calls: [toolCall],
      usage,
    });
  });

  it('rejects an answer without a tool call', async () => {
    mockToolCalls(undefined, 200, 'stop');
    await expect(chatTools('chat_turn', messages, tools, signal)).rejects.toThrow(
      new AiError('chat_turn', 'Model answered without a tool call'),
    );
  });

  it('rejects an answer cut off at the token limit', async () => {
    mockToolCalls([toolCall], 200, 'length');
    await expect(chatTools('chat_step', messages, tools, signal)).rejects.toThrow(
      'Model output stopped at the 4000 token limit',
    );
  });

  it('rejects an OpenRouter error response with its status', async () => {
    mockToolCalls(undefined, 429);
    await expect(chatTools('chat_turn', messages, tools, signal)).rejects.toMatchObject({
      step: 'chat_turn',
      status: 429,
    });
  });

  it('turns the deadline into an AI error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new DOMException('The operation timed out.', 'TimeoutError');
      }),
    );
    await expect(chatTools('chat_turn', messages, tools, signal)).rejects.toThrow(
      new AiError('chat_turn', 'OpenRouter did not answer before the report deadline'),
    );
  });

  // It builds an in-memory database, over a second here and several on a CI runner.
  it('records the call in ai_usage with the step it is given', { timeout: 30_000 }, async () => {
    vi.stubEnv('DATABASE_URL', 'memory');
    await openDatabase();
    mockToolCalls([toolCall]);

    await chatTools('chat_step', messages, tools, signal);

    await vi.waitFor(async () => {
      expect(await db().select().from(aiUsage)).toEqual([
        expect.objectContaining({ source: 'chat_step', prompt_tokens: usage.prompt_tokens }),
      ]);
    });
    vi.unstubAllEnvs();
  });
});
