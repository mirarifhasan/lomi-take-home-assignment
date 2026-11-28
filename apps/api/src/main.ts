import 'reflect-metadata';
import { Logger, VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import type { EnvironmentVariables } from './config/env.validation.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // LLM callbacks carry the prompt + raw response; Express's 100kb default is too tight.
  app.useBodyParser('json', { limit: '5mb' });
  // URI versioning (/v1/...). Each controller declares its own version, and a single route can
  // move ahead with @Version('2'), so endpoints version independently.
  app.enableVersioning({ type: VersioningType.URI });
  app.enableShutdownHooks();

  const port = app.get<ConfigService<EnvironmentVariables, true>>(ConfigService).get('PORT', { infer: true });
  await app.listen(port, '0.0.0.0');
  Logger.log(`API listening on :${port}`, 'Bootstrap');
}

await bootstrap();
