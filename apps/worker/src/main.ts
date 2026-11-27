import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module.js';

// No HTTP server: the worker only consumes BullMQ queues and calls the API's internal endpoints.
async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  // SIGTERM -> @nestjs/bullmq closes workers first (in-flight jobs finish), then Redis quits.
  // If we are killed anyway, BullMQ's lock expires and the job is re-delivered; the API fences duplicates.
  app.enableShutdownHooks();
  Logger.log('Worker started', 'Bootstrap');
}

await bootstrap();
