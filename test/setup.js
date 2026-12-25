import dotenv from 'dotenv';

dotenv.config({ path: '.env.test', override: true });

function isLoopback(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

function validateTestDatabase() {
  const databaseUrl = process.env.DATABASE_URL;
  const redisUrl = process.env.REDIS_URL;
  if (!databaseUrl || !redisUrl) {
    throw new Error('Tests require .env.test with local DATABASE_URL and REDIS_URL values.');
  }

  let database;
  let redis;
  try {
    database = new URL(databaseUrl);
    redis = new URL(redisUrl);
  } catch {
    throw new Error('Tests require valid local DATABASE_URL and REDIS_URL values in .env.test.');
  }

  const databaseName = decodeURIComponent(database.pathname.replace(/^\//, ''));
  if (!isLoopback(database.hostname) || !databaseName.endsWith('_test')) {
    throw new Error('Refusing integration tests: DATABASE_URL must use loopback and a database ending in _test.');
  }
  if (!isLoopback(redis.hostname) || redis.pathname !== '/1') {
    throw new Error('Refusing integration tests: REDIS_URL must use loopback Redis database 1.');
  }
}

validateTestDatabase();

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET ??= 'test-secret-for-local-automated-tests-only-32chars';
process.env.ENABLE_EVAL_ENDPOINTS ??= 'false';
process.env.PAYMENT_WEBHOOK_SECRET ??= 'test-payment-webhook-secret-only';
