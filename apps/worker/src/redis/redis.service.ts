import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { redisConnection } from '@lomi/shared';
import { Redis } from 'ioredis';
import type { EnvironmentVariables } from '../config/env.validation.js';

/**
 * One ioredis client per process (BullMQ 6 under native ESM needs a constructed client).
 * Each BullMQ Worker duplicates it for its blocking connection. Quit runs in
 * onApplicationShutdown, after @nestjs/bullmq has closed the workers (onModuleDestroy).
 */
@Injectable()
export class RedisService implements OnApplicationShutdown {
  readonly client: Redis;

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    this.client = new Redis(redisConnection(config.get('REDIS_URL', { infer: true })));
  }

  async onApplicationShutdown(): Promise<void> {
    await this.client.quit().catch(() => this.client.disconnect());
  }
}
