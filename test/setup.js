import 'dotenv/config';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET ??= 'test-secret-for-local-automated-tests-only-32chars';
process.env.ENABLE_EVAL_ENDPOINTS ??= 'false';
process.env.PAYMENT_WEBHOOK_SECRET ??= 'test-payment-webhook-secret-only';
