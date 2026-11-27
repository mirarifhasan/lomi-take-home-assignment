import { validatePlain } from '@lomi/shared/dto';
import { type Job, UnrecoverableError } from 'bullmq';
import type { ClassConstructor } from 'class-transformer';

/** Validate job.data against its DTO. A malformed payload is permanent: retrying can't fix it. */
export function jobPayload<T extends object>(cls: ClassConstructor<T>, job: Job): T {
  try {
    return validatePlain(cls, job.data);
  } catch (err) {
    throw new UnrecoverableError((err as Error).message);
  }
}
