// Records public, keyless API responses for offline mode.
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const currencies = ['EUR', 'GBP', 'INR', 'JPY', 'AUD', 'CAD', 'CHF', 'CNY'];
const coins = ['BTC', 'ETH', 'SOL', 'XRP', 'ADA', 'DOGE'];

async function get(url: string): Promise<unknown> {
  const response = await fetch(url, { headers: { 'User-Agent': 'fx-crypto-dashboard/1.0', Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(url + ' returned ' + response.status);
  return response.json();
}

async function main() {
  const end = new Date();
  const start = new Date(end.getTime() - 130 * 86400000);
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const fx = await get('https://api.frankfurter.dev/v1/' + day(start) + '..' + day(end) + '?base=USD&symbols=' + currencies.join(','));
  const crypto: Record<string, unknown> = {};
  for (const coin of coins) {
    const base = 'https://api.exchange.coinbase.com/products/' + coin + '-USD';
    const stats = await get(base + '/stats');
    const candles = await get(base + '/candles?granularity=86400');
    crypto[coin] = { stats, candles: (candles as unknown[]).slice(0, 90) };
    await new Promise((r) => setTimeout(r, 350));
  }
  const dir = resolve(process.cwd(), 'fixtures');
  mkdirSync(dir, { recursive: true });
  const fixture = {
    recordedAt: new Date().toISOString(),
    note: 'Recorded from the public Frankfurter and Coinbase Exchange APIs. Coinbase candles are trimmed to the latest 90 daily candles.',
    fx,
    crypto,
  };
  writeFileSync(resolve(dir, 'market.json'), JSON.stringify(fixture, null, 2) + '\n');
  console.log('Recorded fixtures at', fixture.recordedAt);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
