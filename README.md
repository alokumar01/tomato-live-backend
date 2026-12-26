# Tomato Live backend

Tomato Live is a small JavaScript Express API plus an independently runnable BullMQ worker. It includes actor authentication, idempotent orders, signed mock payments, rider location heartbeats, asynchronous delivery offers, concurrency-safe rider assignment, SSE order tracking with a heuristic ETA, and Gemini backed support grounded in order tools.

## Implemented features

- JWT login, role/ownership checks, and the evaluator actor endpoint.
- Idempotent order creation, legal lifecycle transitions, and a signed mock payment webhook.
- Rider heartbeat/location updates, asynchronous BullMQ offers, and PostgreSQL-safe capacity/assignment.
- Authorized SSE tracking with ETA and grounded Gemini support using read-only order tools.
- Public project information at `/`, health at `/health`, OpenAPI at `/docs/`, production Docker image, and separate API/worker processes.

The backend is deployed on AWS EC2 and is available over HTTPS. The live health check reports PostgreSQL and Redis connectivity. The live API, Swagger UI, and OpenAPI contract are:

- API: [https://tomato.aalokkumar.dev](https://tomato.aalokkumar.dev)
- Swagger UI: [https://tomato.aalokkumar.dev/docs/](https://tomato.aalokkumar.dev/docs/)
- OpenAPI YAML: [https://tomato.aalokkumar.dev/docs/openapi.yaml](https://tomato.aalokkumar.dev/docs/openapi.yaml)

Mandatory backend functionality is implemented. Individual production verification results and known limits are described below; this project does not claim a production load test.

## Requirements

- Node.js 24 LTS
- pnpm 12.28.0 (pinned in `package.json`)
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

The API listens on `http://localhost:3000` by default. `GET /` returns public project details and relative links to `/docs/` and `/health` without authentication. `GET /health` returns HTTP 200 when PostgreSQL and Redis respond, or HTTP 503 when either check fails.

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
- `pnpm test` — loads `.env.test` and refuses to run unless PostgreSQL is local with a database name ending `_test` and Redis is local database 1
- `pnpm run db:generate` — generate the Prisma client
- `pnpm run db:migrate -- --name change_name` — create and apply a local development migration
- `pnpm run db:seed` — create local demo accounts

`pnpm run db:seed` creates `customer@tomato.local`, `restaurant@tomato.local`, `rider@tomato.local`, and `admin@tomato.local`. Their local-only password defaults to `local-demo-change-this`; set `DEMO_PASSWORD` in `.env` to choose another. The seeder refuses to run when `NODE_ENV=production`.

Integration tests use a dedicated local database and Redis DB 1. Create the test environment and database before the first run:

```sh
cp .env.test.example .env.test
docker compose exec -T postgres createdb -U tomato tomato_live_test
DATABASE_URL='postgresql://tomato:tomato_dev_password@127.0.0.1:5432/tomato_live_test?schema=public' \
DIRECT_URL='postgresql://tomato:tomato_dev_password@127.0.0.1:5432/tomato_live_test?schema=public' \
pnpm exec prisma migrate deploy
pnpm test
```

The test setup always loads `.env.test` and stops before tests if the database is not local and suffixed `_test`, or Redis is not local database 1. The ignored `.env` used by the application or deployment is not used by `pnpm test`.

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

The health, actor, order, payment webhook, rider location, rider offer, order tracking and AI support endpoints are implemented. Interactive API documentation is at `/docs` (which redirects to `/docs/`); the source OpenAPI file is served at `/docs/openapi.yaml`.

## API documentation

Open the [live Swagger UI](https://tomato.aalokkumar.dev/docs/) or `http://localhost:3000/docs/` to browse the full OpenAPI contract. The UI loads the same [`docs/openapi.yaml`](docs/openapi.yaml) file that is served at `/docs/openapi.yaml`. It documents request/response bodies, authentication, required headers, webhook signatures, errors and SSE events.

## Mock payment webhook

Set `PAYMENT_WEBHOOK_SECRET` in `.env`; for the competition deployment it must be `whsec_aiopen_r2_test`. The mock endpoint validates `X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256>` over `t + '.' + the exact raw request body`, with a 300 second timestamp tolerance. Same event ID and payload returns HTTP 200 with `duplicate: true`; conflicting reuse returns HTTP 409.

After creating an order, run:

```sh
pnpm run payment:mock <order-uuid> 12.50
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

## Live tracking and ETA

`GET /api/orders/:id/track` streams events for the owning customer or an admin. Authentication uses `Authorization: Bearer ...`. The first event is `tracking.snapshot` for an active order; a terminal order immediately sends `order.terminal`. Later events are `tracking.location`, `rider.assigned`, `order.status`, `order.payment`, or `order.terminal`. Each event's `data` is the current tracking snapshot. A delivered or cancelled order sends one `order.terminal` snapshot and closes the stream. A disconnected client can reconnect to get a fresh snapshot.

The snapshot includes order/payment status, rider ID and online state, `location_status` (`live`, `offline`, `unassigned`, `unavailable`, or `terminal`), nullable coordinates with an epoch-millisecond `last_seen`, and nullable ETA seconds/minutes. It reads status from PostgreSQL and current GPS/heartbeat from Redis. The format is this project's documented proposal; the supplied competition brief specifies the endpoint but no exact snapshot fields.

```sh
curl -N "$API_BASE_URL/api/orders/$ORDER_ID/track" \
  -H "Authorization: Bearer $CUSTOMER_TOKEN"
```

Native browser `EventSource` does not let callers set a custom Authorization header. Use curl or a browser streaming `fetch` client for this header-based endpoint. Tokens are not put in query strings.

## AI order support

`POST /api/support/ask` requires a customer JWT who owns the order or an admin JWT. The JSON body is `{ "order_id": "<uuid>", "question": "Where is my order?" }`. Ownership is checked before any provider request. The server exposes three read-only Gemini function tools: `get_order_status`, `get_tracking_info`, and `classify_delay`. Tool arguments are empty, so model generated text cannot select a different order or access a database query. The API returns an `answer`, machine-readable `facts`, `tools_used`, `model_tools_called` and a `mode` field. `model_tools_called` records only function calls actually requested by Gemini.

Set `GEMINI_API_KEY` in the ignored `.env` file to enable Gemini. The default model is `gemini-3.5-flash-lite`; `GEMINI_REQUEST_TIMEOUT_MS` defaults to 15000. Without a key, or when Gemini fails or returns invalid tool calls, the endpoint returns a clearly labeled `deterministic_fallback` based on the same server-side facts. It never labels that fallback as an AI answer. Do not commit the key.

Delay classification uses persisted timestamps and offer state. Defaults are 20 minutes in ACCEPTED preparation, 10 minutes READY without an assigned rider, and 45 minutes PICKED_UP. These are configurable with `SUPPORT_PREPARATION_DELAY_MINUTES`, `SUPPORT_ASSIGNMENT_DELAY_MINUTES`, and `SUPPORT_DELIVERY_DELAY_MINUTES`. The result is an operational threshold classification, not a promised delivery time or proof of a cause such as traffic.

```sh
curl -X POST http://localhost:3000/api/support/ask \
  -H "Authorization: Bearer $CUSTOMER_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"order_id":"<owned-order-uuid>","question":"Where is my order and why is it delayed?"}'
```

Gemini receives the customer's question and only the order facts requested by the allowed tool calls. Do not include secrets or unnecessary personal information in support questions. This implementation does not need RAG or a vector database: order and tracking facts are already structured and fetched from PostgreSQL and Redis on demand.

## Known limitations

- Payments use a signed mock webhook; there is no payment provider or refund workflow.
- ETA is a distance/speed estimate without road routing or traffic data.
- Dispatch recovery uses a bounded periodic PostgreSQL scan rather than a transactional outbox.
- `/health` checks PostgreSQL and Redis only; it does not check Gemini or worker progress.
- Gemini answers use the read-only tools when available; provider failures return an explicitly labeled deterministic fallback.

The API publishes small notifications on Redis channel `tracking:updates`. Each API process uses one dedicated subscriber and an in-memory set of its active streams. Notifications identify an order or rider; that process refreshes snapshots only for matching streams. A shared 15-second timer sends SSE keepalives and refreshes active snapshots, which also catches missed Pub/Sub messages and rider heartbeat expiry. Pub/Sub is not durable, so a reconnect always reads current authoritative state.

ETA uses Haversine distance, average speed `ETA_AVERAGE_SPEED_KMH` (25 km/h default) and `ETA_ROAD_DISTANCE_MULTIPLIER` (1.3 default). Before pickup it estimates rider-to-restaurant plus restaurant-to-customer distance; after pickup it estimates rider-to-customer distance. These are simple assumptions, not route directions: traffic, actual roads, weather, speed changes and the rider's other active deliveries are not modeled. Delivered orders have ETA zero; cancelled, unassigned, offline and unavailable-location orders have null ETA.

### Manual tracking lifecycle

Start the API (`pnpm dev`) and dispatch worker (`pnpm worker`) in separate terminals. Set `ENABLE_EVAL_ENDPOINTS=true` in `.env` for local actor setup and export the local API base URL. Then, with `jq` installed:

```sh
export API_BASE_URL=http://localhost:3000

# 1. Create one nearby customer, restaurant and online rider. Keep the returned tokens private.
ACTORS=$(curl -sS -X POST "$API_BASE_URL/api/eval/actors" \
  -H 'Content-Type: application/json' \
  -d '{"customers":1,"restaurants":1,"riders":1,"rider_capacity":2,"near":{"lat":31.25,"lng":75.70}}')
CUSTOMER_ID=$(printf '%s' "$ACTORS" | jq -r '.customers[0].id')
CUSTOMER_TOKEN=$(printf '%s' "$ACTORS" | jq -r '.customers[0].token')
RESTAURANT_ID=$(printf '%s' "$ACTORS" | jq -r '.restaurants[0].id')
RESTAURANT_TOKEN=$(printf '%s' "$ACTORS" | jq -r '.restaurants[0].token')
RIDER_ID=$(printf '%s' "$ACTORS" | jq -r '.riders[0].id')
RIDER_TOKEN=$(printf '%s' "$ACTORS" | jq -r '.riders[0].token')

# 2. Create an order and process its signed mock payment.
ORDER=$(curl -sS -X POST "$API_BASE_URL/api/orders" \
  -H "Authorization: Bearer $CUSTOMER_TOKEN" -H 'Idempotency-Key: p8-manual-001' \
  -H 'Content-Type: application/json' \
  -d "{\"restaurant_id\":\"$RESTAURANT_ID\",\"total\":18.25,\"delivery_lat\":31.26,\"delivery_lng\":75.71}")
ORDER_ID=$(printf '%s' "$ORDER" | jq -r '.id')
pnpm run payment:mock "$ORDER_ID" 18.25

# 3. Restaurant accepts the paid order and marks it READY. The worker creates an offer.
curl -sS -X POST "$API_BASE_URL/api/orders/$ORDER_ID/status" \
  -H "Authorization: Bearer $RESTAURANT_TOKEN" -H 'Content-Type: application/json' -d '{"status":"ACCEPTED"}'
curl -sS -X POST "$API_BASE_URL/api/orders/$ORDER_ID/status" \
  -H "Authorization: Bearer $RESTAURANT_TOKEN" -H 'Content-Type: application/json' -d '{"status":"READY"}'

# 4. In a separate terminal, open the customer stream before accepting the offer.
curl -N "$API_BASE_URL/api/orders/$ORDER_ID/track" -H "Authorization: Bearer $CUSTOMER_TOKEN"

# 5. Retrieve and accept the rider's offer.
OFFER_ID=null
for attempt in $(seq 1 30); do
  OFFERS=$(curl -sS "$API_BASE_URL/api/riders/$RIDER_ID/offers" -H "Authorization: Bearer $RIDER_TOKEN")
  OFFER_ID=$(printf '%s' "$OFFERS" | jq -r '.offers[0].offer_id // "null"')
  [ "$OFFER_ID" != null ] && break
  sleep 1
done
test "$OFFER_ID" != null || { echo 'No rider offer appeared'; exit 1; }
curl -sS -X POST "$API_BASE_URL/api/riders/$RIDER_ID/offers/$OFFER_ID/accept" -H "Authorization: Bearer $RIDER_TOKEN"

# 6. Send location pings, then move the order through pickup and delivery.
curl -sS -X POST "$API_BASE_URL/api/riders/$RIDER_ID/location" -H "Authorization: Bearer $RIDER_TOKEN" \
  -H 'Content-Type: application/json' -d '{"lat":31.251,"lng":75.701}'
curl -sS -X POST "$API_BASE_URL/api/orders/$ORDER_ID/status" -H "Authorization: Bearer $RIDER_TOKEN" \
  -H 'Content-Type: application/json' -d '{"status":"PICKED_UP"}'
curl -sS -X POST "$API_BASE_URL/api/riders/$RIDER_ID/location" -H "Authorization: Bearer $RIDER_TOKEN" \
  -H 'Content-Type: application/json' -d '{"lat":31.255,"lng":75.705}'
curl -sS -X POST "$API_BASE_URL/api/orders/$ORDER_ID/status" -H "Authorization: Bearer $RIDER_TOKEN" \
  -H 'Content-Type: application/json' -d '{"status":"DELIVERED"}'
```

The evaluator actor route must be enabled in `.env` for this local sequence. Set `ENABLE_EVAL_ENDPOINTS=true` for the competition deployment because the evaluator uses this endpoint. It has no authentication or rate limit, so leave it false in other environments. Run the SSE curl separately so it stays open while the other requests execute.

## Deployment readiness

The project builds one Docker image and runs the API and BullMQ worker as separate processes. Local PostgreSQL and Redis keep their data in named volumes. Their host ports bind to loopback only. API and worker services use the internal Compose URLs and start under the `application` profile.

For a local Compose run:

```sh
cp .env.example .env
# Set local secrets in .env. Leave ENABLE_EVAL_ENDPOINTS=false unless testing the evaluator hook.
docker compose up -d postgres redis
docker compose --profile application build api
docker compose --profile application run --rm api pnpm exec prisma migrate deploy
docker compose --profile application up -d api worker
docker compose --profile application ps
curl -i http://127.0.0.1:3000/health
```

The API is available on `127.0.0.1:${API_HOST_PORT:-3000}`. Put a TLS reverse proxy in front of it for a public VPS endpoint. For local development without the application containers, continue using `pnpm dev` and `pnpm worker`; `DATABASE_URL` and `REDIS_URL` in `.env` then point at the loopback ports.

### Production environment variables

Set these through the platform's secret/environment settings, not in the image or Git. `docker-compose.yml` uses `POSTGRES_USER`, `POSTGRES_PASSWORD`, and `POSTGRES_DB` for its local database and passes internal service URLs to its API and worker. `API_HOST_PORT` selects the loopback host port for the API. For the Compose password, use URL-safe characters (the example is safe); reserved characters in a hosted `DATABASE_URL` password must be URL-encoded.

| Variable | Purpose and production setting |
|---|---|
| `NODE_ENV` | Set to `production`. |
| `PORT` | API listener port; platform-provided value or `3000`. |
| `DATABASE_URL` | PostgreSQL URL reachable from both API and worker. URL-encode reserved characters in credentials. |
| `DIRECT_URL` | Matching Prisma Postgres direct URL for Prisma CLI migrations. Runtime queries use `DATABASE_URL`. |
| `REDIS_URL` | Redis URL reachable from API and worker. Use `rediss://` when the provider requires TLS. |
| `JWT_SECRET` | At least 32 characters; generate a private value with `openssl rand -hex 32`. |
| `JWT_EXPIRES_IN` | Token lifetime such as `1h`; default is `1h`. |
| `ENABLE_EVAL_ENDPOINTS` | Set to `true` for the competition deployment so the evaluator can create actors. |
| `PAYMENT_WEBHOOK_SECRET` | Set to the competition-provided `whsec_aiopen_r2_test` value through environment configuration. |
| `GEMINI_API_KEY` | Gemini API credential. Required for real model answers; without it the code reports a labeled deterministic fallback. |
| `GEMINI_MODEL` | Defaults to `gemini-3.5-flash-lite`. |
| `GEMINI_REQUEST_TIMEOUT_MS` | Gemini request timeout; defaults to `15000`. |
| `API_BASE_URL` | Public API base URL used by `scripts/mock-payment.js`; defaults to localhost. |
| `PUBLIC_DOMAIN` | Public API subdomain used by Caddy for HTTPS, e.g. `api.example.com`. |
| `RIDER_SEARCH_RADIUS_KM` | Nearby rider radius; default `5`. |
| `DISPATCH_WORKER_CONCURRENCY` | BullMQ worker concurrency; default `5`. |
| `DISPATCH_RECONCILE_INTERVAL_MS` | Worker reconciliation interval; default `5000`. |
| `ETA_AVERAGE_SPEED_KMH` | ETA model assumption; default `25`. |
| `ETA_ROAD_DISTANCE_MULTIPLIER` | ETA road-distance factor; default `1.3`. |
| `TRACKING_REFRESH_INTERVAL_MS` | SSE keepalive/snapshot refresh interval; default `15000`. |
| `SUPPORT_PREPARATION_DELAY_MINUTES` | AI support operations threshold; default `20`. |
| `SUPPORT_ASSIGNMENT_DELAY_MINUTES` | AI support operations threshold; default `10`. |
| `SUPPORT_DELIVERY_DELAY_MINUTES` | AI support operations threshold; default `45`. |
| `DEMO_PASSWORD` | Optional seed-script-only local demo password; do not run the demo seeder in production. |

### AWS deployment

The production deployment uses one Ubuntu EC2 host running Docker Compose: API, BullMQ worker, private Redis, and Caddy. PostgreSQL runs on Prisma Postgres Cloud. API and worker use the pooled database URL; Prisma migrations use the matching direct URL. The public HTTPS endpoint is [tomato.aalokkumar.dev](https://tomato.aalokkumar.dev). Follow [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for the deployment configuration and operational commands. PM2 is not used because Compose restarts the API and worker containers.

The evaluator actor hook must be enabled for competition evaluation. Keep the AWS security group and Compose network configuration private for Redis and the Express port. The documented health endpoint checks PostgreSQL and Redis, not Gemini availability or worker progress. The service must remain online through 31 January 2027 for evaluation; continued availability depends on the EC2 instance, DNS, external PostgreSQL service, and operator account remaining active.

AI-assisted implementation and verification activity is recorded in [`docs/AI_USAGE.md`](docs/AI_USAGE.md).
