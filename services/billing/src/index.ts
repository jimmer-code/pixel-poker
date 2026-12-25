import { createBillingService } from './server.ts';

const host = process.env['HOST']?.trim() || '127.0.0.1';
const portRaw = Number(process.env['PORT'] ?? '4355');
const port = Number.isInteger(portRaw) && portRaw > 0 && portRaw < 65536 ? portRaw : 4355;
const dbPath = process.env['DB_PATH']?.trim() || './data/pixel-poker-billing.sqlite';
const publicBaseUrl = process.env['PUBLIC_BASE_URL']?.trim() || 'https://poker.acity.me';

const service = createBillingService({
  dbPath,
  publicBaseUrl,
  creemApiKey: process.env['CREEM_API_KEY'],
  creemEnv: process.env['CREEM_ENV'],
  creemWebhookSecret: process.env['CREEM_WEBHOOK_SECRET'],
  creemBaseUrlOverride: process.env['CREEM_BASE_URL'],
  proMonthlyProductId: process.env['CREEM_PRODUCT_PRO_MONTHLY'],
  proLifetimeProductId: process.env['CREEM_PRODUCT_PRO_LIFETIME'],
  resendApiKey: process.env['RESEND_API_KEY'],
  resendFrom: process.env['RESEND_FROM'],
});

service.server.listen(port, host, () => {
  console.log(JSON.stringify({ event: 'listening', service: 'pixel-poker-billing', host, port }));
});

function shutdown(signal: string): void {
  console.log(JSON.stringify({ event: 'shutdown', signal }));
  void service.close().finally(() => process.exit(0));
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
