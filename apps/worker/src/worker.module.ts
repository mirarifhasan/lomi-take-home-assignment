import path from 'node:path';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConditionalModule, ConfigModule } from '@nestjs/config';
import { AttemptsModule } from './attempts/attempts.module.js';
import { enabledQueues, validateEnv } from './config/env.validation.js';
import { LlmModule } from './llm/llm.module.js';
import { ParseModule } from './parse/parse.module.js';
import { RedisModule } from './redis/redis.module.js';
import { RedisService } from './redis/redis.service.js';
import { StorageModule } from './storage/storage.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: path.resolve('../../.env'),
      validate: validateEnv,
    }),
    RedisModule,
    StorageModule,
    AttemptsModule,
    BullModule.forRootAsync({
      inject: [RedisService],
      useFactory: (redis: RedisService) => ({ connection: redis.client }),
    }),
    // WORKER_QUEUES=parse,llm (default) runs both; set one to scale stages as separate containers.
    ConditionalModule.registerWhen(ParseModule, (env) => enabledQueues(env).includes('parse')),
    ConditionalModule.registerWhen(LlmModule, (env) => enabledQueues(env).includes('llm')),
  ],
})
export class WorkerModule {}
