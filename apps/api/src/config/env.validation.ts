import path from 'node:path';
import { flattenValidationErrors } from '@lomi/shared/dto';
import { plainToInstance, Type } from 'class-transformer';
import { IsIn, IsInt, IsPositive, IsString, Matches, Min, MinLength, validateSync } from 'class-validator';

/** Typed, validated env. Use as `ConfigService<EnvironmentVariables, true>`. */
export class EnvironmentVariables {
  @IsIn(['development', 'test', 'production'])
  NODE_ENV: 'development' | 'test' | 'production' = 'development';

  @Type(() => Number)
  @IsInt()
  @IsPositive()
  PORT = 3001;

  @Matches(/^postgres(ql)?:\/\//, { message: 'DATABASE_URL must be a postgres:// URL' })
  DATABASE_URL = 'postgresql://lomi:lomi@localhost:5442/lomi';

  @Matches(/^rediss?:\/\//, { message: 'REDIS_URL must be a redis:// URL' })
  REDIS_URL = 'redis://localhost:6389';

  /** Absolute path after validation (env value may be relative to the app's cwd). */
  @IsString()
  @MinLength(1)
  STORAGE_ROOT = '../../storage';

  @IsString()
  @MinLength(8)
  INTERNAL_TOKEN = 'dev-internal-token';

  /** How often the reconciler compares Postgres with BullMQ. 0 disables it (tests call it directly). */
  @Type(() => Number)
  @IsInt()
  @Min(0)
  RECONCILE_INTERVAL_MS = 15_000;

  /** Absolute after validation. The brief's fixtures (seed source). */
  @IsString()
  @MinLength(1)
  FIXTURES_DIR = '../../fixtures';
}

/** Passed to ConfigModule.forRoot({ validate }). Fails fast at boot on bad env. */
export function validateEnv(config: Record<string, unknown>): EnvironmentVariables {
  const env = plainToInstance(EnvironmentVariables, config, {
    exposeDefaultValues: true,
    enableImplicitConversion: true,
  });
  const errors = validateSync(env);
  if (errors.length) throw new Error(`Invalid environment: ${flattenValidationErrors(errors).join('; ')}`);
  env.STORAGE_ROOT = path.resolve(env.STORAGE_ROOT);
  env.FIXTURES_DIR = path.resolve(env.FIXTURES_DIR);
  return env;
}
