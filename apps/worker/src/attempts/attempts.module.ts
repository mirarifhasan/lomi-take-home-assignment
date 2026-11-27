import { Global, Module } from '@nestjs/common';
import { HttpClientsModule } from '../common/http-clients/http-clients.module.js';
import { AttemptRunnerService } from './services/attempt-runner.service.js';

/** The per-attempt lifecycle around a stage (start -> work -> complete / fail). */
@Global()
@Module({
  imports: [HttpClientsModule],
  providers: [AttemptRunnerService],
  exports: [AttemptRunnerService],
})
export class AttemptsModule {}
