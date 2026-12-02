import { HttpStatus, PipeTransform } from '@nestjs/common';
import { ZodType, ZodTypeDef } from 'zod';
import { AppError } from './errors';

/** Validates a request body/query against a Zod schema from @society/shared. */
export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T, ZodTypeDef, unknown>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new AppError(
        'validation_failed',
        'Request validation failed',
        HttpStatus.BAD_REQUEST,
        result.error.issues.map((i) => ({ field: i.path.join('.'), issue: i.message })),
      );
    }
    return result.data;
  }
}
