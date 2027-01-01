import mongoose from 'mongoose';
import { AppError } from '../domain/errors';
import type { Repository, SavedInsight, User } from '../domain/storage';

export class MongoRepository implements Repository {
  private constructor(private readonly connection: mongoose.Connection) {}

  private users = this.connection.collection<User & { _id?: string }>('users');
  private watchlists = this.connection.collection<{ _id: string; userId: string; module: string; symbols: string[] }>('watchlists');
  private insights = this.connection.collection<SavedInsight>('insights');

  static async connect(uri: string, dbName: string): Promise<MongoRepository> {
    const connection = mongoose.createConnection(uri, { dbName, serverSelectionTimeoutMS: 10000 });
    try {
      await connection.asPromise();
      const repo = new MongoRepository(connection);
      await repo.users.createIndex({ email: 1 }, { unique: true });
      await repo.users.createIndex({ id: 1 }, { unique: true });
      await repo.insights.createIndex({ userId: 1, module: 1, createdAt: -1 });
      return repo;
    } catch (error) {
      await connection.close().catch(() => undefined);
      throw error;
    }
  }

  async findUserByEmail(email: string): Promise<User | null> {
    return this.users.findOne({ email }, { projection: { _id: 0 } }) as Promise<User | null>;
  }

  async findUserById(id: string): Promise<User | null> {
    return this.users.findOne({ id }, { projection: { _id: 0 } }) as Promise<User | null>;
  }

  async createUser(user: User): Promise<void> {
    try {
      await this.users.insertOne({ ...user });
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        throw new AppError(409, 'An account with this email already exists');
      }
      throw error;
    }
  }

  async getWatchlist(userId: string, module: string): Promise<string[] | null> {
    const doc = await this.watchlists.findOne({ _id: userId + ':' + module });
    return doc ? doc.symbols : null;
  }

  async setWatchlist(userId: string, module: string, symbols: string[]): Promise<void> {
    await this.watchlists.updateOne(
      { _id: userId + ':' + module },
      { $set: { userId, module, symbols } },
      { upsert: true },
    );
  }

  async addInsight(insight: SavedInsight): Promise<void> {
    await this.insights.insertOne({ ...insight });
    const old = await this.insights
      .find({ userId: insight.userId, module: insight.module }, { projection: { _id: 1 } })
      .sort({ createdAt: -1 })
      .skip(50)
      .toArray();
    if (old.length) {
      await this.insights.deleteMany({ _id: { $in: old.map((d) => d._id) } });
    }
  }

  async listInsights(userId: string, module: string, limit: number): Promise<SavedInsight[]> {
    return this.insights
      .find({ userId, module }, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();
  }

  async close(): Promise<void> {
    await this.connection.close();
  }
}
