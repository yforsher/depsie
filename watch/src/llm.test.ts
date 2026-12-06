import type { LlmRequest, LlmResponse } from '@google/adk';
import { sql } from 'drizzle-orm';
import { db, openDatabase } from 'server/db/client.js';
import { signedInUser } from 'server/testUsers.js';
import { setUsageReport, withUsageUser } from 'server/usage.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { OpenRouterLlm } from './llm.js';

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', 'memory');
  vi.stubEnv('BETTER_AUTH_URL', 'http://localhost:3000');
  vi.stubEnv('BETTER_AUTH_SECRET', 'test-secret-that-is-long-enough-0123456789');
  vi.stubEnv('GITHUB_CLIENT_ID', 'client-id');
  vi.stubEnv('GITHUB_CLIENT_SECRET', 'client-secret');
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key');
  await openDatabase();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await db().execute(sql`delete from ai_usage`);
  await db().execute(sql`delete from "user"`);
});

interface Answer {
  content?: string | null;
  tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[];
  tokens?: number;
}

// OpenRouter answering each call in turn; returns the stub to read the request bodies.
function stubOpenRouter(...answers: Answer[]) {
  const fetch = vi.fn(async () => {
    const answer = answers.shift()!;
    return Response.json({
      provider: 'OpenAI',
      choices: [
        {
          finish_reason: 'tool_calls',
          message: { content: answer.content ?? null, tool_calls: answer.tool_calls },
        },
      ],
      usage: { prompt_tokens: answer.tokens ?? 1000, completion_tokens: 100, cost: 0.0001 },
    });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const sentBody = (fetch: ReturnType<typeof stubOpenRouter>, call = 0) =>
  JSON.parse(String((fetch.mock.calls[call] as unknown as [string, RequestInit])[1].body)) as {
    messages: unknown[];
    tools: { type: string; function: { name: string; parameters: unknown } }[];
  };

const call = (id: string, name: string, args: object) => ({
  id,
  type: 'function' as const,
  function: { name, arguments: JSON.stringify(args) },
});

function request(contents: LlmRequest['contents']): LlmRequest {
  return {
    contents,
    config: {
      systemInstruction: 'Check the findings.',
      tools: [
        {
          functionDeclarations: [
            {
              name: 'checkVulnerabilities',
              description: 'Known vulnerabilities of a package version.',
              parametersJsonSchema: {
                type: 'object',
                properties: { name: { type: 'string' } },
                required: ['name'],
              },
            },
          ],
        },
      ],
    },
    liveConnectConfig: {},
    toolsDict: {},
  };
}

async function generate(llm: OpenRouterLlm, req: LlmRequest) {
  const responses: LlmResponse[] = [];
  for await (const response of llm.generateContentAsync(req)) responses.push(response);
  return responses;
}

describe('OpenRouterLlm', () => {
  it('sends text, function calls and function responses as OpenAI messages', async () => {
    const fetch = stubOpenRouter({ content: 'done' });
    const llm = new OpenRouterLlm();

    await generate(
      llm,
      request([
        { role: 'user', parts: [{ text: 'Findings: axios 0.21.1 GHSA-new' }] },
        {
          role: 'model',
          parts: [
            { functionCall: { id: 'c1', name: 'checkVulnerabilities', args: { name: 'axios' } } },
          ],
        },
        {
          role: 'user',
          parts: [
            {
              functionResponse: {
                id: 'c1',
                name: 'checkVulnerabilities',
                response: { known: [] },
              },
            },
          ],
        },
      ]),
    );

    const body = sentBody(fetch);
    expect(body.messages).toEqual([
      { role: 'system', content: 'Check the findings.' },
      { role: 'user', content: 'Findings: axios 0.21.1 GHSA-new' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [call('c1', 'checkVulnerabilities', { name: 'axios' })],
      },
      { role: 'tool', tool_call_id: 'c1', content: '{"known":[]}' },
    ]);
    expect(body.tools).toEqual([
      {
        type: 'function',
        function: {
          name: 'checkVulnerabilities',
          description: 'Known vulnerabilities of a package version.',
          parameters: {
            type: 'object',
            properties: { name: { type: 'string' } },
            required: ['name'],
          },
        },
      },
    ]);
  });

  it('returns tool calls as function calls', async () => {
    stubOpenRouter({ tool_calls: [call('c2', 'checkVulnerabilities', { name: 'ky' })] });

    const [response] = await generate(
      new OpenRouterLlm(),
      request([{ role: 'user', parts: [{ text: 'go' }] }]),
    );

    expect(response!.content).toEqual({
      role: 'model',
      parts: [{ functionCall: { id: 'c2', name: 'checkVulnerabilities', args: { name: 'ky' } } }],
    });
  });

  it('writes an ai_usage row per call with the step, the user and the report', async () => {
    stubOpenRouter({ content: 'one' }, { content: 'two' });
    const alice = await signedInUser('alice');
    const llm = new OpenRouterLlm();

    await withUsageUser(alice.id, async () => {
      setUsageReport('00000000-0000-4000-8000-000000000001');
      await generate(llm, request([{ role: 'user', parts: [{ text: 'go' }] }]));
      await generate(llm, request([{ role: 'user', parts: [{ text: 'go' }] }]));
    });

    await vi.waitFor(async () => {
      const rows = await db().execute(
        sql`select source, user_id, report_id from ai_usage order by id`,
      );
      expect(rows.rows).toEqual([
        {
          source: 'watch_investigation',
          user_id: alice.id,
          report_id: '00000000-0000-4000-8000-000000000001',
        },
        {
          source: 'watch_step',
          user_id: alice.id,
          report_id: '00000000-0000-4000-8000-000000000001',
        },
      ]);
    });
  });

  it('refuses a further call once the investigation has used 60,000 tokens', async () => {
    const fetch = stubOpenRouter({ content: 'big', tokens: 60_000 }, { content: 'never' });
    const llm = new OpenRouterLlm();
    const req = request([{ role: 'user', parts: [{ text: 'go' }] }]);
    await generate(llm, req);

    await expect(generate(llm, req)).rejects.toThrow(/60000 token/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
