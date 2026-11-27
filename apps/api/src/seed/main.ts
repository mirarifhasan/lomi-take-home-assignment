import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { SeedModule } from './seed.module.js';
import { SeedService } from './seed.service.js';

// `prisma db seed` (see prisma.config.ts) or `node dist/seed/main.js`. Run after `prisma migrate deploy`.
async function seed(): Promise<void> {
  const app = await NestFactory.createApplicationContext(SeedModule, { logger: ['log', 'warn', 'error'] });
  try {
    await app.get(SeedService).run();
  } finally {
    await app.close();
  }
}

seed().catch((err: unknown) => {
  Logger.error(err instanceof Error ? err.stack : String(err), 'Seed');
  process.exit(1);
});
