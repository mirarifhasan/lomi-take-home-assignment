import { Injectable, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import type { EnvironmentVariables } from '../config/env.validation.js';
import { type Prisma, PrismaClient } from '../generated/prisma/client.js';

/**
 * The Prisma client as a Nest provider: `this.prisma.document.findMany()`,
 * `this.prisma.$transaction(async (tx) => …)`.
 * Gaps must be written with `Prisma.DbNull` (SQL NULL) — the DB rejects a JSON-literal null.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnApplicationShutdown {
  private static readonly CONNECTION_TIMEOUT_MS = 2_000;

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    // Prisma 7: the query engine talks to Postgres through the `pg` driver adapter. The connect
    // timeout makes queries fail fast (instead of hanging) while Postgres is unreachable.
    super({
      adapter: new PrismaPg({
        connectionString: config.get('DATABASE_URL', { infer: true }),
        connectionTimeoutMillis: PrismaService.CONNECTION_TIMEOUT_MS,
      }),
    });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async isHealthy(): Promise<boolean> {
    try {
      await this.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Per-document mutex: a row lock on `documents`, held until the transaction ends. Every state
   * change of a document's versions, attempts, values and reviews takes it first, so callbacks,
   * the reconciler, uploads and reviews on the same document are serialized (no lost review, no
   * double finalize). Raw SQL because Prisma has no `SELECT … FOR UPDATE`.
   */
  async lockDocument(tx: Prisma.TransactionClient, documentId: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM documents WHERE id = ${documentId} FOR UPDATE`;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.$disconnect();
  }
}
