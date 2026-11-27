import { Module } from '@nestjs/common';
import { InternalApiClient } from './internal-api/internal-api.client.js';

/** Outbound HTTP clients. Imported by whichever module needs one. */
@Module({
  providers: [InternalApiClient],
  exports: [InternalApiClient],
})
export class HttpClientsModule {}
