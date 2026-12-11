import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { CSRF_HEADER } from '@dss/shared';
import { AppModule } from './app.module.js';
import { configureApp, DOCS_PATH } from './app.setup.js';
import { SESSION_COOKIE } from './auth/session-cookie.js';
import { trustProxyValue } from './config/env.validation.js';
import { serveWebApp } from './web-app.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService);

  configureApp(app, { trustProxy: trustProxyValue(config.get('TRUST_PROXY')) });

  // Module 3 of the DSS Portal: also serve the built web app (WEB_DIST_DIR, at WEB_BASE_PATH)
  const webDist = config.get<string>('WEB_DIST_DIR');
  if (webDist) {
    serveWebApp(
      app,
      webDist,
      config.get<string>('WEB_BASE_PATH') || '/m3',
      config.get('COOKIE_SECURE') === 'true',
    );
  }

  // Close the database connection cleanly when the API stops
  app.enableShutdownHooks();

  // OpenAPI documentation page at /api/docs, only where API_DOCS_ENABLED=true (off in production)
  if (config.get('API_DOCS_ENABLED') === 'true') {
    const openApiConfig = new DocumentBuilder()
      .setTitle('DSS Operations Control Tower API')
      .setDescription(
        `Platform core and SOP Workflow Management module.\n\n` +
          `To try change requests here: click Authorize and enter 1 for ${CSRF_HEADER}. ` +
          `After POST /api/auth/login the browser keeps the ${SESSION_COOKIE} cookie by itself.`,
      )
      .setVersion('0.2.0')
      // No cookie scheme on purpose: the docs page would write whatever is typed into it
      // over the real dss_session cookie. The browser sends the session cookie by itself.
      .addApiKey({ type: 'apiKey', in: 'header', name: CSRF_HEADER }, 'csrf')
      .addSecurityRequirements('csrf')
      .build();
    const document = SwaggerModule.createDocument(app, openApiConfig);
    SwaggerModule.setup(DOCS_PATH, app, document, {
      swaggerOptions: { persistAuthorization: true, withCredentials: true },
    });
  }

  const port = Number(config.get('API_PORT') ?? 3000);
  await app.listen(port);
  Logger.log(`API running on http://localhost:${port}/api`, 'Bootstrap');
}
await bootstrap();
