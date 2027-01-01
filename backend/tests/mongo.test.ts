import { MongoRepository } from '../src/infrastructure/mongo-repository';
import { bootstrap } from '../src/bootstrap';
import { loadSettings } from '../src/infrastructure/config';
import request from 'supertest';

type Row = Record<string, any>;
const state: { collections: Map<string, Row[]>; fail: boolean; failInsert: boolean; closed: number } = {
  collections: new Map(), fail: false, failInsert: false, closed: 0,
};

function matches(row: Row, filter: Row) {
  return Object.entries(filter).every(([k, v]) => v && typeof v === 'object' && '$in' in v ? v.$in.includes(row[k]) : row[k] === v);
}

class Collection {
  constructor(private rows: Row[], private name: string) {}
  async createIndex() { return 'index'; }
  async findOne(filter: Row) { return structuredClone(this.rows.find((r) => matches(r, filter)) ?? null); }
  async insertOne(doc: Row) {
    if (state.failInsert) throw new Error('write failed');
    if (this.name === 'users' && this.rows.some((r) => r.email === doc.email)) {
      throw Object.assign(new Error('duplicate'), { code: 11000 });
    }
    this.rows.push({ _id: this.rows.length + '-' + String(doc.id ?? ''), ...structuredClone(doc) });
  }
  find(filter: Row) {
    let rows = this.rows.filter((r) => matches(r, filter));
    const cursor = {
      sort: (_order: Row) => { rows = [...rows].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))); return cursor; },
      skip: (n: number) => { rows = rows.slice(n); return cursor; },
      limit: (n: number) => { rows = rows.slice(0, n); return cursor; },
      toArray: async () => structuredClone(rows),
    };
    return cursor;
  }
  async updateOne(filter: Row, update: Row) {
    const row = this.rows.find((r) => matches(r, filter));
    if (row) Object.assign(row, update.$set);
    else this.rows.push({ ...filter, ...update.$set });
  }
  async deleteMany(filter: Row) {
    for (let i = this.rows.length - 1; i >= 0; i--) if (matches(this.rows[i], filter)) this.rows.splice(i, 1);
  }
}

jest.mock('mongoose', () => ({
  __esModule: true,
  default: {
    createConnection: () => ({
      asPromise: async () => { if (state.fail) throw new Error('connection failed'); },
      close: async () => { state.closed++; if (state.fail) throw new Error('close failed'); },
      collection: (name: string) => {
        if (!state.collections.has(name)) state.collections.set(name, []);
        return new Collection(state.collections.get(name)!, name);
      },
    }),
  },
}));

beforeEach(() => {
  state.collections.clear();
  state.fail = false;
  state.failInsert = false;
  state.closed = 0;
});

test('MongoDB stores users, watchlists and bounded insight history', async () => {
  const repo = await MongoRepository.connect('mongodb://localhost', 'test');
  const user = { id: 'u1', email: 'u@example.com', name: 'U', passwordHash: 'hash' };
  await repo.createUser(user);
  expect(await repo.findUserByEmail(user.email)).toMatchObject(user);
  expect(await repo.findUserById('u1')).toMatchObject(user);
  await expect(repo.createUser({ ...user, id: 'u2' })).rejects.toMatchObject({ status: 409 });
  state.failInsert = true;
  await expect(repo.createUser({ ...user, id: 'u3' })).rejects.toThrow('write failed');
  state.failInsert = false;

  expect(await repo.getWatchlist('u1', 'fx')).toBeNull();
  await repo.setWatchlist('u1', 'fx', ['EUR']);
  await repo.setWatchlist('u1', 'fx', []);
  expect(await repo.getWatchlist('u1', 'fx')).toEqual([]);

  for (let i = 0; i < 53; i++) {
    await repo.addInsight({
      id: 'i' + i, userId: 'u1', module: 'fx', question: 'q', answer: 'a', mode: 'mock',
      createdAt: new Date(Date.UTC(2027, 0, 1, 0, 0, i)).toISOString(),
    });
  }
  const history = await repo.listInsights('u1', 'fx', 100);
  expect(history).toHaveLength(50);
  expect(history[0].id).toBe('i52');
  expect(await repo.listInsights('u2', 'fx', 10)).toEqual([]);
  await repo.close();
  expect(state.closed).toBe(1);
});

test('connection failures are propagated', async () => {
  state.fail = true;
  await expect(MongoRepository.connect('mongodb://localhost', 'test')).rejects.toThrow('connection failed');
  expect(state.closed).toBe(1);
});

test('bootstrap uses MongoDB and cleans up after startup failure', async () => {
  const settings = await loadSettings({
    NODE_ENV: 'test', DB_MODE: 'mongo', MONGODB_URI: 'mongodb://localhost', ENABLE_DEMO_USER: 'false',
  });
  const runtime = await bootstrap(settings);
  const health = await request(runtime.app.getHttpServer()).get('/api/health').expect(200);
  expect(health.body.database).toBe('mongo');
  const demo = await request(runtime.app.getHttpServer()).get('/api/auth/demo').expect(200);
  expect(demo.body).toEqual({ enabled: false });
  await runtime.close();
  await expect(bootstrap({ ...settings, enabledModules: ['unknown'] })).rejects.toThrow('Unknown enabled module');
  expect(state.closed).toBe(2);
});
