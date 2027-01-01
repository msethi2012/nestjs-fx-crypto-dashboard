import { readFileSync } from 'node:fs';
import { loadSettings, AwsSecretReader, type Settings } from '../src/infrastructure/config';
import { FIXTURE_PATH, PublicMarketData } from '../src/infrastructure/market-data';
import { AiService, mockAnswer, type InsightContext } from '../src/application/ai';
import { MemoryRepository } from '../src/infrastructure/memory-repository';
import { AuthService, verifyPassword } from '../src/application/auth';
import { currency, coin, daysParam, parseFx, parseCoin, positive, seriesStats } from '../src/domain/market';
import { badRequest } from '../src/domain/errors';
import jwt from 'jsonwebtoken';

jest.mock('@aws-sdk/client-secrets-manager', () => {
  const send = jest.fn();
  const destroy = jest.fn();
  return {
    SecretsManagerClient: jest.fn(() => ({ send, destroy })),
    GetSecretValueCommand: jest.fn((input) => ({ input })),
    __send: send,
    __destroy: destroy,
  };
});
const secretSdk = jest.requireMock('@aws-sdk/client-secrets-manager');

jest.mock('@aws-sdk/client-bedrock-runtime', () => {
  const actual = jest.requireActual('@aws-sdk/client-bedrock-runtime');
  const send = jest.fn();
  return {
    ...actual,
    BedrockRuntimeClient: jest.fn(() => ({ send })),
    __send: send,
  };
});
const bedrockSdk = jest.requireMock('@aws-sdk/client-bedrock-runtime');

const fixture = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8'));
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  secretSdk.__send.mockReset();
  bedrockSdk.__send.mockReset();
});
afterEach(() => jest.restoreAllMocks());

describe('configuration', () => {
  test('defaults to offline services', async () => {
    const s = await loadSettings({ APP_MODE: '', PORT: '' });
    expect(s).toMatchObject({ dataMode: 'mock', aiMode: 'mock', dbMode: 'memory', port: 8080, demoEnabled: true });
    expect(s.jwtSecret.length).toBeGreaterThanOrEqual(32);
    const live = await loadSettings({ APP_MODE: 'live', AI_MODE: 'mock', ENABLE_DEMO_USER: 'false', CORS_ORIGINS: 'https://example.com,' });
    expect(live).toMatchObject({ dataMode: 'live', aiMode: 'mock', demoEnabled: false, corsOrigins: ['https://example.com'] });
  });

  test('loads cloud secrets and falls back to environment', async () => {
    const reader = {
      read: jest.fn(async (id: string) => {
        if (id === 'custom/jwt-secret') return 'cloud-secret-value-that-is-long-enough';
        if (id === 'custom/mongodb-uri') throw Object.assign(new Error('denied'), { name: 'AccessDeniedException' });
        return undefined;
      }),
    };
    const s = await loadSettings({
      SECRETS_PROVIDER: 'aws', SECRET_PREFIX: 'custom',
      JWT_SECRET: 'environment-secret-value-long-enough',
      MONGODB_URI: 'mongodb://localhost:27017', DB_MODE: 'mongo',
    }, reader);
    expect(s.jwtSecret).toBe('cloud-secret-value-that-is-long-enough');
    expect(s.mongoUri).toBe('mongodb://localhost:27017');
    expect(s.secretSources).toEqual({ JWT_SECRET: 'secrets-manager', MONGODB_URI: 'env', DEMO_USER_PASSWORD: 'default' });
    expect(reader.read).toHaveBeenCalledWith('custom/jwt-secret', 'us-east-1');
    const defaultNames = { read: jest.fn(async () => ' ') };
    await loadSettings({ SECRETS_PROVIDER: 'aws' }, defaultNames);
    expect(defaultNames.read).toHaveBeenCalledWith('fx-crypto/jwt-secret', 'us-east-1');
  });

  test.each([
    [{ NODE_ENV: 'production' }, 'JWT_SECRET'],
    [{ DB_MODE: 'mongo' }, 'MONGODB_URI'],
    [{ NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40), DB_MODE: 'memory', ENABLE_DEMO_USER: 'true' }, 'DEMO_USER_PASSWORD'],
    [{ JWT_SECRET: 'short' }, 'Invalid configuration: JWT_SECRET'],
  ])('rejects unsafe or invalid settings %#', async (env, message) => {
    await expect(loadSettings(env as Record<string, string>)).rejects.toThrow(message as string);
  });

  test('production defaults and demo configuration', async () => {
    const s = await loadSettings({ NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40), MONGODB_URI: 'mongodb://db' });
    expect(s.dbMode).toBe('mongo');
    expect(s.demoEnabled).toBe(false);
    const demo = await loadSettings({ NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40), DB_MODE: 'memory', ENABLE_DEMO_USER: 'true', DEMO_USER_PASSWORD: 'production-demo' });
    expect(demo.demoPassword).toBe('production-demo');
  });

  test('reads AWS Secrets Manager string and binary values', async () => {
    const reader = new AwsSecretReader();
    secretSdk.__send.mockResolvedValueOnce({ SecretString: 'one' })
      .mockResolvedValueOnce({ SecretBinary: Buffer.from('two') })
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(Object.assign(new Error('missing'), { name: 'ResourceNotFoundException' }))
      .mockRejectedValueOnce(new Error('network'));
    await expect(reader.read('a', 'us-east-1')).resolves.toBe('one');
    await expect(reader.read('a', 'us-east-1')).resolves.toBe('two');
    await expect(reader.read('a', 'us-east-1')).resolves.toBeUndefined();
    await expect(reader.read('a', 'us-east-1')).resolves.toBeUndefined();
    await expect(reader.read('a', 'us-east-1')).rejects.toThrow('network');
    expect(secretSdk.__destroy).toHaveBeenCalledTimes(5);
  });
});

describe('public market data', () => {
  let live: Settings;
  beforeAll(async () => { live = await loadSettings({ DATA_MODE: 'live', CACHE_TTL_SECONDS: '10' }); });

  function upstream(url: string): Promise<Response> {
    if (url.includes('frankfurter')) return Promise.resolve(response(fixture.fx));
    const match = url.match(/products\/([A-Z]+)-USD\/(stats|candles)/)!;
    return Promise.resolve(response(fixture.crypto[match[1]][match[2]]));
  }

  test('fetches live data, caches and refreshes after expiry', async () => {
    let now = Date.UTC(2027, 0, 1);
    const fetcher = jest.fn(upstream);
    const market = new PublicMarketData(live, fetcher, () => now);
    expect((await market.fx()).mode).toBe('live');
    expect((await market.coin('BTC')).mode).toBe('live');
    await market.fx();
    await market.coin('BTC');
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher.mock.calls[0][0]).toContain('/2026-08-24..2027-01-01?base=USD');
    now += 11000;
    await market.fx();
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  test('falls back to labeled recorded data', async () => {
    const market = new PublicMarketData(live, async () => response({}, 503));
    const fx = await market.fx();
    expect(fx.mode).toBe('fallback');
    expect(fx.recordedAt).toBe(fixture.recordedAt);
    const unavailable = new PublicMarketData(live, async () => { throw new Error('offline'); }, Date.now, '/nonexistent/market.json');
    await expect(unavailable.fx()).rejects.toThrow();
    await expect(unavailable.fx()).rejects.toThrow();
    expect(() => market.coin('NOPE' as any)).toThrow('Unsupported cryptocurrency');
  });

  test('uses default fetch implementation', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = jest.fn(upstream) as unknown as typeof fetch;
    try {
      const market = new PublicMarketData({ ...live, cacheTtlSeconds: 0 });
      expect((await market.fx()).mode).toBe('live');
    } finally {
      globalThis.fetch = original;
    }
  });

  test('validates symbols and upstream payloads', () => {
    expect(currency('eur')).toBe('EUR');
    expect(() => currency('toString')).toThrow();
    expect(() => currency(4)).toThrow();
    expect(() => coin(null)).toThrow();
    expect(daysParam(undefined)).toBe(30);
    expect(() => badRequest('bad')).toThrow('bad');
    for (const v of [null, '', 'x', 0, -1, Infinity]) expect(() => positive(v, 'price')).toThrow();
    expect(() => parseFx(null)).toThrow('Unexpected response');
    expect(() => parseFx({ base: 'USD', rates: { bad: {} } })).toThrow('Unexpected rates');
    expect(() => parseFx({ base: 'USD', rates: { '2027-01-01': null } })).toThrow('Unexpected rates');
    expect(() => parseFx({ base: 'USD', rates: {} })).toThrow('no exchange rates');
    const stats = fixture.crypto.BTC.stats;
    const candles = fixture.crypto.BTC.candles;
    expect(() => parseCoin(null, candles)).toThrow();
    expect(() => parseCoin(stats, [])).toThrow();
    expect(() => parseCoin(stats, null)).toThrow();
    expect(() => parseCoin({ ...stats, volume: undefined }, candles)).toThrow('volume');
    expect(() => parseCoin({ ...stats, volume: null }, candles)).toThrow('volume');
    expect(() => parseCoin({ ...stats, volume: -1 }, candles)).toThrow('volume');
    expect(() => parseCoin(stats, [null])).toThrow('candle');
    expect(() => parseCoin(stats, [[1, 2]])).toThrow('candle');
    expect(() => parseCoin(stats, [['x', 1, 2, 3, 4]])).toThrow('candle');
    expect(() => seriesStats([], 365)).toThrow('No history');
    expect(seriesStats([{ date: 'a', value: 1 }], 365).trend).toBe('stable');
    expect(seriesStats([{ date: 'a', value: 10 }, { date: 'b', value: 5 }], 365)).toMatchObject({ trend: 'falling', maxDrawdownPercent: -50 });
  });
});

describe('AI analysis', () => {
  const context: InsightContext = {
    module: 'crypto', asOf: '2027-01-01', dataMode: 'live', days: 30,
    assets: [
      { symbol: 'BTC', name: 'Bitcoin', value: 50000, unit: 'USD', changePercent: 3, volatilityPercent: 40, maxDrawdownPercent: -5, trend: 'rising' },
      { symbol: 'ETH', name: 'Ethereum', value: 1600, unit: 'USD', changePercent: -2, volatilityPercent: 60, maxDrawdownPercent: -8, trend: 'falling' },
      { symbol: 'SOL', name: 'Solana', value: 60, unit: 'USD', changePercent: 1, volatilityPercent: 70, maxDrawdownPercent: -9, trend: 'rising' },
      { symbol: 'XRP', name: 'XRP', value: 1, unit: 'USD', changePercent: 0, volatilityPercent: 50, maxDrawdownPercent: -4, trend: 'stable' },
    ],
  };

  test(' summarizes markets and selected assets', () => {
    expect(mockAnswer('summary', { ...context, assets: [] })).toContain('no market data');
    expect(mockAnswer('summary', context)).toContain('strongest');
    expect(mockAnswer('Tell me about Bitcoin', context)).toContain('BTC is');
    expect(mockAnswer('Tell me about Bitcoin', context)).not.toContain('ETH');
  });

  test('calls Amazon Bedrock with grounded context and falls back on errors', async () => {
    const settings = await loadSettings({ AI_MODE: 'live' });
    const repo = new MemoryRepository();
    bedrockSdk.__send.mockResolvedValueOnce({ output: { message: { content: [{ text: 'Bitcoin is rising.' }, {}] } } })
      .mockResolvedValueOnce({ output: {} })
      .mockRejectedValueOnce(new Error('throttled'));
    const ai = new AiService(settings, repo);
    const first = await ai.ask('u1', undefined, async () => context);
    expect(first).toMatchObject({ answer: 'Bitcoin is rising.', mode: 'bedrock', model: settings.bedrockModelId });
    const command = bedrockSdk.__send.mock.calls[0][0];
    expect(command.input.modelId).toBe(settings.bedrockModelId);
    expect(command.input.messages[0].content[0].text).toContain('50000');
    expect((await ai.generate('summary', context)).mode).toBe('fallback');
    expect((await ai.generate('summary', context)).mode).toBe('fallback');
    expect(() => ai.parse({ question: '' })).toThrow();
  });
});

describe('memory storage and authentication edge cases', () => {
  test('retains latest insights and clears storage', async () => {
    const repo = new MemoryRepository();
    for (let i = 0; i < 52; i++) {
      await repo.addInsight({ id: String(i), userId: 'u', module: 'fx', question: 'q', answer: 'a', mode: 'mock', createdAt: String(i) });
    }
    const list = await repo.listInsights('u', 'fx', 100);
    expect(list).toHaveLength(50);
    expect(list[0].id).toBe('51');
    expect(await repo.findUserById('missing')).toBeNull();
    await repo.close();
    expect(await repo.listInsights('u', 'fx', 10)).toEqual([]);
  });

  test('handles disabled demo, duplicate seeding and invalid sessions', async () => {
    const settings = await loadSettings({});
    const repo = new MemoryRepository();
    await new AuthService(repo, { ...settings, demoEnabled: false }).seedDemo();
    expect(await repo.findUserByEmail(settings.demoEmail)).toBeNull();
    const auth = new AuthService(repo, settings);
    await auth.seedDemo();
    const first = await repo.findUserByEmail(settings.demoEmail);
    await auth.seedDemo();
    expect((await repo.findUserByEmail(settings.demoEmail))?.id).toBe(first?.id);
    expect(await verifyPassword('x', 'malformed')).toBe(false);
    expect(await verifyPassword('x', 'salt:00')).toBe(false);
    const missing = jwt.sign({}, settings.jwtSecret, { subject: 'missing', issuer: 'fx-crypto-dashboard' });
    await expect(auth.authenticate('Bearer ' + missing)).rejects.toThrow('Invalid or expired');
    const noSubject = jwt.sign({}, settings.jwtSecret, { issuer: 'fx-crypto-dashboard' });
    await expect(auth.authenticate('Bearer ' + noSubject)).rejects.toThrow('Invalid or expired');
    await expect(auth.signup(null)).rejects.toThrow();
  });
});
