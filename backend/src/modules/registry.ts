import { z } from 'zod';
import type { AiService } from '../application/ai';
import { validate, type PublicUser } from '../application/auth';
import { AppError } from '../domain/errors';
import type { Repository } from '../domain/storage';
import type { MarketData } from '../infrastructure/market-data';

export interface ModuleContext {
  market: MarketData;
  repo: Repository;
  ai: AiService;
}

export interface RequestContext {
  user: PublicUser;
  query: Record<string, unknown>;
  body: unknown;
  params: Record<string, string>;
}

export interface PluginRoute {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  handler(ctx: RequestContext): unknown | Promise<unknown>;
}

export interface PluginModule {
  id: string;
  title: string;
  description: string;
  routes(context: ModuleContext): PluginRoute[];
}

export class ModuleRegistry {
  private readonly modules = new Map<string, PluginModule>();

  register(module: PluginModule): this {
    if (!/^[a-z][a-z0-9-]*$/.test(module.id)) throw new Error('Invalid module id: ' + module.id);
    if (this.modules.has(module.id)) throw new Error('Duplicate module: ' + module.id);
    this.modules.set(module.id, module);
    return this;
  }

  enabled(ids: string[]): PluginModule[] {
    return [...new Set(ids)].map((id) => {
      const module = this.modules.get(id);
      if (!module) throw new Error('Unknown enabled module: ' + id);
      return module;
    });
  }
}

/** Shared per-user watchlist routes used by both market modules. */
export function watchlistRoutes(
  id: string,
  context: ModuleContext,
  allowed: string[],
  defaults: string[],
): PluginRoute[] {
  const get = async (userId: string) => (await context.repo.getWatchlist(userId, id)) ?? [...defaults];
  return [
    {
      method: 'GET',
      path: 'watchlist',
      handler: async ({ user }) => ({ symbols: await get(user.id) }),
    },
    {
      method: 'PUT',
      path: 'watchlist/:symbol',
      handler: async ({ user, params, body }) => {
        const symbol = params.symbol.toUpperCase();
        if (!allowed.includes(symbol)) throw new AppError(400, 'Unsupported watchlist symbol');
        const { enabled } = validate(z.object({ enabled: z.boolean() }), body);
        const current = (await get(user.id)).filter((s) => s !== symbol);
        const next = enabled ? [...current, symbol] : current;
        await context.repo.setWatchlist(user.id, id, next);
        return { symbols: next };
      },
    },
  ];
}
