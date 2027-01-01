import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { AppError } from '../domain/errors';
import type { Repository, User } from '../domain/storage';
import type { Settings } from '../infrastructure/config';

export function validate<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue.path.join('.');
    throw new AppError(400, (field ? field + ': ' : '') + issue.message);
  }
  return result.data;
}

const email = z.string().trim().toLowerCase().email().max(254);
const signupSchema = z.object({
  email,
  password: z.string().min(8).max(128),
  name: z.string().trim().min(1).max(80),
});
const loginSchema = z.object({
  email,
  password: z.string().min(1).max(128),
});

export interface PublicUser {
  id: string;
  email: string;
  name: string;
}

function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password, salt);
  return salt + ':' + key.toString('hex');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, 'hex');
  const actual = await derive(password, salt);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function publicUser(user: User): PublicUser {
  return { id: user.id, email: user.email, name: user.name };
}

export class AuthService {
  constructor(private readonly repo: Repository, private readonly settings: Settings) {}

  async seedDemo(): Promise<void> {
    if (!this.settings.demoEnabled) return;
    if (!(await this.repo.findUserByEmail(this.settings.demoEmail))) {
      await this.repo.createUser({
        id: randomUUID(),
        email: this.settings.demoEmail,
        name: 'Demo User',
        passwordHash: await hashPassword(this.settings.demoPassword),
      });
    }
  }

  private session(user: User) {
    const token = jwt.sign({}, this.settings.jwtSecret, {
      algorithm: 'HS256',
      subject: user.id,
      expiresIn: this.settings.jwtExpiresInSeconds,
      issuer: 'fx-crypto-dashboard',
    });
    return { token, user: publicUser(user) };
  }

  async signup(input: unknown) {
    const data = validate(signupSchema, input);
    const user: User = {
      id: randomUUID(),
      email: data.email,
      name: data.name,
      passwordHash: await hashPassword(data.password),
    };
    await this.repo.createUser(user);
    return this.session(user);
  }

  async login(input: unknown) {
    const data = validate(loginSchema, input);
    const user = await this.repo.findUserByEmail(data.email);
    if (!user) {
      // Spend comparable time on unknown accounts.
      await derive(data.password, 'unknown-account-salt');
      throw new AppError(401, 'Invalid email or password');
    }
    if (!(await verifyPassword(data.password, user.passwordHash))) {
      throw new AppError(401, 'Invalid email or password');
    }
    return this.session(user);
  }

  async authenticate(header: string | undefined): Promise<PublicUser> {
    if (!header || !header.startsWith('Bearer ')) throw new AppError(401, 'Please sign in');
    let id: string;
    try {
      const payload = jwt.verify(header.slice(7), this.settings.jwtSecret, {
        algorithms: ['HS256'],
        issuer: 'fx-crypto-dashboard',
      });
      if (typeof payload === 'string' || !payload.sub) throw new Error('Invalid token');
      id = payload.sub;
    } catch {
      throw new AppError(401, 'Invalid or expired session');
    }
    const user = await this.repo.findUserById(id);
    if (!user) throw new AppError(401, 'Invalid or expired session');
    return publicUser(user);
  }
}
