import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { redisConnection } from '@lomi/shared';
import { Redis } from 'ioredis';
import type { EnvironmentVariables } from '../config/env.validation.js';

/**
 * One ioredis client per process, shared by BullMQ (which needs a constructed client under
 * native ESM) and health checks. Quit runs in onApplicationShutdown, after @nestjs/bullmq has
 * closed workers (onModuleDestroy); queues never own this shared client.
 */
@Injectable()
export class RedisService implements OnApplicationShutdown {
  readonly client: Redis;

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    this.client = new Redis(redisConnection(config.get('REDIS_URL', { infer: true })));
  }

  /** Bounded ping: commands queue forever while Redis is down (maxRetriesPerRequest: null). */
  async isHealthy(timeoutMs = 1000): Promise<boolean> {
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs).unref());
    try {
      return (await Promise.race([this.client.ping(), timeout])) === 'PONG';
    } catch {
      return false;
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.client.quit().catch(() => this.client.disconnect());
  }
}
