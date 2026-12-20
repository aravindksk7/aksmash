// Opens the app twice, as an emulated iPhone and iPad, with the iOS plugins replaced by
// tests/emulator/ios-plugins.js. Usage: npm run emulate. Close both windows to stop.
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const server = await createServer({ server: { host: '127.0.0.1', port: 5180 } });
await server.listen();
const url = server.resolvedUrls.local[0];

const strokes = JSON.parse(readFileSync('tests/fixtures/swift-strokes.json', 'utf8'));
const net = JSON.parse(readFileSync('tests/fixtures/swift-net-strokes.json', 'utf8'));
const browser = await chromium.launch({
  headless: false,
  args: ['--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'],
});
const context = await browser.newContext({ viewport: null });

const control = await browser.newBrowserCDPSession();
const first = await context.newPage();
const firstSession = await context.newCDPSession(first);
const { targetInfo } = await firstSession.send('Target.getTargetInfo');

async function newWindow() {
  const opened = context.waitForEvent('page');
  await control.send('Target.createTarget', {
    url: 'about:blank',
    newWindow: true,
    browserContextId: targetInfo.browserContextId,
  });
  return opened;
}

async function openDevice(role, left, top, width, height) {
  // Pages of one context share Bluetooth's BroadcastChannel; newWindow keeps them side by side.
  const page = await newWindow();
  await page.addInitScript({ path: 'tests/emulator/ios-plugins.js' });
  await page.addInitScript((options) => window.installIosEmulator(options), { role, strokes, net });
  await page.goto(url);
  const cdp = await context.newCDPSession(page);
  const { windowId } = await cdp.send('Browser.getWindowForTarget');
  await cdp.send('Browser.setWindowBounds', { windowId, bounds: { left, top, width, height } });
  await page.getByTestId(`role-${role}-card`).click();
  return page;
}

const phone = await openDevice('camera', 0, 0, 900, 900);
const tablet = await openDevice('display', 900, 0, 1000, 900);
await first.close();
console.log(`Emulated iPhone and iPad are open (${url}). Close both windows to stop.`);

await Promise.all([phone, tablet].map((p) => p.isClosed() || p.waitForEvent('close', { timeout: 0 })));
await browser.close();
await server.close();
process.exit(0);
