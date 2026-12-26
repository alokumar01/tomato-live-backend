FROM node:24-bookworm-slim

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates openssl \
  && rm -rf /var/lib/apt/lists/* \
  && npm install --global pnpm@12.28.0

COPY --chown=node:node . .

RUN DATABASE_URL='postgresql://tomato:build-only@localhost:5432/tomato_live?schema=public' \
  DIRECT_URL='postgresql://tomato:build-only@localhost:5432/tomato_live?schema=public' \
  pnpm install --frozen-lockfile \
  && DATABASE_URL='postgresql://tomato:build-only@localhost:5432/tomato_live?schema=public' \
    DIRECT_URL='postgresql://tomato:build-only@localhost:5432/tomato_live?schema=public' \
    pnpm exec prisma generate \
  && pnpm prune --prod \
  && chmod -R a+rX /app

ENV NODE_ENV=production
EXPOSE 3000
USER node

CMD ["node", "src/server.js"]
