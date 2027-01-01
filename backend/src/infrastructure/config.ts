import { randomBytes } from 'node:crypto';
import { z } from 'zod';

export type Env = Record<string, string | undefined>;
export const SECRET_KEYS = ['JWT_SECRET', 'MONGODB_URI', 'DEMO_USER_PASSWORD'] as const;
export type SecretKey = (typeof SECRET_KEYS)[number];

export interface SecretReader {
  read(id: string, region: string): Promise<string | undefined>;
}

/** AWS Secrets Manager reader. Credentials come from the default AWS credential chain. */
export class AwsSecretReader implements SecretReader {
  async read(id: string, region: string): Promise<string | undefined> {
    const { SecretsManagerClient, GetSecretValueCommand } = await import('@aws-sdk/client-secrets-manager');
    const client = new SecretsManagerClient({ region });
    try {
      const result = await client.send(new GetSecretValueCommand({ SecretId: id }));
      if (result.SecretString) return result.SecretString;
      if (result.SecretBinary) return Buffer.from(result.SecretBinary).toString('utf8');
      return undefined;
    } catch (error) {
      if ((error as { name?: string }).name === 'ResourceNotFoundException') return undefined;
      throw error;
    } finally {
      client.destroy();
    }
  }
}

const schema = z.object({
  APP_MODE: z.enum(['mock', 'live']).default('mock'),
  DATA_MODE: z.enum(['mock', 'live']).optional(),
  AI_MODE: z.enum(['mock', 'live']).optional(),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(0).max(65535).default(8080),
  SECRETS_PROVIDER: z.enum(['env', 'aws']).default('env'),
  SECRET_PREFIX: z.string().default('fx-crypto'),
  AWS_REGION: z.string().default('us-east-1'),
  BEDROCK_MODEL_ID: z.string().default('us.amazon.nova-lite-v1:0'),
  DB_MODE: z.enum(['memory', 'mongo']).optional(),
  JWT_SECRET: z.string().min(32).optional(),
  MONGODB_URI: z.string().optional(),
  MONGODB_DB: z.string().default('fx_crypto_dashboard'),
  JWT_EXPIRES_IN_SECONDS: z.coerce.number().int().min(60).max(604800).default(43200),
  ENABLE_DEMO_USER: z.enum(['true', 'false']).optional(),
  DEMO_USER_EMAIL: z.string().email().default('demo@example.com'),
  DEMO_USER_PASSWORD: z.string().min(8).max(128).optional(),
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://127.0.0.1:5173'),
  CACHE_TTL_SECONDS: z.coerce.number().int().min(0).max(86400).default(300),
  ENABLED_MODULES: z.string().default('fx,crypto'),
  TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
});

export interface Settings {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  dataMode: 'mock' | 'live';
  aiMode: 'mock' | 'live';
  dbMode: 'memory' | 'mongo';
  secretsProvider: 'env' | 'aws';
  awsRegion: string;
  bedrockModelId: string;
  jwtSecret: string;
  mongoUri: string;
  mongoDb: string;
  jwtExpiresInSeconds: number;
  demoEnabled: boolean;
  demoEmail: string;
  demoPassword: string;
  corsOrigins: string[];
  cacheTtlSeconds: number;
  enabledModules: string[];
  trustProxy: number;
  secretSources: Record<SecretKey, 'secrets-manager' | 'env' | 'default'>;
}

export const DEMO_PASSWORD = 'FxDemo12345!';

export async function loadSettings(input: Env = process.env, reader: SecretReader = new AwsSecretReader()): Promise<Settings> {
  const env: Env = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined && v.trim() !== ''));
  const provider = schema.shape.SECRETS_PROVIDER.parse(env.SECRETS_PROVIDER);
  const region = env.AWS_REGION ?? 'us-east-1';
  const prefix = env.SECRET_PREFIX ?? 'fx-crypto';
  const secretSources: Settings['secretSources'] = {
    JWT_SECRET: 'default',
    MONGODB_URI: 'default',
    DEMO_USER_PASSWORD: 'default',
  };

  await Promise.all(SECRET_KEYS.map(async (key) => {
    let value: string | undefined;
    if (provider === 'aws') {
      const id = prefix + '/' + key.toLowerCase().replace(/_/g, '-');
      try {
        value = await reader.read(id, region);
      } catch (error) {
        console.warn(`Could not read secret ${id} (${(error as Error).name ?? 'Error'}); trying environment fallback.`);
      }
      if (value && value.trim()) secretSources[key] = 'secrets-manager';
      else value = undefined;
    }
    if (value === undefined && env[key]) {
      value = env[key];
      secretSources[key] = 'env';
    }
    if (value !== undefined) env[key] = value;
    else delete env[key];
  }));

  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    // Do not include submitted values: some fields contain secrets.
    throw new Error('Invalid configuration: ' + parsed.error.issues.map((i) => i.path.join('.')).join(', '));
  }
  const c = parsed.data;
  const production = c.NODE_ENV === 'production';
  const dbMode = c.DB_MODE ?? (production ? 'mongo' : 'memory');
  if (production && !c.JWT_SECRET) throw new Error('JWT_SECRET is required in production.');
  if (dbMode === 'mongo' && !c.MONGODB_URI) throw new Error('MONGODB_URI is required when DB_MODE=mongo.');
  const demoEnabled = c.ENABLE_DEMO_USER ? c.ENABLE_DEMO_USER === 'true' : !production;
  if (production && demoEnabled && !c.DEMO_USER_PASSWORD) {
    throw new Error('DEMO_USER_PASSWORD is required to enable the demo user in production.');
  }

  return {
    nodeEnv: c.NODE_ENV,
    port: c.PORT,
    dataMode: c.DATA_MODE ?? c.APP_MODE,
    aiMode: c.AI_MODE ?? c.APP_MODE,
    dbMode,
    secretsProvider: provider,
    awsRegion: c.AWS_REGION,
    bedrockModelId: c.BEDROCK_MODEL_ID,
    jwtSecret: c.JWT_SECRET ?? randomBytes(48).toString('hex'),
    mongoUri: c.MONGODB_URI ?? '',
    mongoDb: c.MONGODB_DB,
    jwtExpiresInSeconds: c.JWT_EXPIRES_IN_SECONDS,
    demoEnabled,
    demoEmail: c.DEMO_USER_EMAIL.toLowerCase(),
    demoPassword: c.DEMO_USER_PASSWORD ?? DEMO_PASSWORD,
    corsOrigins: c.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
    cacheTtlSeconds: c.CACHE_TTL_SECONDS,
    enabledModules: c.ENABLED_MODULES.split(',').map((s) => s.trim()).filter(Boolean),
    trustProxy: c.TRUST_PROXY,
    secretSources,
  };
}
