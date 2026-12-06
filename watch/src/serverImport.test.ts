import { expect, test } from 'vitest';
import { runTool } from 'server/tools.js';

// The watch package reaches the server's code through the workspace package, not a copy.
test('imports the server tool layer', () => {
  expect(runTool).toBeTypeOf('function');
});
