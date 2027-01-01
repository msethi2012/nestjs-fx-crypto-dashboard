import type { INestApplication } from '@nestjs/common';
import { AiService } from './application/ai';
import { AuthService } from './application/auth';
import type { Repository } from './domain/storage';
import type { Settings } from './infrastructure/config';
import { PublicMarketData } from './infrastructure/market-data';
import { MemoryRepository } from './infrastructure/memory-repository';
import { MongoRepository } from './infrastructure/mongo-repository';
import { createApp } from './interface/app';
import { createRegistry } from './modules';

export async function bootstrap(settings: Settings, frontendDir?: string): Promise<{ app: INestApplication; close(): Promise<void> }> {
  const repo: Repository = settings.dbMode === 'mongo'
    ? await MongoRepository.connect(settings.mongoUri, settings.mongoDb)
    : new MemoryRepository();
  try {
    const auth = new AuthService(repo, settings);
    await auth.seedDemo();
    const app = await createApp({
      settings,
      repo,
      auth,
      market: new PublicMarketData(settings),
      ai: new AiService(settings, repo),
      modules: createRegistry(),
      frontendDir,
    });
    return {
      app,
      close: async () => {
        await app.close();
        await repo.close();
      },
    };
  } catch (error) {
    await repo.close();
    throw error;
  }
}
