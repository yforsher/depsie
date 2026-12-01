import { describe, expect, it } from 'vitest';
import { claudeArgs, parseClaudeOutput } from './claudeCli.js';

describe('claudeArgs', () => {
  it('runs one answer with no tools, no customizations and the given prompt and schema', () => {
    const args = claudeArgs('claude-opus-5-5', 'system text', { type: 'object' });
    expect(args).toEqual([
      '-p',
      '--safe-mode',
      '--tools',
      '',
      '--no-session-persistence',
      '--model',
      'claude-opus-5-5',
      '--system-prompt',
      'system text',
      '--output-format',
      'json',
      '--json-schema',
      '{"type":"object"}',
    ]);
  });

  it('leaves out the $schema draft that Zod adds, which Claude Code rejects', () => {
    const schema = { $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object' };
    expect(claudeArgs('claude-opus-5-5', 'system', schema).at(-1)).toBe('{"type":"object"}');
  });
});

describe('parseClaudeOutput', () => {
  const output = {
    is_error: false,
    result: '{"packages":["zod"]}',
    structured_output: { packages: ['zod'] },
    total_cost_usd: 0.0106,
    usage: {
      input_tokens: 2,
      cache_creation_input_tokens: 1172,
      cache_read_input_tokens: 10,
      output_tokens: 62,
    },
  };

  it('returns the structured output as content, with all input tokens counted', () => {
    expect(parseClaudeOutput(JSON.stringify(output))).toEqual({
      provider: 'claude-code',
      finishReason: 'stop',
      content: '{"packages":["zod"]}',
      usage: { prompt_tokens: 1184, completion_tokens: 62, cost: 0.0106 },
    });
  });

  it('returns the result text when there is no structured output, so the checks reject it', () => {
    const failed: Partial<typeof output> = { ...output, result: 'I cannot do that' };
    delete failed.structured_output;
    expect(parseClaudeOutput(JSON.stringify(failed)).content).toBe('I cannot do that');
  });

  it('throws a plain error when the request was refused, which stops the eval', () => {
    const refused = { ...output, is_error: true, api_error_status: 429, result: 'Usage limit' };
    expect(() => parseClaudeOutput(JSON.stringify(refused))).toThrow(
      'Claude Code refused the request (429): Usage limit',
    );
  });
});
