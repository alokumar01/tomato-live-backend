# Tomato Live backend

Tomato Live is a small JavaScript Express API plus an independently runnable BullMQ worker. It includes actor authentication, idempotent orders, signed mock payments, rider location heartbeats, asynchronous delivery offers and concurrency-safe rider assignment. Tracking/SSE and AI support remain later phases.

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

Run the dispatch worker in a second terminal:

```sh
pnpm worker
```

Use `pnpm dev:worker` during development. Configure worker parallelism with `DISPATCH_WORKER_CONCURRENCY` (default 5) and reconciliation frequency with `DISPATCH_RECONCILE_INTERVAL_MS` (default 5000). Run the worker anywhere orders can become READY.

## Scripts

- `pnpm run dev` — start with Node's file watcher
- `pnpm worker` — run dispatch and offer expiry jobs
- `pnpm dev:worker` — run the worker with Node's file watcher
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

The health, actor, order, payment webhook, rider location and rider offer endpoints are implemented. `/docs`, tracking and AI endpoints remain pending later phases.

## Mock payment webhook

Set `PAYMENT_WEBHOOK_SECRET` in `.env`; for the competition deployment it must be `whsec_aiopen_r2_test`. The mock endpoint validates `X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256>` over `t + '.' + the exact raw request body`, with a 300 second timestamp tolerance. Same event ID and payload returns HTTP 200 with `duplicate: true`; conflicting reuse returns HTTP 409.

After creating an order, run:

```sh
pnpm run payment:mock -- <order-uuid> 12.50
```

The script reads `API_BASE_URL` and `PAYMENT_WEBHOOK_SECRET` from `.env`, signs the exact JSON string it sends, and prints the HTTP response. Payment success changes `payment_status` but leaves `status` as `PLACED`; the restaurant still accepts the order separately. A payment for a cancelled order returns 409 and is not stored. This mock has no refund flow, so manual resolution would be required.

## Rider location

`POST /api/riders/:id/location` accepts `{ "lat": 31.25, "lng": 75.70 }` from that rider's JWT. Redis keeps one GEO member per rider in `riders:locations`, a 60 second `rider:<id>:heartbeat` key, and a `rider:<id>:last-seen` timestamp. Expired heartbeat keys mean offline; GEO members remain and are filtered from nearby search. Evaluator-created riders are initialized at the supplied `near` coordinates. Search radius defaults to 5 km and can be configured with `RIDER_SEARCH_RADIUS_KM`.

## Dispatch and offers

When the restaurant changes a paid order from `ACCEPTED` to `READY`, the API commits the status and then enqueues dispatch. The worker searches online riders near the restaurant in ascending distance order, skips riders without PostgreSQL capacity, and creates one persisted offer. Offers expire 30 seconds after creation. BullMQ retries transient failures up to five times with exponential backoff. No-rider retries use a PostgreSQL deadline that backs off from 30 seconds to a five-minute cap; periodic reconciliation respects that deadline and also finds expired pending offers.

`GET /api/riders/:id/offers` returns exactly `{ "offers": [{ "offer_id": "...", "order_id": "..." }] }`. `POST /api/riders/:id/offers/:offerId/accept` accepts for the authenticated rider. Repeating an already successful accept returns HTTP 200 with `duplicate: true` and does not consume another capacity slot. An expired offer returns HTTP 409 even before its expiry job runs.

PostgreSQL owns assignment and capacity. A pending offer reserves a slot; acceptance converts that reservation to `Rider.activeAssignments`. Assignment and capacity checks lock the order row, then the rider row. Partial unique indexes allow at most one pending and one accepted offer per order. Delivery or cancellation releases an active assignment once. After expiry, riders not offered before are tried first; previously offered riders can be tried again after a 60-second cooldown.

Example acceptance request:

```sh
curl -X POST "http://localhost:3000/api/riders/$RIDER_ID/offers/$OFFER_ID/accept" \
  -H "Authorization: Bearer $RIDER_TOKEN"
```

The API and worker share PostgreSQL and Redis configuration. BullMQ keeps a bounded recent job history. Reconciliation checks up to 100 READY orders and 100 expired offers per pass, then continues on later passes if more remain.
