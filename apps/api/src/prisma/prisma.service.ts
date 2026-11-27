import { Injectable, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import type { EnvironmentVariables } from '../config/env.validation.js';
import { PrismaClient } from '../generated/prisma/client.js';

/**
 * The Prisma client as a Nest provider: `this.prisma.document.findMany()`,
 * `this.prisma.$transaction(async (tx) => …)`.
 * Gaps must be written with `Prisma.DbNull` (SQL NULL) — the DB rejects a JSON-literal null.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnApplicationShutdown {
  constructor(config: ConfigService<EnvironmentVariables, true>) {
    // Prisma 7: the query engine talks to Postgres through the `pg` driver adapter.
    super({ adapter: new PrismaPg({ connectionString: config.get('DATABASE_URL', { infer: true }) }) });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async isHealthy(timeoutMs = 1000): Promise<boolean> {
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs).unref());
    try {
      await Promise.race([this.$queryRaw`SELECT 1`, timeout]);
      return true;
    } catch {
      return false;
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.$disconnect();
  }
}
