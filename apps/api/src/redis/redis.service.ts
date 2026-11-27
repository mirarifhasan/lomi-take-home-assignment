import { Injectable, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { redisConnection } from '@lomi/shared';
import { Redis } from 'ioredis';
import type { EnvironmentVariables } from '../config/env.validation.js';

/**
 * One ioredis client per process, shared by BullMQ (which needs a constructed client under
 * native ESM) and health checks. Quit runs in onApplicationShutdown; queues never own this client.
 */
@Injectable()
export class RedisService implements OnModuleInit, OnApplicationShutdown {
  /**
   * BullMQ needs `maxRetriesPerRequest: null`, so while Redis is down commands would wait in
   * ioredis' offline queue forever — and an upload must never hang on Redis. commandTimeout
   * rejects any command (queued or in flight) after this long. Safe here because the API only
   * produces/inspects jobs; the worker (blocking BZPOPMIN) must NOT set it.
   */
  private static readonly COMMAND_TIMEOUT_MS = 2_000;

  readonly client: Redis;

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    this.client = new Redis({
      ...redisConnection(config.get('REDIS_URL', { infer: true })),
      commandTimeout: RedisService.COMMAND_TIMEOUT_MS,
    });
  }

  /**
   * Boot waits for Redis once (like Prisma's $connect for Postgres): BullMQ's first use of the
   * client waits for 'ready' with no bound. After boot, outages are bounded by commandTimeout.
   */
  async onModuleInit(): Promise<void> {
    if (this.client.status !== 'ready') {
      await new Promise<void>((resolve) => this.client.once('ready', () => resolve()));
    }
  }

  async isHealthy(): Promise<boolean> {
    try {
      return (await this.client.ping()) === 'PONG';
    } catch {
      return false;
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.client.quit().catch(() => this.client.disconnect());
  }
}
