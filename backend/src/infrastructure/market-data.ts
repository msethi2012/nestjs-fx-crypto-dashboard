import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AppError } from '../domain/errors';
import {
  COINS, CURRENCIES, type Coin, type CoinSnapshot, type FxSnapshot, parseCoin, parseFx,
} from '../domain/market';
import type { Settings } from './config';

export interface MarketData {
  fx(): Promise<Sourced<FxSnapshot>>;
  coin(symbol: Coin): Promise<Sourced<CoinSnapshot>>;
}

export interface Sourced<T> {
  data: T;
  source: string;
  mode: 'mock' | 'live' | 'fallback';
  recordedAt?: string;
}

interface Fixture {
  recordedAt: string;
  fx: unknown;
  crypto: Record<string, { stats: unknown; candles: unknown }>;
}

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export const FIXTURE_PATH = resolve(__dirname, '../../fixtures/market.json');

export class PublicMarketData implements MarketData {
  private fixture?: Fixture;
  private cache = new Map<string, { expires: number; value: Promise<unknown> }>();

  constructor(
    private readonly settings: Settings,
    private readonly fetcher: FetchFn = (url, init) => fetch(url, init),
    private readonly now: () => number = Date.now,
    private readonly fixturePath: string = FIXTURE_PATH,
  ) {}

  private recorded(): Fixture {
    if (!this.fixture) this.fixture = JSON.parse(readFileSync(this.fixturePath, 'utf8')) as Fixture;
    return this.fixture;
  }

  private async json(url: string): Promise<unknown> {
    const response = await this.fetcher(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'fx-crypto-dashboard/1.0' },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new AppError(502, `Upstream request failed with status ${response.status}`);
    return response.json();
  }

  private cached<T>(key: string, load: () => Promise<Sourced<T>>, fallback: (f: Fixture) => T, source: string): Promise<Sourced<T>> {
    const hit = this.cache.get(key);
    if (hit && hit.expires > this.now()) return hit.value as Promise<Sourced<T>>;
    const value = (async (): Promise<Sourced<T>> => {
      if (this.settings.dataMode === 'mock') {
        const f = this.recorded();
        return { data: fallback(f), source, mode: 'mock', recordedAt: f.recordedAt };
      }
      try {
        return await load();
      } catch (error) {
        console.warn(`Live market data unavailable for ${key} (${(error as Error).message}); using recorded fixture.`);
        const f = this.recorded();
        return { data: fallback(f), source, mode: 'fallback', recordedAt: f.recordedAt };
      }
    })();
    // Mock data never changes; live and fallback responses expire.
    const ttl = this.settings.dataMode === 'mock' ? Infinity : this.settings.cacheTtlSeconds * 1000;
    this.cache.set(key, { expires: this.now() + (this.settings.dataMode === 'mock' ? ttl : Math.max(ttl, 1)), value });
    value.catch(() => this.cache.delete(key));
    return value;
  }

  fx(): Promise<Sourced<FxSnapshot>> {
    return this.cached('fx', async () => {
      const end = new Date(this.now());
      const start = new Date(this.now() - 130 * 86400000);
      const symbols = Object.keys(CURRENCIES).filter((c) => c !== 'USD').join(',');
      const url = `https://api.frankfurter.dev/v1/${start.toISOString().slice(0, 10)}..${end.toISOString().slice(0, 10)}?base=USD&symbols=${symbols}`;
      return { data: parseFx(await this.json(url)), source: 'Frankfurter (ECB reference rates)', mode: 'live' };
    }, (f) => parseFx(f.fx), 'Frankfurter (ECB reference rates)');
  }

  coin(symbol: Coin): Promise<Sourced<CoinSnapshot>> {
    if (!Object.prototype.hasOwnProperty.call(COINS, symbol)) throw new AppError(400, 'Unsupported cryptocurrency');
    return this.cached('coin:' + symbol, async () => {
      const base = `https://api.exchange.coinbase.com/products/${symbol}-USD`;
      const [stats, candles] = await Promise.all([
        this.json(base + '/stats'),
        this.json(base + '/candles?granularity=86400'),
      ]);
      return { data: parseCoin(stats, candles), source: 'Coinbase Exchange', mode: 'live' };
    }, (f) => parseCoin(f.crypto[symbol].stats, f.crypto[symbol].candles), 'Coinbase Exchange');
  }
}
