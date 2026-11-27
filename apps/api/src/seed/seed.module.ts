import path from 'node:path';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnv } from '../config/env.validation.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { SeedService } from './seed.service.js';

/** Minimal context for the seed command: config + DB + storage, no HTTP, no queues. */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: path.resolve('../../.env'),
      validate: validateEnv,
    }),
    PrismaModule,
    StorageModule,
  ],
  providers: [SeedService],
})
export class SeedModule {}
