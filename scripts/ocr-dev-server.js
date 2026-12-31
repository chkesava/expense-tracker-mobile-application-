#!/usr/bin/env node
/**
 * SPENDLY-807/809: run the upi-receipt-ocr function on this PC so the
 * Spendly Test build (SPENDLY-175) can scan screenshots without touching
 * Netlify or production.
 *
 *   npm run ocr:dev            # http://127.0.0.1:8787/.netlify/functions/upi-receipt-ocr
 *   adb reverse tcp:8787 tcp:8787   (npm run device:reverse does this too)
 *
 * The test APK is built with EXPO_PUBLIC_SHARE_URL=http://127.0.0.1:8787
 * (scripts/build-test-apk.js), the emulator host is the only host the test
 * app may call (lib/networkGuard.ts), and the emulator cleartext plugin lets
 * http through for it. ID tokens come from the Auth emulator, which
 * firebase-admin verifies when FIREBASE_AUTH_EMULATOR_HOST is set, so no
 * service account is needed. The Gemini key comes from GEMINI_API_KEY in
 * .env (gitignored) or the shell. The key never leaves this machine: the
 * phone only ever talks to this server.
 */
const http = require('http');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.OCR_DEV_PORT || 8787);
const EMULATOR_HOST = process.env.EXPO_PUBLIC_FIREBASE_EMULATOR_HOST || '127.0.0.1';

// Re-exec under tsx so the TypeScript handler and its shared imports load.
if (!process.env.__OCR_DEV_TSX) {
  const tsx = path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
  const result = spawnSync(tsx, [__filename], {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, __OCR_DEV_TSX: '1' },
  });
  process.exit(result.status ?? 1);
}

const { getMergedEnvFileVars } = require('./common');
const envFile = getMergedEnvFileVars();
const apiKey = (process.env.GEMINI_API_KEY || envFile.GEMINI_API_KEY || '').trim();
if (!apiKey) {
  console.error('GEMINI_API_KEY is not set. Add it to .env (gitignored) or the shell and start again.');
  process.exit(1);
}

process.env.FIREBASE_AUTH_EMULATOR_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || `${EMULATOR_HOST}:9099`;
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-spendly';

const { getApps, initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
if (getApps().length === 0) initializeApp({ projectId: process.env.GCLOUD_PROJECT });

const { createUpiReceiptOcrHandler } = require('../netlify/functions/upi-receipt-ocr');
const handle = createUpiReceiptOcrHandler({
  verifyIdToken: async (token) => {
    const decoded = await getAuth().verifyIdToken(token);
    return { uid: decoded.uid };
  },
  apiKey,
  fetch,
});

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  if (url.pathname !== '/.netlify/functions/upi-receipt-ocr') {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Only /.netlify/functions/upi-receipt-ocr is served here.' }));
    return;
  }
  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', async () => {
    const started = Date.now();
    try {
      const result = await handle({
        httpMethod: req.method,
        headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : v])),
        body: Buffer.concat(chunks).toString('utf8'),
      });
      res.writeHead(result.statusCode, result.headers);
      res.end(result.body);
      // Status and timing only: never the receipt.
      console.log(`${new Date().toISOString()} ${req.method} ocr -> ${result.statusCode} (${Date.now() - started} ms)`);
    } catch (error) {
      console.error('ocr-dev-server failed:', error instanceof Error ? error.message : error);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Receipt scanning failed. Try again.' }));
    }
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`OCR dev server on http://127.0.0.1:${PORT}/.netlify/functions/upi-receipt-ocr`);
  console.log(`Auth emulator: ${process.env.FIREBASE_AUTH_EMULATOR_HOST} · project ${process.env.GCLOUD_PROJECT}`);
  console.log('Run "adb reverse tcp:8787 tcp:8787" (or npm run device:reverse) so the phone can reach it.');
});
