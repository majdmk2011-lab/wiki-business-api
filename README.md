# Wiki Business API

Private backend source for the Wiki Business accounting application.

## Build
GitHub Actions builds the API for Node.js 24 and bundles runtime dependencies into a single `index.mjs` file suitable for a Neon Function deployment.

The workflow runs on pushes to `main` and can also be started manually from the Actions tab.

## Runtime secrets
Configure `JWT_SECRET` as a Neon Function secret. Neon injects `DATABASE_URL` for the deployed branch.

Optional:
- `APP_ORIGINS`: comma-separated exact browser origins allowed by CORS. Leave unset until the real frontend origin is known; cross-origin requests are then denied.

## Routes
- `GET /health`
- `POST /login` with JSON `{ "username": "...", "password": "..." }`
- `GET /me` with Bearer token
- `GET /branches` with Bearer token
- `GET /currencies` with Bearer token
- `GET /accounts` with Bearer token

This API is intended for the development branch until all security, accounting, and acceptance tests pass.