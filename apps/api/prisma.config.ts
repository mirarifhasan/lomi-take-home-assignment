import { config } from 'dotenv';
import { defineConfig } from 'prisma/config';

// Prisma 7 does not auto-load .env. Local dev: repo-root .env (CLI runs from apps/api).
// Docker: no file; env comes from compose. A missing file is not an error.
config({ path: '../../.env', quiet: true });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    // Compiled seed (src/seed/main.ts) so the same command works in the production image.
    seed: 'node dist/seed/main.js',
  },
  datasource: {
    // `prisma generate` never connects; the fallback keeps it working in image builds without a DB.
    url: process.env.DATABASE_URL ?? 'postgresql://lomi:lomi@localhost:5442/lomi',
  },
});
