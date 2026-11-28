import { Body, Controller, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import type {
  CompleteLlmResult,
  CompleteParseResult,
  HandlerResult,
  StartAttemptResult,
} from '@lomi/shared';
import { CompleteLlmDto, CompleteParseDto, FailAttemptDto, StartAttemptDto } from '@lomi/shared/dto';
import { InternalTokenGuard } from '../../common/guards/internal-token.guard.js';
import { AttemptsService } from '../services/attempts.service.js';
import { FinalizeService } from '../services/finalize.service.js';

/**
 * Worker -> API callbacks (not exposed through the web proxy). All idempotent and fenced:
 * 409 = "this attempt is no longer current — stop and change nothing".
 */
@Controller({ path: 'internal/attempts', version: '1' })
@UseGuards(InternalTokenGuard)
export class InternalAttemptsController {
  constructor(
    private readonly attempts: AttemptsService,
    private readonly finalize: FinalizeService,
  ) {}

  @Post(':id/start')
  @HttpCode(HttpStatus.OK)
  async start(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: StartAttemptDto,
  ): Promise<HandlerResult<StartAttemptResult>> {
    const data = await this.attempts.start(id, body);
    return { message: 'Attempt started', data };
  }

  @Post(':id/complete/parse')
  @HttpCode(HttpStatus.OK)
  async completeParse(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CompleteParseDto,
  ): Promise<HandlerResult<CompleteParseResult>> {
    const data = await this.attempts.completeParse(id, body);
    return { message: 'Parse recorded', data };
  }

  @Post(':id/complete/llm')
  @HttpCode(HttpStatus.OK)
  async completeLlm(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CompleteLlmDto,
  ): Promise<HandlerResult<CompleteLlmResult>> {
    const data = await this.finalize.completeLlm(id, body);
    return { message: 'Extraction recorded', data };
  }

  @Post(':id/fail')
  @HttpCode(HttpStatus.OK)
  async fail(@Param('id', ParseUUIDPipe) id: string, @Body() body: FailAttemptDto): Promise<HandlerResult<null>> {
    await this.attempts.fail(id, body);
    return { message: 'Failure recorded', data: null };
  }
}
