import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { QUEUES } from '@lomi/shared';
import { HttpClientsModule } from '../common/http-clients/http-clients.module.js';
import type { EnvironmentVariables } from '../config/env.validation.js';
import { EXTRACTOR } from './constants/llm.constants.js';
import { LlmProcessor } from './processors/llm.processor.js';
import { AnthropicExtractor } from './services/anthropic-extractor.service.js';
import { FakeExtractor } from './services/fake-extractor.service.js';
import { PromptService } from './services/prompt.service.js';

@Module({
  imports: [BullModule.registerQueue({ name: QUEUES.llm }), HttpClientsModule],
  providers: [
    LlmProcessor,
    PromptService,
    AnthropicExtractor,
    FakeExtractor,
    {
      provide: EXTRACTOR,
      inject: [ConfigService, AnthropicExtractor, FakeExtractor],
      useFactory: (config: ConfigService<EnvironmentVariables, true>, anthropic: AnthropicExtractor, fake: FakeExtractor) =>
        config.get('LLM_PROVIDER', { infer: true }) === 'fake' ? fake : anthropic,
    },
  ],
})
export class LlmModule {}
