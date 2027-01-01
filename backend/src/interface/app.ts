import 'reflect-metadata';
import {
  Catch, Controller, HttpException, Module, RequestMethod, RequestMapping, Req,
  type ArgumentsHost, type ExceptionFilter, type INestApplication, type Type,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NextFunction, Request, Response } from 'express';
import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AiService } from '../application/ai';
import type { AuthService, PublicUser } from '../application/auth';
import { AppError } from '../domain/errors';
import type { Repository } from '../domain/storage';
import type { MarketData } from '../infrastructure/market-data';
import type { Settings } from '../infrastructure/config';
import type { ModuleRegistry, PluginRoute } from '../modules/registry';

type AuthedRequest = Request & { user?: PublicUser };

interface HttpRoute {
  method: PluginRoute['method'];
  path: string;
  public?: boolean;
  handler(req: AuthedRequest): unknown | Promise<unknown>;
}

export interface AppDependencies {
  settings: Settings;
  repo: Repository;
  auth: AuthService;
  market: MarketData;
  ai: AiService;
  modules: ModuleRegistry;
  frontendDir?: string;
}

@Catch()
export class ErrorFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    let status = 500;
    let message = 'Something went wrong. Please try again.';
    if (error instanceof AppError) {
      status = error.status;
      message = error.message;
    } else if (error instanceof HttpException) {
      status = error.getStatus();
      message = error.message;
    } else {
      const e = error as { status?: number; type?: string } | null;
      if (e?.status === 400 || e?.status === 413) {
        status = e.status;
        message = status === 413 ? 'Request body is too large' : 'Invalid JSON request body';
      } else {
        console.error('Unhandled request error:', error instanceof Error ? error.message : 'Unknown error');
      }
    }
    res.status(status).json({ error: message });
  }
}

export function createController(prefix: string, routes: HttpRoute[], auth: AuthService): Type<unknown> {
  class DynamicController {}
  Controller(prefix)(DynamicController);
  routes.forEach((route, index) => {
    const name = 'handle' + index;
    const fn = async (req: AuthedRequest) => {
      if (!route.public) req.user = await auth.authenticate(req.headers.authorization);
      return route.handler(req);
    };
    Object.defineProperty(DynamicController.prototype, name, { value: fn, writable: true, configurable: true });
    const descriptor = Object.getOwnPropertyDescriptor(DynamicController.prototype, name)!;
    RequestMapping({ path: route.path, method: RequestMethod[route.method] })(DynamicController.prototype, name, descriptor);
    Req()(DynamicController.prototype, name, 0);
  });
  return DynamicController;
}

export async function createApp(deps: AppDependencies): Promise<INestApplication> {
  const { settings, repo, auth } = deps;
  const enabled = deps.modules.enabled(settings.enabledModules);

  const core: HttpRoute[] = [
    {
      method: 'GET', path: 'health', public: true,
      handler: () => ({ status: 'ok', dataMode: settings.dataMode, aiMode: settings.aiMode, database: settings.dbMode }),
    },
    {
      method: 'GET', path: 'auth/demo', public: true,
      handler: () => settings.demoEnabled && settings.nodeEnv !== 'production'
        ? { enabled: true, email: settings.demoEmail, password: settings.demoPassword }
        : { enabled: false },
    },
    { method: 'POST', path: 'auth/register', public: true, handler: (req) => auth.signup(req.body) },
    { method: 'POST', path: 'auth/login', public: true, handler: (req) => auth.login(req.body) },
    { method: 'GET', path: 'auth/me', handler: (req) => ({ user: req.user }) },
    {
      method: 'GET', path: 'modules',
      handler: () => ({ modules: enabled.map(({ id, title, description }) => ({ id, title, description })) }),
    },
  ];

  const controllers: Type<unknown>[] = [createController('api', core, auth)];
  for (const module of enabled) {
    const routes = module.routes({ market: deps.market, repo, ai: deps.ai }).map((route): HttpRoute => ({
      method: route.method,
      path: route.path,
      handler: (req) => route.handler({
        user: req.user!,
        query: req.query as Record<string, unknown>,
        body: req.body,
        params: req.params as Record<string, string>,
      }),
    }));
    controllers.push(createController('api/modules/' + module.id, routes, auth));
  }

  class AppModule {}
  Module({ controllers })(AppModule);
  const app = await NestFactory.create(AppModule, { logger: settings.nodeEnv === 'test' ? false : ['error', 'warn'], bodyParser: false });

  const instance = app.getHttpAdapter().getInstance();
  instance.disable('x-powered-by');
  instance.set('trust proxy', settings.trustProxy);
  app.use(helmet());
  app.use(express.json({ limit: '32kb' }));
  app.enableCors({
    origin: settings.corsOrigins,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  });

  const skip = () => settings.nodeEnv === 'test';
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 50, standardHeaders: 'draft-8', legacyHeaders: false, skip,
    message: { error: 'Too many sign-in attempts. Please try again later.' },
  });
  const aiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false, skip,
    message: { error: 'Too many AI requests. Please try again later.' },
  });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'POST' && (req.path === '/api/auth/login' || req.path === '/api/auth/register')) {
      return authLimiter(req, res, next);
    }
    if (req.method === 'POST' && /^\/api\/modules\/[^/]+\/ask\/?$/.test(req.path)) {
      return aiLimiter(req, res, next);
    }
    next();
  });

  if (deps.frontendDir && existsSync(resolve(deps.frontendDir, 'index.html'))) {
    const dir = deps.frontendDir;
    const staticFiles = express.static(dir);
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' || req.path === '/api' || req.path.startsWith('/api/')) return next();
      staticFiles(req, res, () => res.sendFile(resolve(dir, 'index.html')));
    });
  }

  app.useGlobalFilters(new ErrorFilter());
  await app.init();
  return app;
}
