import { defineConfig } from 'tsup';

export default defineConfig({
  entry: { main: 'src/main.ts', migrate: 'scripts/migrate.ts', purge: 'scripts/purge.ts', 'review-start': 'scripts/review-start.ts' },
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  sourcemap: true,
  clean: true,
  // Bundle workspace packages (they ship TS source); keep npm deps external.
  noExternal: [/^@visapath\//],
});
