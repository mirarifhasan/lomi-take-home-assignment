import path from 'node:path';
import { ATTEMPT_STAGES, type AttemptStage } from '@lomi/shared';
import { flattenValidationErrors } from '@lomi/shared/dto';
import { plainToInstance, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsPositive, IsString, Matches, MinLength, validateSync } from 'class-validator';

/** Typed, validated env. Use as `ConfigService<EnvironmentVariables, true>`. */
export class EnvironmentVariables {
  @IsIn(['development', 'test', 'production'])
  NODE_ENV: 'development' | 'test' | 'production' = 'development';

  @Matches(/^rediss?:\/\//, { message: 'REDIS_URL must be a redis:// URL' })
  REDIS_URL = 'redis://localhost:6389';

  @Matches(/^https?:\/\//, { message: 'API_INTERNAL_URL must be an http(s) URL' })
  API_INTERNAL_URL = 'http://localhost:3001';

  @IsString()
  @MinLength(8)
  INTERNAL_TOKEN = 'dev-internal-token';

  /** Absolute after validation. The worker writes only parsed.txt under it. */
  @IsString()
  @MinLength(1)
  STORAGE_ROOT = '../../storage';

  /** Which consumers this process runs; lets parse and llm scale as separate containers. */
  @Matches(/^(parse|llm)(,(parse|llm))*$/, { message: 'WORKER_QUEUES must be a comma list of parse,llm' })
  WORKER_QUEUES = 'parse,llm';

  @Type(() => Number)
  @IsInt()
  @IsPositive()
  PARSE_CONCURRENCY = 4;

  @Type(() => Number)
  @IsInt()
  @IsPositive()
  LLM_CONCURRENCY = 2;

  @IsIn(['anthropic', 'fake'])
  LLM_PROVIDER: 'anthropic' | 'fake' = 'anthropic';

  @IsString()
  @MinLength(1)
  LLM_MODEL = 'claude-opus-5-5';

  @IsOptional()
  @IsString()
  ANTHROPIC_API_KEY?: string;
}

export function validateEnv(config: Record<string, unknown>): EnvironmentVariables {
  const env = plainToInstance(EnvironmentVariables, config, {
    exposeDefaultValues: true,
    enableImplicitConversion: true,
  });
  const errors = validateSync(env);
  if (errors.length) throw new Error(`Invalid environment: ${flattenValidationErrors(errors).join('; ')}`);
  env.STORAGE_ROOT = path.resolve(env.STORAGE_ROOT);
  return env;
}

/** Used by ConditionalModule before ConfigService exists; reads the raw (already loaded) env. */
export function enabledQueues(env: NodeJS.ProcessEnv): AttemptStage[] {
  const raw = (env.WORKER_QUEUES ?? 'parse,llm').split(',').map((q) => q.trim());
  return ATTEMPT_STAGES.filter((stage) => raw.includes(stage));
}
