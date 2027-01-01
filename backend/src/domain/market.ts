import { AppError } from './errors';

export const CURRENCIES = {
  USD: 'US Dollar',
  EUR: 'Euro',
  GBP: 'British Pound',
  INR: 'Indian Rupee',
  JPY: 'Japanese Yen',
  AUD: 'Australian Dollar',
  CAD: 'Canadian Dollar',
  CHF: 'Swiss Franc',
  CNY: 'Chinese Yuan',
} as const;

export const COINS = {
  BTC: 'Bitcoin',
  ETH: 'Ethereum',
  SOL: 'Solana',
  XRP: 'XRP',
  ADA: 'Cardano',
  DOGE: 'Dogecoin',
} as const;

export type Currency = keyof typeof CURRENCIES;
export type Coin = keyof typeof COINS;

export function currency(value: unknown): Currency {
  const v = typeof value === 'string' ? value.toUpperCase() : '';
  if (!Object.prototype.hasOwnProperty.call(CURRENCIES, v)) throw new AppError(400, 'Unsupported currency');
  return v as Currency;
}

export function coin(value: unknown): Coin {
  const v = typeof value === 'string' ? value.toUpperCase() : '';
  if (!Object.prototype.hasOwnProperty.call(COINS, v)) throw new AppError(400, 'Unsupported cryptocurrency');
  return v as Coin;
}

export function daysParam(value: unknown, fallback = 30, max = 90): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) throw new AppError(400, 'days must be a whole number');
  const n = Number(value);
  if (n < 2 || n > max) throw new AppError(400, `days must be between 2 and ${max}`);
  return n;
}

export interface Point {
  date: string;
  value: number;
}

export interface FxSnapshot {
  rates: Record<string, Record<string, number>>;
}
export interface CoinSnapshot {
  stats: { open: number; high: number; low: number; last: number; volume: number };
  points: Point[];
}

export function positive(value: unknown, label: string): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(n) || n <= 0) throw new AppError(502, `Upstream data has an invalid ${label}`);
  return n;
}

export function round(n: number, digits = 6): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

export function change(first: number, last: number): number {
  return round(((last - first) / first) * 100, 2);
}

export function parseFx(raw: unknown): FxSnapshot {
  const r = raw as { base?: string; rates?: Record<string, Record<string, unknown>> } | null;
  if (!r || r.base !== 'USD' || !r.rates || typeof r.rates !== 'object') {
    throw new AppError(502, 'Unexpected response from Frankfurter');
  }
  const rates: FxSnapshot['rates'] = {};
  for (const [day, values] of Object.entries(r.rates)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !values || typeof values !== 'object') {
      throw new AppError(502, 'Unexpected rates from Frankfurter');
    }
    const row: Record<string, number> = { USD: 1 };
    for (const c of Object.keys(CURRENCIES)) {
      if (c !== 'USD') row[c] = positive(values[c], c + ' rate');
    }
    rates[day] = row;
  }
  if (!Object.keys(rates).length) throw new AppError(502, 'Frankfurter returned no exchange rates');
  return { rates };
}

export function parseCoin(statsRaw: unknown, candlesRaw: unknown): CoinSnapshot {
  const s = statsRaw as Record<string, unknown> | null;
  if (!s || !Array.isArray(candlesRaw) || candlesRaw.length === 0) {
    throw new AppError(502, 'Unexpected response from Coinbase');
  }
  const volume = Number(s.volume);
  if (s.volume === undefined || s.volume === null || !Number.isFinite(volume) || volume < 0) {
    throw new AppError(502, 'Upstream data has an invalid volume');
  }
  const points = candlesRaw.map((c: unknown) => {
    if (!Array.isArray(c) || c.length < 5 || typeof c[0] !== 'number' || !Number.isFinite(c[0])) {
      throw new AppError(502, 'Unexpected candle from Coinbase');
    }
    return { date: new Date(c[0] * 1000).toISOString().slice(0, 10), value: positive(c[4], 'closing price') };
  });
  points.sort((a, b) => a.date.localeCompare(b.date));
  return {
    stats: {
      open: positive(s.open, 'open price'),
      high: positive(s.high, 'high price'),
      low: positive(s.low, 'low price'),
      last: positive(s.last, 'last price'),
      volume,
    },
    points,
  };
}

export function seriesStats(points: Point[], periodsPerYear: number) {
  if (!points.length) throw new AppError(502, 'No history available');
  const values = points.map((p) => p.value);
  const returns: number[] = [];
  for (let i = 1; i < values.length; i++) returns.push(Math.log(values[i] / values[i - 1]));
  const mean = returns.length ? returns.reduce((a, b) => a + b, 0) / returns.length : 0;
  const variance = returns.length > 1 ? returns.reduce((a, b) => a + (b - mean) ** 2, 0) / (returns.length - 1) : 0;
  let peak = values[0];
  let drawdown = 0;
  for (const v of values) {
    peak = Math.max(peak, v);
    drawdown = Math.min(drawdown, (v - peak) / peak);
  }
  const pct = change(values[0], values[values.length - 1]);
  const recent = values.slice(-7);
  return {
    changePercent: pct,
    high: round(Math.max(...values)),
    low: round(Math.min(...values)),
    average7: round(recent.reduce((a, b) => a + b, 0) / recent.length),
    volatilityPercent: round(Math.sqrt(variance) * Math.sqrt(periodsPerYear) * 100, 2),
    maxDrawdownPercent: round(drawdown * 100, 2),
    trend: pct > 0.5 ? 'rising' : pct < -0.5 ? 'falling' : 'stable',
  };
}

export function latestFx(fx: FxSnapshot): { date: string; rates: Record<string, number> } {
  const date = Object.keys(fx.rates).sort().at(-1)!;
  return { date, rates: fx.rates[date] };
}

export function fxSeries(fx: FxSnapshot, base: Currency, quote: Currency, days: number): Point[] {
  const dates = Object.keys(fx.rates).sort();
  const end = new Date(dates[dates.length - 1] + 'T00:00:00Z').getTime();
  const start = end - (days - 1) * 86400000;
  return dates
    .filter((d) => new Date(d + 'T00:00:00Z').getTime() >= start)
    .map((d) => ({ date: d, value: round(fx.rates[d][quote] / fx.rates[d][base], 8) }));
}
