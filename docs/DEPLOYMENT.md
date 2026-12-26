# AWS EC2 deployment

Tomato Live is deployed at [https://tomato.aalokkumar.dev](https://tomato.aalokkumar.dev). The running production shape is one Ubuntu EC2 host with Docker Compose for the API, BullMQ worker, private Redis, and Caddy; PostgreSQL stays in Prisma Postgres Cloud. This guide documents that topology and the repeatable setup and maintenance steps. It does not provision AWS resources or publish an image.

## 1. Create EC2 and DNS

Create an Ubuntu 24.04 LTS EC2 instance in or near the Prisma Postgres region. In its security group allow:

- TCP 22 from your current IP only.
- TCP 80 from `0.0.0.0/0` and `::/0` for HTTP and certificate validation.
- TCP 443 from `0.0.0.0/0` and `::/0` for HTTPS.

Do not open Redis 6379 or API 3000. They are private Compose services.

At your DNS provider, add an `A` record for the chosen API subdomain (for example `api.example.com`) pointing to the EC2 public IPv4 address. Use an Elastic IP if you need the address to survive instance replacement. Set `PUBLIC_DOMAIN` to exactly that hostname below. Caddy obtains HTTPS automatically after DNS points to the instance and ports 80/443 are reachable.

## 2. SSH and install Git and Docker

Replace the placeholders with your key path and instance public IP:

```sh
ssh -i ~/.ssh/YOUR_KEY.pem ubuntu@EC2_PUBLIC_IP
sudo apt update
sudo apt install -y git ca-certificates curl
```

Install Docker Engine and the Compose plugin from Docker's Ubuntu apt repository:

```sh
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
sudo tee /etc/apt/sources.list.d/docker.sources >/dev/null <<EOF2
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF2
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo docker run --rm hello-world
sudo docker compose version
```

Keep using `sudo docker ...` unless you intentionally grant the Ubuntu user membership in Docker's powerful `docker` group.

## 3. Clone the public repository

Replace `OWNER` with the GitHub account or organization that owns this public repository:

```sh
sudo mkdir -p /opt/tomato-live-backend
sudo chown ubuntu:ubuntu /opt/tomato-live-backend
cd /opt/tomato-live-backend
git clone https://github.com/alokumar01/tomato-live-backend.git .
```

## 4. Create the private production environment file

```sh
cd /opt/tomato-live-backend
umask 077
cp .env.prod.example .env.prod
chmod 600 .env.prod
nano .env.prod
```

Set `DATABASE_URL` to the Prisma Postgres pooled URL for API/worker runtime. Set `DIRECT_URL` to the matching direct URL for migrations. Both must identify the same database and use the same intended credential. Keep URL reserved characters percent-encoded. Set `PUBLIC_DOMAIN` to the DNS hostname, `API_BASE_URL` to `https://` plus that hostname, `GEMINI_API_KEY` to your private key, and `JWT_SECRET` to the output from `openssl rand -hex 32` run in your own terminal. Keep `ENABLE_EVAL_ENDPOINTS=true` and set `PAYMENT_WEBHOOK_SECRET=whsec_aiopen_r2_test`. Never paste the file or secret values into chat or Git.

Prisma Postgres uses the pooled host for app traffic and the direct host for migrations. `DIRECT_URL` is consumed by Prisma CLI; API and worker use `DATABASE_URL`.

## 5. Build and inspect Compose configuration

The project builds the application image directly on EC2; there is no Docker Hub or ECR step.

The Dockerfile keeps the runtime user as `node`, assigns copied project files to that user, and explicitly grants read/traverse permissions after dependencies and Prisma Client are generated. The image therefore does not rely on the EC2 checkout's file modes or umask. `docs/openapi.yaml` is part of the image and is served by the API at `/docs/openapi.yaml`.

```sh
sudo docker compose --env-file .env.prod -f compose.prod.yaml build api worker
sudo docker compose --env-file .env.prod -f compose.prod.yaml config -q
```

`config -q` validates without printing the resolved configuration or credentials.

## 6. Start Redis, inspect/apply migrations, then start the app

Start Redis first and wait for its health check:

```sh
sudo docker compose --env-file .env.prod -f compose.prod.yaml up -d redis
sudo docker compose --env-file .env.prod -f compose.prod.yaml ps
```

Inspect the migration state using the direct URL. If migrations are pending and there are no unexpected existing tables/data or migration conflicts, apply the checked-in migrations:

```sh
sudo docker compose --env-file .env.prod -f compose.prod.yaml run --rm --no-deps api pnpm exec prisma migrate status
sudo docker compose --env-file .env.prod -f compose.prod.yaml run --rm --no-deps api pnpm exec prisma migrate deploy
sudo docker compose --env-file .env.prod -f compose.prod.yaml run --rm --no-deps api pnpm exec prisma migrate status
```

`migrate deploy` only applies checked-in pending migrations; it does not reset the database. Stop if the status is unexpected or migration output reports a conflict. Do not use `migrate reset` or `db push` against production.

Start the API, worker, and Caddy:

```sh
sudo docker compose --env-file .env.prod -f compose.prod.yaml up -d api worker caddy
sudo docker compose --env-file .env.prod -f compose.prod.yaml ps
sudo docker compose --env-file .env.prod -f compose.prod.yaml logs --tail=100 api worker caddy redis
```

The host publishes only Caddy ports 80 and 443. API port 3000 and Redis port 6379 are not published.

## 7. Restart and update

Compose services use `restart: unless-stopped`; Docker is enabled at boot, so the containers return after a host restart. Check with:

```sh
sudo systemctl is-enabled docker
sudo docker compose --env-file .env.prod -f compose.prod.yaml ps
```

For a one-time reboot verification, schedule this when a brief interruption is acceptable:

```sh
sudo reboot
```

Reconnect using the SSH command above, then run the Compose `ps` command again. `unless-stopped` containers should be running after Docker starts. Do not reboot during active evaluation traffic.

To update after a reviewed Git commit:

```sh
cd /opt/tomato-live-backend
git pull --ff-only origin main
sudo docker compose --env-file .env.prod -f compose.prod.yaml build api worker
sudo docker compose --env-file .env.prod -f compose.prod.yaml run --rm --no-deps api pnpm exec prisma migrate status
sudo docker compose --env-file .env.prod -f compose.prod.yaml run --rm --no-deps api pnpm exec prisma migrate deploy
sudo docker compose --env-file .env.prod -f compose.prod.yaml up -d api worker caddy
sudo docker compose --env-file .env.prod -f compose.prod.yaml ps
```

Use this only after reviewing the commit and its migrations. Keep `.env.prod` and named Redis/Caddy volumes when updating.

## 8. Public verification checklist

Run these after Caddy is healthy and DNS/HTTPS are ready:

```sh
curl -i https://api.example.com/health
curl -i https://api.example.com/docs/
curl -i https://api.example.com/docs/openapi.yaml
```

Then use the live evaluator/API lifecycle and the examples in README and Swagger UI to verify:

1. Create evaluator actors (`POST /api/eval/actors`) and authenticate with `POST /api/auth/login`.
2. Create an order twice with the same customer and `Idempotency-Key`; verify one order and stable replay.
3. Send a signed mock payment and verify forged/stale signatures fail.
4. Restaurant accepts the paid order, then moves it to `READY`; verify the worker creates an offer.
5. Rider location update, offer list and offer acceptance succeed for the correct rider.
6. Competing acceptance/capacity requests cannot over-assign a rider; delivery releases capacity.
7. Keep `GET /api/orders/:id/track` open with `curl -N`; confirm location and status SSE events arrive through Caddy.
8. Ask the authorized owner `POST /api/support/ask`; confirm real Gemini function-call mode and facts match order/tracking state. Test a different customer is rejected.

Use synthetic evaluator actors and do not run test cleanup against production. Verify actual statuses, event names, tools and response mode from the live responses; do not infer them from container health.

## PM2

PM2 is not needed for this deployment. Docker Compose already keeps the API and worker as separate containers and restarts them after unexpected exits or host restart. Running PM2 inside those containers would add a second process supervisor without improving this setup. PM2 is useful if you run Node directly on a VM without Docker, which is not this architecture.


## Official references

- [Docker Engine on Ubuntu](https://docs.docker.com/engine/install/ubuntu/)
- [Prisma Postgres connection strings](https://www.prisma.io/docs/postgres/database/connecting-to-your-database)
- [Caddy reverse proxy streaming](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#streaming)
