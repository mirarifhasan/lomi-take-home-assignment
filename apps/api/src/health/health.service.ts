import { constants } from 'node:fs';
import { access, mkdir } from 'node:fs/promises';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { HealthData } from '@lomi/shared';
import type { EnvironmentVariables } from '../config/env.validation.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../redis/redis.service.js';

@Injectable()
export class HealthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  async check(): Promise<{ healthy: boolean; data: HealthData }> {
    const [postgres, redis, storage] = await Promise.all([
      this.prisma.isHealthy(),
      this.redis.isHealthy(),
      this.storageWritable(),
    ]);
    return {
      healthy: postgres && redis && storage,
      data: { postgres: this.toStatus(postgres), redis: this.toStatus(redis), storage: this.toStatus(storage) },
    };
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

  private toStatus(up: boolean): 'up' | 'down' {
    return up ? 'up' : 'down';
  }
}
