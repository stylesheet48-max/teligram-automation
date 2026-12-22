// Vitest config for LinkFlow Bot backend tests.
// The tests run the real modules in tgcloud/ against an in-memory SDK mock
// (tests/mocks/sdk.js + node:sqlite-backed builder in tests/mocks/db-engine.js).

import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const r = (p) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^sdk\/db$/, replacement: r('./tests/mocks/sdk-db.js') },
      { find: /^sdk$/, replacement: r('./tests/mocks/sdk.js') },
    ],
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.js'],
    reporters: ['default'],
    testTimeout: 20000,
  },
});
