import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { bootstrap } from '../src/bootstrap';
import { loadSettings, DEMO_PASSWORD } from '../src/infrastructure/config';

let app: INestApplication;
let close: () => Promise<void>;
let token: string;

beforeAll(async () => {
  const settings = await loadSettings({ NODE_ENV: 'test', APP_MODE: 'mock', DB_MODE: 'memory' });
  const runtime = await bootstrap(settings);
  app = runtime.app;
  close = runtime.close;
  const login = await request(app.getHttpServer()).post('/api/auth/login').send({ email: 'demo@example.com', password: DEMO_PASSWORD });
  token = login.body.token;
});
afterAll(async () => { await close(); });

const auth = () => ({ Authorization: 'Bearer ' + token });

test('health and protected modules', async () => {
  const health = await request(app.getHttpServer()).get('/api/health').expect(200);
  expect(health.body).toMatchObject({ status: 'ok', dataMode: 'mock', aiMode: 'mock' });
  await request(app.getHttpServer()).get('/api/modules').expect(401);
  const modules = await request(app.getHttpServer()).get('/api/modules').set(auth()).expect(200);
  expect(modules.body.modules.map((m: { id: string }) => m.id)).toEqual(['fx', 'crypto']);
});

test('currency overview and conversion', async () => {
  const res = await request(app.getHttpServer()).get('/api/modules/fx/overview?base=USD&days=30').set(auth()).expect(200);
  expect(res.body.mode).toBe('mock');
  expect(res.body.rates).toHaveLength(8);
  const conv = await request(app.getHttpServer()).post('/api/modules/fx/convert').set(auth()).send({ amount: 100, from: 'USD', to: 'INR' }).expect(201);
  expect(conv.body.result).toBeCloseTo(100 * conv.body.rate, 0);
  await request(app.getHttpServer()).post('/api/modules/fx/convert').set(auth()).send({ amount: -1, from: 'USD', to: 'INR' }).expect(400);
});

test('crypto, watchlists and AI history', async () => {
  const res = await request(app.getHttpServer()).get('/api/modules/crypto/overview').set(auth()).expect(200);
  expect(res.body.coins.map((c: { symbol: string }) => c.symbol)).toContain('BTC');
  const detail = await request(app.getHttpServer()).get('/api/modules/crypto/coins/ETH?days=7').set(auth()).expect(200);
  expect(detail.body.points).toHaveLength(7);
  const watch = await request(app.getHttpServer()).put('/api/modules/crypto/watchlist/XRP').set(auth()).send({ enabled: true }).expect(200);
  expect(watch.body.symbols).toContain('XRP');
  const removed = await request(app.getHttpServer()).put('/api/modules/crypto/watchlist/XRP').set(auth()).send({ enabled: false }).expect(200);
  expect(removed.body.symbols).not.toContain('XRP');
  await request(app.getHttpServer()).put('/api/modules/crypto/watchlist/NOPE').set(auth()).send({ enabled: true }).expect(400);
  const answer = await request(app.getHttpServer()).post('/api/modules/crypto/ask?symbol=BTC').set(auth()).send({ question: 'How is Bitcoin doing?' }).expect(201);
  expect(answer.body.answer).toContain('BTC');
  const history = await request(app.getHttpServer()).get('/api/modules/crypto/insights').set(auth()).expect(200);
  expect(history.body.insights[0].id).toBe(answer.body.id);
});

test('registration isolates user data', async () => {
  const registered = await request(app.getHttpServer()).post('/api/auth/register')
    .send({ name: 'Alice', email: 'ALICE@example.com', password: 'Password123!' }).expect(201);
  expect(registered.body.user.email).toBe('alice@example.com');
  const other = { Authorization: 'Bearer ' + registered.body.token };
  const me = await request(app.getHttpServer()).get('/api/auth/me').set(other).expect(200);
  expect(me.body.user.name).toBe('Alice');
  const history = await request(app.getHttpServer()).get('/api/modules/crypto/insights').set(other).expect(200);
  expect(history.body.insights).toEqual([]);
  await request(app.getHttpServer()).post('/api/auth/register')
    .send({ name: 'Alice', email: 'alice@example.com', password: 'Password123!' }).expect(409);
  await request(app.getHttpServer()).post('/api/auth/login').send({ email: 'alice@example.com', password: 'wrongpass' }).expect(401);
  await request(app.getHttpServer()).post('/api/auth/login').send({ email: 'nobody@example.com', password: 'wrongpass' }).expect(401);
  await request(app.getHttpServer()).get('/api/auth/me').set({ Authorization: 'Bearer invalid' }).expect(401);
});

test('validation and unknown routes', async () => {
  await request(app.getHttpServer()).get('/api/modules/fx/overview?base=ZZZ').set(auth()).expect(400);
  await request(app.getHttpServer()).get('/api/modules/fx/overview?days=1').set(auth()).expect(400);
  await request(app.getHttpServer()).get('/api/modules/fx/overview?days=abc').set(auth()).expect(400);
  await request(app.getHttpServer()).get('/api/modules/crypto/coins/NOPE').set(auth()).expect(400);
  await request(app.getHttpServer()).post('/api/auth/register').send({}).expect(400);
  await request(app.getHttpServer()).post('/api/auth/login').set('Content-Type', 'application/json').send('{bad').expect(400);
  await request(app.getHttpServer()).get('/api/missing').expect(404);
  const demo = await request(app.getHttpServer()).get('/api/auth/demo').expect(200);
  expect(demo.body.enabled).toBe(true);
});

test('FX insights', async () => {
  const res = await request(app.getHttpServer()).post('/api/modules/fx/ask?base=EUR').set(auth()).send({}).expect(201);
  expect(res.body.mode).toBe('mock');
  const history = await request(app.getHttpServer()).get('/api/modules/fx/insights').set(auth()).expect(200);
  expect(history.body.insights).toHaveLength(1);
  await request(app.getHttpServer()).put('/api/modules/fx/watchlist/USD').set(auth()).send({ enabled: true }).expect(200);
  await request(app.getHttpServer()).get('/api/modules/fx/watchlist').set(auth()).expect(200);
});
