import { constants } from 'node:fs';
import { access, mkdir } from 'node:fs/promises';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { HealthData } from '@lomi/shared';
import type { EnvironmentVariables } from '../config/env.validation.js';
import { RedisService } from '../redis/redis.service.js';

@Injectable()
export class HealthService {
  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  // Postgres check is added with the Prisma module (M1).
  async check(): Promise<{ healthy: boolean; data: HealthData }> {
    const [redis, storage] = await Promise.all([this.redis.isHealthy(), this.storageWritable()]);
    const data: HealthData = { redis: redis ? 'up' : 'down', storage: storage ? 'up' : 'down' };
    return { healthy: redis && storage, data };
  }

  private async storageWritable(): Promise<boolean> {
    const root = this.config.get('STORAGE_ROOT', { infer: true });
    try {
      await mkdir(root, { recursive: true });
      await access(root, constants.W_OK);
      return true;
    } catch {
      return false;
    }
  }
}
