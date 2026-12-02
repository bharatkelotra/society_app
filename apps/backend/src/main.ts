import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { loadEnv } from './config/env';
import { setupApp } from './setup-app';

async function bootstrap() {
  const env = loadEnv(); // fail fast on bad config
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Behind Caddy on the server: trust the first proxy so req.ip is the real client address.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.enableShutdownHooks();
  setupApp(app, { swagger: env.NODE_ENV !== 'production' });
  await app.listen(env.PORT, '0.0.0.0');
  new Logger('Bootstrap').log(`API listening on :${env.PORT} (${env.NODE_ENV})`);
}
void bootstrap();
