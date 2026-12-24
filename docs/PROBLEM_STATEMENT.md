# Competition brief — Tomato Live

Solo Software Engineer (Backend) Build, Round 2. Build by 27 Dec 2026 23:59 IST. Public GitHub repo created after 21 Dec 00:00 IST. Live solution must remain up until 31 Jan. Frontend optional; API is evaluated. 50% project and 50% 20-minute AI walkthrough. Any stack and AI tools permitted; understand every line shipped.

## Required endpoints
- POST /api/orders with Idempotency-Key header
- POST /api/orders/:id/status
- POST /api/riders/:id/location
- POST /api/riders/:id/offers/:offerId/accept
- GET /api/orders/:id
- GET /api/orders/:id/track (SSE selected)
- GET /docs (OpenAPI documentation)
- POST /api/support/ask

## Exact evaluator hooks
POST /api/eval/actors with body `{"riders": n, "restaurants": n, "customers": n, "near": {"lat", "lng"}, "rider_capacity": 2}` returns `{"riders": [{"id", "token", "capacity"}], "restaurants": [{"id", "token"}], "customers": [{"id", "token"}]}`. Enable with an environment flag on deployment. The near object contains numeric lat and lng values; n denotes counts.

GET /api/riders/:id/offers returns `{"offers": [{"offer_id", "order_id"}]}`.

POST /api/payments/webhook body `{"id", "type": "payment.succeeded", "data": {"order_id", "amount"}}`. Header `X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`. Deployment webhook secret must be `whsec_aiopen_r2_test` (public competition test value, not a production credential).

Order JSON includes id, status and total. Preserve exact endpoint paths and evaluator field names. Other request fields are not specified in the supplied brief; document proposed schemas and revisit if evaluator examples become available.

## Mandatory
M1 JWT roles customer, restaurant, rider, admin; input validation; consistent error format.
M2 Legal state transitions PLACED → ACCEPTED → READY → PICKED_UP → DELIVERED, cancellation rules, idempotent creation.
M3 Efficient rider pings every 5 seconds; offline after 60 seconds.
M4 READY triggers async dispatch. Nearest available rider in radius; accept within 30 seconds or try next rider. No double assignment or capacity overflow under parallel dispatch.
M5 Real-time rider location, order status and updated ETA for customer.
M6 Signed mock payment webhook, idempotent processing; restaurant accepts only after payment succeeds.
M7 AI support answers where is my order and why is it late using real data through tool calls; classify delay reasons for ops.

Good to have: integration tests for dispatch races; simulator creates 200 orders and 100 moving riders. Evaluator load: 100 riders, 300 orders in 2 minutes, zero double assignment. Bonus: route batching, surge-aware assignment, rate limiting. Bonus deferred.

## Scoring
API/auth 10; state/idempotency 15; location 10; dispatch 20; tracking/ETA 15; payments 10; AI 10; engineering 10; bonus +30.

## Submission
Public repo with genuine commits across build days, no secrets in history, live link works in incognito, README includes setup, .env.example, test logins, feature status, AI usage log. ARCHITECTURE.md includes diagram, data model and trade-offs. Submit repo URL, live URL and three-line summary (max 600 characters). Links lock on submission. Walkthrough emphasizes double assignment prevention, late acceptance and scaling location writes.
