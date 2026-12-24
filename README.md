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

The health, actor, order, payment webhook and rider location endpoints are implemented. `/docs`, dispatch, tracking and AI endpoints remain pending later phases.

## Mock payment webhook

Set `PAYMENT_WEBHOOK_SECRET` in `.env`; for the competition deployment it must be `whsec_aiopen_r2_test`. The mock endpoint validates `X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256>` over `t + '.' + the exact raw request body`, with a 300 second timestamp tolerance. Same event ID and payload returns HTTP 200 with `duplicate: true`; conflicting reuse returns HTTP 409.

After creating an order, run:

```sh
pnpm run payment:mock -- <order-uuid> 12.50
```

The script reads `API_BASE_URL` and `PAYMENT_WEBHOOK_SECRET` from `.env`, signs the exact JSON string it sends, and prints the HTTP response. Payment success changes `payment_status` but leaves `status` as `PLACED`; the restaurant still accepts the order separately. A payment for a cancelled order returns 409 and is not stored. This mock has no refund flow, so manual resolution would be required.

## Rider location

`POST /api/riders/:id/location` accepts `{ "lat": 31.25, "lng": 75.70 }` from that rider's JWT. Redis keeps one GEO member per rider in `riders:locations`, a 60 second `rider:<id>:heartbeat` key, and a `rider:<id>:last-seen` timestamp. Expired heartbeat keys mean offline; GEO members remain and are filtered from nearby search. Evaluator-created riders are initialized at the supplied `near` coordinates. Search radius defaults to 5 km and can be configured with `RIDER_SEARCH_RADIUS_KM`.
