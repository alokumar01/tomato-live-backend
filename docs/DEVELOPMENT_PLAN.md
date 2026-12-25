# Development plan

One phase at a time. Every phase ends with actual test results, developer review and a suggested commit. Dates are targets, not guarantees.

| Phase | Target | Acceptance criteria |
|---|---|---|
| P0 Foundation | Dec 21 | JavaScript Express boots; health endpoint; env validation; Postgres/Redis Compose healthy; test script; no business features |
| P1 Data model | Dec 21 | Actor schema, migrations, constraints and user/profile ID mapping implemented; business decisions remain for P3+ |
| P2 Auth/eval | Dec 21 | JWT/RBAC/ownership helpers, exact actor hook with flag, demo accounts, unauthorized/invalid requests rejected |
| P3 Orders | Dec 22 | Implemented exact endpoints; legal transitions; concurrent same-key creation yields one order; conflicting key rejected; unpaid accept rejected; awaiting review |
| P4 Payments | Dec 22 | Implemented raw-body HMAC; amount/order validation; timestamp; forged/stale/duplicate cases; atomic update; awaiting review |
| P5 Locations | Dec 23 | Implemented valid coordinates, rider ownership, GEO search, heartbeat 60s and stale rider filtering; awaiting review |
| P6/P7 Dispatch and acceptance | Dec 24–25 | Implemented READY async dispatch, BullMQ worker, nearest eligible rider, evaluator offers endpoint, 30-second delayed expiry, reconciliation, transactional assignment/capacity, late-accept rejection and lifecycle capacity release; awaiting human review |
| P8 Tracking | Dec 25 | Implemented authorized SSE snapshots, status/GPS/payment/assignment events, ETA, reconnect refresh and disconnect cleanup; 62 tests pass; awaiting human review |
| P9 AI | Dec 25 | Real LLM tool calls, read-only authorized tools, grounded answers, delay classification, provider failure handling; implemented, 67 tests and live smoke passed, awaiting human review |
| P10 Tests/simulator | Dec 26 | 200 orders/100 moving riders simulator; 300-order/100-rider load scenario; invariant checks; actual results |
| P11 Docs/deploy | Dec 26 | /docs complete; API and worker deployed; exact hooks enabled; smoke tests, SSE and payment verified; uptime plan |
| P12 Final checks | Dec 27 | README, architecture, AI log, test logins, feature status, no secrets, incognito check |
| P13 Walkthrough | Dec 27 | Explain locks, late acceptance, scaling, retries and trade-offs; verify submission links; target 18:00 IST |

Deploy a basic smoke test earlier if feasible. Keep bonuses deferred. No paid provider or deployment choice without user approval.
