// Fail any unexpected outbound network request during backend tests.
import dotenv from 'dotenv';

globalThis.fetch = (() => {
  throw new Error('Network access is disabled in backend tests.');
}) as typeof fetch;

// Do not load a developer's local .env during tests.
dotenv.config = (() => ({ parsed: {} })) as typeof dotenv.config;
