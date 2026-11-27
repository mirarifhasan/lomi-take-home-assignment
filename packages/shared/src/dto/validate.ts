import { type ClassConstructor, plainToInstance } from 'class-transformer';
import { type ValidationError, validateSync } from 'class-validator';

/** Flatten nested class-validator errors into "path: message" strings. */
export function flattenValidationErrors(errors: ValidationError[], parent = ''): string[] {
  return errors.flatMap((e) => {
    const path = parent ? `${parent}.${e.property}` : e.property;
    const own = Object.values(e.constraints ?? {}).map((m) => `${path}: ${m}`);
    return [...own, ...flattenValidationErrors(e.children ?? [], path)];
  });
}

/** class-validator errors for a plain object against a DTO class (unknown keys are errors). */
export function validateObject<T extends object>(cls: ClassConstructor<T>, plain: unknown): ValidationError[] {
  return validateSync(plainToInstance(cls, plain), { whitelist: true, forbidNonWhitelisted: true });
}

/**
 * Validate an untrusted plain object (e.g. a BullMQ job payload) against a DTO class.
 * Outside HTTP there is no ValidationPipe, so the worker calls this directly.
 */
export function validatePlain<T extends object>(cls: ClassConstructor<T>, plain: unknown): T {
  const instance = plainToInstance(cls, plain);
  const errors = validateSync(instance, { whitelist: true, forbidNonWhitelisted: true });
  if (errors.length) throw new Error(`Invalid ${cls.name}: ${flattenValidationErrors(errors).join('; ')}`);
  return instance;
}
