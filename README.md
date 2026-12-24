# Tomato Live backend

Tomato Live is a small JavaScript Express API. Implemented phases include configuration validation, PostgreSQL and Redis health checks, actor persistence, JWT login, the gated evaluator actor endpoint, and order creation, access, state transitions and idempotency. Payments and later competition features are not implemented yet.

## Requirements

- Node.js 22 or newer (Node.js 24 LTS recommended)
- pnpm 10 or newer
- Docker Compose

## Local setup

```sh
pnpm install
cp .env.example .env
docker compose up -d
pnpm run db:generate
pnpm exec prisma migrate deploy
pnpm run db:seed
pnpm run dev
```

The API listens on `http://localhost:3000` by default. `GET /health` returns HTTP 200 when PostgreSQL and Redis respond, or HTTP 503 when either check fails.

## Scripts

- `pnpm run dev` — start with Node's file watcher
- `pnpm start` — start the server
- `pnpm test` — run integration tests
- `pnpm run db:generate` — generate the Prisma client
- `pnpm run db:migrate -- --name change_name` — create and apply a local development migration
- `pnpm run db:seed` — create local demo accounts

`pnpm run db:seed` creates `customer@tomato.local`, `restaurant@tomato.local`, `rider@tomato.local`, and `admin@tomato.local`. Their local-only password defaults to `local-demo-change-this`; set `DEMO_PASSWORD` in `.env` to choose another. The seeder refuses to run when `NODE_ENV=production`.

`POST /api/auth/login` accepts `{ "email": "...", "password": "..." }` and returns `{ "token": "...", "actor": { "id": "...", "role": "..." } }`. `POST /api/eval/actors` follows the evaluator response contract and is disabled unless `ENABLE_EVAL_ENDPOINTS=true`.

Order creation uses `Idempotency-Key` and `{ "restaurant_id": "<uuid>", "total": 12.50, "delivery_lat": 31.25, "delivery_lng": 75.70 }`. Equivalent replay returns HTTP 200; first creation returns 201.

```sh
curl -X POST http://localhost:3000/api/orders \
  -H "Authorization: Bearer $CUSTOMER_TOKEN" \
  -H 'Idempotency-Key: order-demo-001' \
  -H 'Content-Type: application/json' \
  -d '{"restaurant_id":"<restaurant-uuid>","total":12.50,"delivery_lat":31.25,"delivery_lng":75.70}'
```

`GET /api/orders/:id` is available to the owning customer, responsible restaurant, assigned rider, or admin. `POST /api/orders/:id/status` accepts `{ "status": "ACCEPTED|READY|PICKED_UP|DELIVERED|CANCELLED" }`. The responsible restaurant accepts only after P4 marks payment successful. Before pickup, the customer, restaurant, or admin may cancel; cancellation does not perform a refund.

The health, actor and order endpoints are implemented. `/docs`, payment, rider location, dispatch, tracking and AI endpoints remain pending later phases.
