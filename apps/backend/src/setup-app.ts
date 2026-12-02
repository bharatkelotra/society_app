import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { raw } from 'express';
import { requestIdMiddleware } from './common/request-id.middleware';
import { MAX_PROOF_BYTES } from './uploads/uploads.service';

/** Shared by main.ts and e2e tests so tests exercise the real HTTP setup. */
export function setupApp(app: INestApplication, opts: { swagger?: boolean } = {}): void {
  app.setGlobalPrefix('api/v1');
  app.use(requestIdMiddleware);
  // Payment screenshots arrive as a raw image body (no multipart parsing needed).
  app.use('/api/v1/uploads/payment-proof', raw({ type: ['image/*', 'application/octet-stream'], limit: MAX_PROOF_BYTES }));
  if (opts.swagger) {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Society Management API').setVersion('1').addBearerAuth().build(),
    );
    SwaggerModule.setup('api/docs', app, doc);
  }
}
