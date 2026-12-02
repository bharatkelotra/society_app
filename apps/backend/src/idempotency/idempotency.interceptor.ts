import {
  CallHandler,
  ExecutionContext,
  HttpStatus,
  Injectable,
  NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import type { Request, Response } from 'express';
import { Observable, from, throwError } from 'rxjs';
import { catchError, mergeMap, tap } from 'rxjs/operators';
import { AppError } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';

export const IDEMPOTENT = 'idempotent';

/** Mark a POST handler as requiring an `Idempotency-Key` header (payments, collections, disbursement, reversals). */
export const Idempotent = () => SetMetadata(IDEMPOTENT, true);

const KEY_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

/**
 * Replays the stored response when the same key + same body is sent again, rejects the same key with a different
 * body (409 idempotency_key_reuse), and rejects a concurrent duplicate while the first is still running.
 * A failed first attempt releases the key so the client can retry.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const enabled = this.reflector.getAllAndOverride<boolean>(IDEMPOTENT, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!enabled) return next.handle();

    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const user = req.user;
    if (!user) return next.handle(); // auth guard already rejected unauthenticated calls

    const key = req.headers['idempotency-key'];
    if (typeof key !== 'string' || !KEY_PATTERN.test(key)) {
      throw new AppError(
        'idempotency_key_required',
        'A valid Idempotency-Key header (8-128 chars: letters, digits, _ -) is required',
        HttpStatus.BAD_REQUEST,
      );
    }

    const endpoint = `${req.method} ${req.route?.path ?? req.path}`;
    const requestHash = createHash('sha256')
      .update(JSON.stringify({ u: user.id, p: req.originalUrl, b: req.body ?? null }))
      .digest('hex');

    return from(this.claim(user.societyId, key, endpoint, requestHash)).pipe(
      mergeMap((existing) => {
        if (existing) {
          res.status(existing.status);
          res.setHeader('Idempotent-Replayed', 'true');
          return from([existing.body]);
        }
        return next.handle().pipe(
          mergeMap((body) =>
            from(
              this.prisma.idempotencyKey
                .update({
                  where: { societyId_key_endpoint: { societyId: user.societyId, key, endpoint } },
                  data: {
                    responseStatus: res.statusCode,
                    responseBody: (body ?? null) as Prisma.InputJsonValue,
                  },
                })
                .then(() => body),
            ),
          ),
          catchError((err) =>
            from(
              this.prisma.idempotencyKey
                .deleteMany({ where: { societyId: user.societyId, key, endpoint, responseStatus: null } })
                .then(() => {
                  throw err;
                }),
            ),
          ),
        );
      }),
      tap({ error: () => undefined }),
      catchError((e) => throwError(() => e)),
    );
  }

  /** Returns a stored response to replay, or null when this request owns the key and should execute. */
  private async claim(
    societyId: string,
    key: string,
    endpoint: string,
    requestHash: string,
  ): Promise<{ status: number; body: unknown } | null> {
    try {
      await this.prisma.idempotencyKey.create({ data: { societyId, key, endpoint, requestHash } });
      return null;
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== 'P2002') throw e;
    }
    const existing = await this.prisma.idempotencyKey.findUnique({
      where: { societyId_key_endpoint: { societyId, key, endpoint } },
    });
    if (!existing) return this.claim(societyId, key, endpoint, requestHash); // released between calls
    if (existing.requestHash !== requestHash) {
      throw new AppError(
        'idempotency_key_reuse',
        'This Idempotency-Key was already used with a different request',
        HttpStatus.CONFLICT,
      );
    }
    if (existing.responseStatus === null) {
      throw new AppError(
        'request_in_progress',
        'A request with this Idempotency-Key is still being processed',
        HttpStatus.CONFLICT,
      );
    }
    return { status: existing.responseStatus, body: existing.responseBody };
  }
}
