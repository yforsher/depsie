// Runs the AI calls through Claude Code (`claude -p`) on the signed-in subscription instead of
// OpenRouter, to compare models without API cost (docs/evals.md). Evals only.
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ModelAnswer, ModelClient } from '../openrouter.js';

// --safe-mode keeps CLAUDE.md, skills, plugins, hooks and MCP servers out of the prompt while still
// using the subscription login (--bare would need an API key).
export function claudeArgs(model: string, system: string, jsonSchema: object) {
  // Zod names draft 2020-12, which Claude Code's schema check does not know; the schema itself is
  // the same without the name.
  const schema: Record<string, unknown> = { ...jsonSchema };
  delete schema.$schema;
  return [
    '-p',
    '--safe-mode',
    '--tools',
    '',
    '--no-session-persistence',
    '--model',
    model,
    '--system-prompt',
    system,
    '--output-format',
    'json',
    '--json-schema',
    JSON.stringify(schema),
  ];
}

interface ClaudeOutput {
  is_error: boolean;
  api_error_status?: number | null;
  result: string;
  structured_output?: unknown;
  total_cost_usd: number;
  usage: {
    input_tokens: number;
    cache_creation_input_tokens: number;
    cache_read_input_tokens: number;
    output_tokens: number;
  };
}

// A refused request (usage limit, outage) throws a plain error, which stops the eval as an
// OpenRouter refusal does. An answer without structured output returns its text, which the
// usual checks then reject as a failed run.
export function parseClaudeOutput(stdout: string): ModelAnswer {
  const output = JSON.parse(stdout) as ClaudeOutput;
  if (output.api_error_status) {
    throw new Error(
      `Claude Code refused the request (${output.api_error_status}): ${output.result}`,
    );
  }
  const { usage } = output;
  return {
    provider: 'claude-code',
    finishReason: 'stop',
    content:
      output.structured_output === undefined
        ? output.result
        : JSON.stringify(output.structured_output),
    usage: {
      prompt_tokens:
        usage.input_tokens + usage.cache_creation_input_tokens + usage.cache_read_input_tokens,
      completion_tokens: usage.output_tokens,
      // List price of the same tokens; the subscription is not billed per call.
      cost: output.total_cost_usd,
    },
  };
}

// The report deadline is not applied: the question is answer quality, and time is recorded.
export function claudeCliClient(model: string): ModelClient {
  // An empty folder, so no project files or settings are picked up.
  const cwd = mkdtempSync(join(tmpdir(), 'depsie-eval-'));
  return {
    model,
    call: (system, user, jsonSchema) =>
      new Promise((resolve, reject) => {
        const child = spawn('claude', claudeArgs(model, system, jsonSchema), { cwd });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => (stdout += chunk));
        child.stderr.on('data', (chunk) => (stderr += chunk));
        child.on('error', reject);
        child.on('close', (code) => {
          try {
            resolve(parseClaudeOutput(stdout));
          } catch (error) {
            reject(stdout ? error : new Error(`claude exited with ${code}: ${stderr}`));
          }
        });
        child.stdin.end(user);
      }),
  };
}
