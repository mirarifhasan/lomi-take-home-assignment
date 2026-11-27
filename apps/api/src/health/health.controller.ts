import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import type { HandlerResult, HealthData } from '@lomi/shared';
import type { Response } from 'express';
import { HealthService } from './health.service.js';

@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get()
  async check(@Res({ passthrough: true }) res: Response): Promise<HandlerResult<HealthData>> {
    const { healthy, data } = await this.health.check();
    // ResponseInterceptor reads the status after the handler, so 503 reaches the envelope.
    if (!healthy) res.status(HttpStatus.SERVICE_UNAVAILABLE);
    return { message: healthy ? 'Healthy' : 'Unhealthy', data };
  }
}
