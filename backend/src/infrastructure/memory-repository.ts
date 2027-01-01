import { AppError } from '../domain/errors';
import type { Repository, SavedInsight, User } from '../domain/storage';

export class MemoryRepository implements Repository {
  private users = new Map<string, User>();
  private watchlists = new Map<string, string[]>();
  private insights: SavedInsight[] = [];

  async findUserByEmail(email: string): Promise<User | null> {
    const user = [...this.users.values()].find((u) => u.email === email);
    return user ? { ...user } : null;
  }

  async findUserById(id: string): Promise<User | null> {
    const user = this.users.get(id);
    return user ? { ...user } : null;
  }

  async createUser(user: User): Promise<void> {
    if ([...this.users.values()].some((u) => u.email === user.email)) {
      throw new AppError(409, 'An account with this email already exists');
    }
    this.users.set(user.id, { ...user });
  }

  async getWatchlist(userId: string, module: string): Promise<string[] | null> {
    const list = this.watchlists.get(userId + ':' + module);
    return list ? [...list] : null;
  }

  async setWatchlist(userId: string, module: string, symbols: string[]): Promise<void> {
    this.watchlists.set(userId + ':' + module, [...symbols]);
  }

  async addInsight(insight: SavedInsight): Promise<void> {
    this.insights.push({ ...insight });
    const mine = this.insights.filter((i) => i.userId === insight.userId && i.module === insight.module);
    if (mine.length > 50) {
      const oldest = mine[0];
      this.insights = this.insights.filter((i) => i !== oldest);
    }
  }

  async listInsights(userId: string, module: string, limit: number): Promise<SavedInsight[]> {
    return this.insights
      .filter((i) => i.userId === userId && i.module === module)
      .reverse()
      .slice(0, limit)
      .map((i) => ({ ...i }));
  }

  async close(): Promise<void> {
    this.users.clear();
    this.watchlists.clear();
    this.insights = [];
  }
}
