import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { HttpException } from '@nestjs/common';
import { bootstrap } from '../src/bootstrap';
import { loadSettings, DEMO_PASSWORD, type Settings } from '../src/infrastructure/config';
import { createApp, ErrorFilter } from '../src/interface/app';
import { MemoryRepository } from '../src/infrastructure/memory-repository';
import { AuthService } from '../src/application/auth';
import { AiService } from '../src/application/ai';
import { PublicMarketData, type MarketData } from '../src/infrastructure/market-data';
import { createRegistry } from '../src/modules';
import { ModuleRegistry } from '../src/modules/registry';

test('serves frontend, limits enabled modules and handles rate limits', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fx-front-'));
  writeFileSync(join(dir, 'index.html'), '<html>dashboard</html>');
  writeFileSync(join(dir, 'asset.txt'), 'static asset');
  const settings = await loadSettings({ NODE_ENV: 'development', ENABLED_MODULES: 'crypto,crypto' });
  const runtime = await bootstrap(settings, dir);
  try {
    const server = runtime.app.getHttpServer();
    expect((await request(server).get('/').expect(200)).text).toContain('dashboard');
    expect((await request(server).get('/asset.txt').expect(200)).text).toBe('static asset');
    expect((await request(server).get('/some-page').expect(200)).text).toContain('dashboard');
    await request(server).get('/api').expect(404);
    await request(server).get('/api/nope').expect(404);
    const login = await request(server).post('/api/auth/login').send({ email: 'demo@example.com', password: DEMO_PASSWORD }).expect(201);
    const headers = { Authorization: 'Bearer ' + login.body.token };
    const modules = await request(server).get('/api/modules').set(headers).expect(200);
    expect(modules.body.modules.map((m: any) => m.id)).toEqual(['crypto']);
    await request(server).get('/api/modules/fx/overview').set(headers).expect(404);
    await request(server).post('/api/modules/crypto/ask').set(headers).send({ question: 'BTC?' }).expect(201);
    const cors = await request(server).get('/api/health').set('Origin', 'http://localhost:5173');
    expect(cors.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    let limited = 0;
    for (let i = 0; i < 51; i++) {
      const res = await request(server).post('/api/auth/login').send({});
      limited = res.status;
      if (limited === 429) break;
    }
    expect(limited).toBe(429);
  } finally {
    await runtime.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('watchlist fallback analysis and live fallback labels', async () => {
  const settings: Settings = await loadSettings({ NODE_ENV: 'test' });
  const repo = new MemoryRepository();
  const auth = new AuthService(repo, settings);
  await auth.seedDemo();
  const base = new PublicMarketData(settings);
  const market: MarketData = {
    fx: () => base.fx(),
    coin: async (symbol) => ({ ...(await base.coin(symbol)), mode: symbol === 'BTC' ? 'fallback' : 'mock' }),
  };
  const app = await createApp({ settings, repo, auth, market, ai: new AiService(settings, repo), modules: createRegistry(), frontendDir: '/nonexistent-frontend' });
  try {
    const server = app.getHttpServer();
    const login = await auth.login({ email: 'demo@example.com', password: DEMO_PASSWORD });
    const h = { Authorization: 'Bearer ' + login.token };
    await repo.setWatchlist(login.user.id, 'fx', []);
    await repo.setWatchlist(login.user.id, 'crypto', []);
    const fx = await request(server).get('/api/modules/fx/overview?base=EUR').set(h).expect(200);
    expect(fx.body.base).toBe('EUR');
    await request(server).post('/api/modules/fx/ask').set(h).send({}).expect(201);
    const crypto = await request(server).get('/api/modules/crypto/overview').set(h).expect(200);
    expect(crypto.body.mode).toBe('fallback');
    const answer = await request(server).post('/api/modules/crypto/ask').set(h).send({}).expect(201);
    expect(answer.body.answer).toContain('recorded data');
    await request(server).post('/api/modules/fx/convert').set(h).send({ amount: 1, from: 'USD', to: 'USD' }).expect(201);
    jest.spyOn(repo, 'getWatchlist').mockRejectedValueOnce(new Error('database failure'));
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const failed = await request(server).get('/api/modules/fx/watchlist').set(h).expect(500);
    expect(failed.body.error).not.toContain('database failure');
    error.mockRestore();
  } finally {
    await app.close();
  }
});

test('error filter handles other failure types', () => {
  const res: any = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  const host: any = { switchToHttp: () => ({ getResponse: () => res }) };
  const filter = new ErrorFilter();
  const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  filter.catch({ status: 413 }, host);
  expect(res.json).toHaveBeenLastCalledWith({ error: 'Request body is too large' });
  filter.catch(new HttpException('Nope', 403), host);
  expect(res.status).toHaveBeenLastCalledWith(403);
  filter.catch('unknown', host);
  expect(res.status).toHaveBeenLastCalledWith(500);
  filter.catch(null, host);
  expect(res.status).toHaveBeenLastCalledWith(500);
  log.mockRestore();
});

test('registry rejects invalid, duplicate and unknown modules', () => {
  const registry = new ModuleRegistry();
  const module = { id: 'example', title: 'Example', description: '', routes: () => [] };
  registry.register(module);
  expect(() => registry.register(module)).toThrow('Duplicate');
  expect(() => registry.register({ ...module, id: '../bad' })).toThrow('Invalid module');
  expect(() => registry.enabled(['missing'])).toThrow('Unknown enabled module');
  expect(registry.enabled([])).toEqual([]);
});
