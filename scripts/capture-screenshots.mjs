#!/usr/bin/env node
/**
 * Capture screenshots of the demo tenant via Chrome DevTools Protocol.
 *
 * The page is captured as the app drew it. Do not bring back a script that masks
 * real names first: it ran before the guard, renamed the live tenant to a demo
 * name and hid the very strings the guard looks for.
 *
 * Prerequisites: Chrome running with --remote-debugging-port=9222 and logged
 * into SCREENSHOT_BASE_URL. For a remote target, set
 * CONFIRM_REMOTE_SCREENSHOT to its exact hostname.
 */
import { createRequire } from 'module';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { requireScreenshotTarget } from './screenshot-auth-config.mjs';
import { requireDemoTenant, assertDemoTenant } from './screenshot-safety.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUTPUT_DIR = path.join(__dirname, '..', 'public', 'marketing');
const { baseUrl: BASE_URL } = requireScreenshotTarget();
const DEMO_ORG = requireDemoTenant();

// Ensure output dir exists
fs.mkdirSync(OUTPUT_DIR, { recursive: true });

async function getWsUrl() {
  return new Promise((resolve, reject) => {
    http.get('http://localhost:9222/json', (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        const tabs = JSON.parse(data);
        const crm = tabs.find((tab) => {
          try {
            return new URL(tab.url).origin === BASE_URL;
          } catch {
            return false;
          }
        });
        if (crm) resolve(crm.webSocketDebuggerUrl);
        else reject(new Error('CRM tab not found'));
      });
    }).on('error', reject);
  });
}

async function connectCDP(wsUrl) {
  // Dynamic import of ws if available, otherwise use built-in
  // Node 22+ has WebSocket built-in
  const WS = globalThis.WebSocket || (await import('ws')).default;
  return new Promise((resolve, reject) => {
    const ws = new WS(wsUrl);
    let id = 0;
    const pending = new Map();

    ws.onopen = () => resolve({
      send(method, params = {}) {
        return new Promise((res, rej) => {
          const msgId = ++id;
          pending.set(msgId, { resolve: res, reject: rej });
          ws.send(JSON.stringify({ id: msgId, method, params }));
        });
      },
      close() { ws.close(); }
    });

    ws.onmessage = (evt) => {
      const msg = JSON.parse(typeof evt.data === 'string' ? evt.data : evt.data.toString());
      if (msg.id && pending.has(msg.id)) {
        const { resolve: res, reject: rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    };

    ws.onerror = (err) => reject(err);
  });
}

async function captureScreenshot(cdp, filename) {
  // Fail-closed: see scripts/screenshot-safety.mjs. public/ is served anonymously.
  const bodyText = await cdp.send('Runtime.evaluate', {
    expression: 'document.body.innerText', returnByValue: true,
  });
  assertDemoTenant(bodyText?.result?.value, DEMO_ORG, filename);

  const result = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: false,
  });
  const buffer = Buffer.from(result.data, 'base64');
  const filepath = path.join(OUTPUT_DIR, filename);
  fs.writeFileSync(filepath, buffer);
  console.log(`  Saved: ${filepath} (${(buffer.length / 1024).toFixed(0)}KB)`);
  return filepath;
}

async function navigate(cdp, url) {
  await cdp.send('Page.navigate', { url });
  // Wait for load
  await new Promise(r => setTimeout(r, 3000));
}

async function setEnLocale(cdp) {
  await cdp.send('Runtime.evaluate', {
    expression: `document.cookie = "NEXT_LOCALE=en;path=/;max-age=31536000"; "ok"`
  });
}

// Pages to capture
const PAGES = [
  { path: '/', filename: 'crm-dashboard.png', wait: 4000 },
  { path: '/deals', filename: 'deals-pipeline.png', wait: 3000 },
  { path: '/companies', filename: 'companies-list.png', wait: 3000 },
  { path: '/profitability', filename: 'analytics-profitability.png', wait: 4000 },
  { path: '/budgeting', filename: 'budgeting-pnl.png', wait: 4000 },
  { path: '/inbox', filename: 'inbox-channels.png', wait: 3000 },
  { path: '/campaigns', filename: 'marketing-campaigns.png', wait: 3000 },
  { path: '/tickets', filename: 'support-tickets.png', wait: 3000 },
  { path: '/projects', filename: 'erp-projects.png', wait: 3000 },
  { path: '/settings', filename: 'platform-settings.png', wait: 3000 },
];

async function main() {
  console.log('Finding CRM tab...');
  const wsUrl = await getWsUrl();
  console.log(`Connecting to: ${wsUrl}`);

  const cdp = await connectCDP(wsUrl);
  console.log('Connected to Chrome DevTools Protocol\n');

  // Set English locale
  await setEnLocale(cdp);

  for (const page of PAGES) {
    const pageUrl = new URL(page.path, `${BASE_URL}/`).toString();
    console.log(`Capturing: ${pageUrl}`);
    await navigate(cdp, pageUrl);
    await new Promise(r => setTimeout(r, page.wait || 3000));
    await captureScreenshot(cdp, page.filename);
    console.log('');
  }

  cdp.close();
  console.log('Done! All screenshots saved to public/marketing/');
}

main().catch(err => {
  console.error('Error:', err.message);
  process.exit(1);
});
