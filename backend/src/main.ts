import dotenv from 'dotenv';
import { resolve } from 'node:path';
import { bootstrap } from './bootstrap';
import { loadSettings } from './infrastructure/config';

export async function main() {
  dotenv.config({ path: [resolve(process.cwd(), '.env'), resolve(__dirname, '../.env'), resolve(__dirname, '../../.env')], quiet: true });
  const settings = await loadSettings();
  const runtime = await bootstrap(settings, resolve(__dirname, '../../frontend/dist'));
  await runtime.app.listen(settings.port, '0.0.0.0');
  const address = runtime.app.getHttpServer().address();
  console.log('FX & Crypto Dashboard listening on port ' + (typeof address === 'object' && address ? address.port : settings.port) + ' (data: ' + settings.dataMode + ', AI: ' + settings.aiMode + ')');
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await runtime.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
