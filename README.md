# Meridian — FX & Crypto Dashboard

[![CI](https://github.com/msethi2012/nestjs-fx-crypto-dashboard/actions/workflows/ci.yml/badge.svg)](https://github.com/msethi2012/nestjs-fx-crypto-dashboard/actions/workflows/ci.yml)
![coverage](docs/coverage-badge.svg)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A full-stack dashboard for currency exchange rates and cryptocurrency markets. **NestJS 11** serves the API, **MongoDB with Mongoose** stores users, watchlists and AI answers, and **React + Vite** provides the frontend. **Amazon Bedrock** (Converse API) analyzes the market data.

Market data comes from two free, keyless APIs:

- [Frankfurter](https://frankfurter.dev/) for ECB foreign-exchange reference rates
- [Coinbase Exchange](https://docs.cdp.coinbase.com/exchange/reference/exchangerestapi_getproductstats) for cryptocurrency statistics and daily candles

The default mode is fully offline: it uses responses recorded on 1 January 2027 and a deterministic local analyst. No API keys or external accounts are needed to try it.

## Modules

| Module | Features |
|---|---|
| **Currency Exchange** | Nine currencies, selectable base currency, 7/30/90-day history, volatility statistics, currency converter, personal watchlist and AI analysis |
| **Crypto Markets** | BTC, ETH, SOL, XRP, ADA and DOGE; 24-hour changes and volume, price history, annualized volatility, maximum drawdown, sorting and watchlists, plus AI analysis |

## Architecture

```mermaid
flowchart LR
    Browser["React + Vite dashboard"] --> HTTP["NestJS API<br/>JWT auth, validation, rate limits"]
    subgraph Backend["Backend"]
        HTTP --> Registry["Module registry"]
        Registry --> FX["Currency Exchange module"]
        Registry --> Crypto["Crypto Markets module"]
        FX --> Market["Market data service<br/>cache + fixture fallback"]
        Crypto --> Market
        FX --> AI["AI analysis service"]
        Crypto --> AI
        HTTP --> Repo["Repository interface"]
        Registry --> Repo
    end
    Market --> Frankfurter["Frankfurter API"]
    Market --> Coinbase["Coinbase Exchange API"]
    Market -.-> Fixtures["Recorded fixtures"]
    AI --> Bedrock["Amazon Bedrock"]
    AI -.-> Mock["Offline analyst"]
    Repo --> Mongo[("MongoDB / Mongoose")]
    Repo -.-> Memory[("In-memory demo storage")]
    Secrets["AWS Secrets Manager"] -.-> Backend
```

Code follows a layered structure under backend/src/:

- domain: market calculations, validation and the repository contract
- application: authentication and AI use cases
- infrastructure: settings, secrets, market-data providers and storage
- modules: feature plug-ins
- interface: NestJS controllers and HTTP error handling

## Quickstart

Requires Node.js 22 or later.

```bash
git clone https://github.com/msethi2012/nestjs-fx-crypto-dashboard.git
cd nestjs-fx-crypto-dashboard
npm ci
cp .env.example .env
npm run dev
```

Open http://localhost:5173, click **Use demo account**, then **Sign in**.

| Email | Password |
|---|---|
| demo@example.com | FxDemo12345! |

You can also create your own account. The default in-memory database resets when the backend stops.

To run the production-style single server locally:

```bash
npm run build
npm start
# http://localhost:8080 serves both the dashboard and API
```

### Docker

```bash
docker build -t nestjs-fx-crypto-dashboard .
docker run --rm -p 8080:8080 nestjs-fx-crypto-dashboard
```

With persistent MongoDB:

```bash
docker compose up --build
```

Both options open on http://localhost:8080. The Docker defaults run a local demo with the demo account enabled.

## Live data and Amazon Bedrock

```bash
export APP_MODE=live
export AWS_REGION=us-east-1
export BEDROCK_MODEL_ID=us.amazon.nova-lite-v1:0
aws configure   # or use an AWS IAM role
npm start
```

Enable access to the chosen model in Amazon Bedrock in your region. The IAM role needs bedrock:InvokeModel. You can enable the two live integrations independently with DATA_MODE=live and AI_MODE=live.

Live responses are cached for five minutes. If a public API fails, the app returns the recorded fixture and labels it **Recorded fallback**. If Bedrock fails, the app returns and labels a calculated summary. Answers are informational and are not financial advice.

To refresh the recorded fixtures (requires internet access, no keys):

```bash
npm run record -w backend
```

## API

All endpoints except health, registration, login and demo information require Authorization: Bearer <token>.

| Method | Path | Description |
|---|---|---|
| GET | /api/health | Service and runtime modes |
| POST | /api/auth/register | Register with name, email and password |
| POST | /api/auth/login | Sign in and receive a JWT |
| GET | /api/auth/me | Current user |
| GET | /api/modules | Enabled modules |
| GET | /api/modules/fx/overview?base=USD&days=30 | Currency rates and history |
| POST | /api/modules/fx/convert | Convert JSON amount, from and to |
| GET | /api/modules/crypto/overview?days=30 | Cryptocurrency overview |
| GET | /api/modules/crypto/coins/BTC?days=7 | One cryptocurrency |
| PUT | /api/modules/:module/watchlist/:symbol | Save or remove a symbol with {"enabled": true} |
| POST | /api/modules/:module/ask | Analyze with JSON {"question": "...", "days": 30}; supports base for FX or symbol for crypto as a query parameter |
| GET | /api/modules/:module/insights | The current user's recent answers |

## Adding a module

1. Create backend/src/modules/<id>/index.ts exporting a PluginModule from backend/src/modules/registry.ts.
2. Register it in backend/src/modules/index.ts.
3. Add the matching view to frontend/src/modules/registry.tsx.
4. Include its id in ENABLED_MODULES (default fx,crypto).

Each module's routes automatically require sign-in and are mounted under /api/modules/<id>.

## Secrets & configuration

- **Local:** copy .env.example to .env. All .env files are gitignored and excluded from Docker builds; only .env.example, containing empty secret fields, is committed.
- **CI:** GitHub Actions reads optional JWT_SECRET, MONGODB_URI and DEMO_USER_PASSWORD from repository secrets. Tests use an isolated mock configuration and pass when these secrets are absent.
- **Production:** set SECRETS_PROVIDER=aws. The settings loader reads AWS Secrets Manager secrets named fx-crypto/jwt-secret, fx-crypto/mongodb-uri and fx-crypto/demo-user-password (change the prefix with SECRET_PREFIX). If a cloud secret is missing or cannot be read, it falls back to the corresponding environment variable. Secret values are never logged.
- **AWS credentials:** use an IAM role, ECS task role or local AWS profile. The AWS SDK default credential chain supplies them; no credentials are stored in the repository.
- **Scanning:** Gitleaks scans the full Git history on every push and pull request.

| Variable | Default | Purpose |
|---|---|---|
| APP_MODE | mock | mock or live for both data and AI |
| DATA_MODE, AI_MODE | value of APP_MODE | Independent overrides |
| NODE_ENV | development | development, test or production |
| PORT | 8080 | HTTP port |
| DB_MODE | memory; mongo in production | Storage backend |
| MONGODB_URI | empty | **Secret.** MongoDB connection string |
| MONGODB_DB | fx_crypto_dashboard | Database name |
| JWT_SECRET | random per process | **Secret.** At least 32 characters; required in production |
| JWT_EXPIRES_IN_SECONDS | 43200 | Session lifetime |
| SECRETS_PROVIDER | env | env or aws |
| SECRET_PREFIX | fx-crypto | AWS Secrets Manager name prefix |
| AWS_REGION | us-east-1 | Region for Bedrock and Secrets Manager |
| BEDROCK_MODEL_ID | us.amazon.nova-lite-v1:0 | Bedrock model or inference profile |
| ENABLE_DEMO_USER | true outside production; false in production | Seed the demo account |
| DEMO_USER_EMAIL | demo@example.com | Demo email |
| DEMO_USER_PASSWORD | local demo password | **Secret in production.** Required if enabling the production demo user |
| CORS_ORIGINS | localhost and 127.0.0.1 on port 5173 | Comma-separated allowed origins |
| CACHE_TTL_SECONDS | 300 | Live market-data cache |
| ENABLED_MODULES | fx,crypto | Enabled plug-ins |
| TRUST_PROXY | 0 | Number of trusted reverse proxies |

## Deployment

Use an existing MongoDB deployment and an AWS container service such as ECS Fargate or App Runner. Attach an IAM role allowing bedrock:InvokeModel and secretsmanager:GetSecretValue for the application's secrets.

Create the signing secret in AWS Secrets Manager:

```bash
openssl rand -hex 48 | aws secretsmanager create-secret --name fx-crypto/jwt-secret --secret-string file:///dev/stdin
```

Create fx-crypto/mongodb-uri similarly. Then run the container with:

```bash
docker run --rm -p 8080:8080 \
  -e NODE_ENV=production \
  -e SECRETS_PROVIDER=aws \
  -e APP_MODE=live \
  -e DB_MODE=mongo \
  -e AWS_REGION=us-east-1 \
  nestjs-fx-crypto-dashboard
```

Production requires a stable JWT secret and, when MongoDB is selected, a MongoDB URI. The demo account is disabled by default in production. Serve the application behind HTTPS and set TRUST_PROXY appropriately when behind a load balancer.

## Testing

```bash
npm run lint
npm run test:backend      # Jest + Supertest; fails below 90% coverage
npm run test:frontend     # Vitest + React Testing Library
npm run build

cd frontend
npx playwright install chromium   # first run only
cd ..
npm run test:e2e          # Playwright against the built app and mock backend
```

Backend coverage thresholds apply to statements, branches, functions and lines. Tests do not need internet access or cloud credentials.

Current results: 30 backend tests with 99.45% line coverage; 15 frontend component tests; 3 Playwright tests.

The CI workflow runs lint, backend coverage, frontend tests and build, Playwright, a Docker build and smoke test, and Gitleaks.

## License

[MIT](LICENSE)
