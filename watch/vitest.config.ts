import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Tests run the server's TypeScript sources directly, so they need no server build first.
const serverSrc = fileURLToPath(new URL('../server/src/', import.meta.url));

export default defineConfig({
  resolve: {
    alias: [{ find: /^server\/(.*)\.js$/, replacement: `${serverSrc}$1.ts` }],
  },
});
