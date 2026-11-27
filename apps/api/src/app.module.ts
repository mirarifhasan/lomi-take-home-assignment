import path from 'node:path';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { QUEUES } from '@lomi/shared';
import { validateEnv } from './config/env.validation.js';
import { HealthModule } from './health/health.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { RedisModule } from './redis/redis.module.js';
import { RedisService } from './redis/redis.service.js';
import { StorageModule } from './storage/storage.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      // Local dev reads the repo-root .env; in Docker the file is absent and env comes from compose.
      envFilePath: path.resolve('../../.env'),
      validate: validateEnv,
    }),
    PrismaModule,
    StorageModule,
    RedisModule,
    BullModule.forRootAsync({
      inject: [RedisService],
      useFactory: (redis: RedisService) => ({ connection: redis.client }),
    }),
    // The API only produces jobs (and inspects them in the reconciler); the worker consumes.
    BullModule.registerQueue({ name: QUEUES.parse }, { name: QUEUES.llm }),
    HealthModule,
  ],
})
export class AppModule {}
