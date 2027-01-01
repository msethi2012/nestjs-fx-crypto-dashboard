
export interface User {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
}

export interface SavedInsight {
  id: string;
  userId: string;
  module: string;
  question: string;
  answer: string;
  mode: string;
  createdAt: string;
}

export interface Repository {
  findUserByEmail(email: string): Promise<User | null>;
  findUserById(id: string): Promise<User | null>;
  /** Throws AppError(409) if the email already exists. */
  createUser(user: User): Promise<void>;
  getWatchlist(userId: string, module: string): Promise<string[] | null>;
  setWatchlist(userId: string, module: string, symbols: string[]): Promise<void>;
  addInsight(insight: SavedInsight): Promise<void>;
  listInsights(userId: string, module: string, limit: number): Promise<SavedInsight[]>;
  close(): Promise<void>;
}
