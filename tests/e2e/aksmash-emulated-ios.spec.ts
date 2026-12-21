import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';

type Recorded = { name: string; speedKmh: number; spinRps: number };
type Emulator = {
  hit: (index: number) => boolean;
  toggleBluetooth: () => boolean;
  files: Record<string, string>;
  shared: string[];
};

const net: { strokes: Recorded[] } = JSON.parse(readFileSync('tests/fixtures/swift-net-strokes.json', 'utf8'));
const strokes: Recorded[] = JSON.parse(readFileSync('tests/fixtures/swift-strokes.json', 'utf8'));
const emulator = <T>(page: Page, run: (e: Emulator) => T) =>
  page.evaluate(`(${run.toString()})(window.iosEmulator)`) as Promise<T>;

test('runs the native code path from calibration to export on an emulated iPhone and iPad', async ({ context }, info) => {
  const errors: string[] = [];
  const open = async (role: 'camera' | 'display', width: number, height: number) => {
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(`${role}: ${e.message}`));
    await page.setViewportSize({ width, height });
    await page.addInitScript({ path: 'tests/emulator/ios-plugins.js' });
    await page.addInitScript(
      (options) => (window as unknown as { installIosEmulator: (o: unknown) => void }).installIosEmulator(options),
      { role, strokes, net }
    );
    await page.goto('/');
    await page.getByTestId(`role-${role}-card`).click();
    return page;
  };
  const phone = await open('camera', 852, 393);
  const tablet = await open('display', 1180, 820);
  const shot = (page: Page, name: string) => page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true });

  // Calibrate on the live picture. Hide the emulator's stroke bar so it never covers the canvas.
  await phone.getByTestId('open-preview-btn').click();
  await phone.addStyleTag({ content: '#ios-emulator-bar { display: none !important }' });
  const canvas = phone.getByTestId('calibration-canvas');
  const box = (await canvas.boundingBox())!;
  for (const [key, x, y] of [['leftEdge', 154, 840], ['netTop', 960, 750], ['rightEdge', 1766, 840]] as const) {
    await phone.getByTestId(`cal-btn-${key}`).click();
    await canvas.click({ position: { x: (x / 1920) * box.width, y: (y / 1080) * box.height } });
  }
  // A dotted ball is set up first: its distance is measured and the focus locked on it.
  await phone.getByTestId('ball-setup-btn').click();
  await expect(phone.getByTestId('calibration-status-badge')).toContainText('Valid');
  await expect(phone.getByTestId('ball-setup-help')).toContainText('m away');
  await shot(phone, '1-calibrated');

  // Pair, then start the phone's camera from the tablet.
  await phone.getByTestId('ble-advertise-btn').click();
  await tablet.getByTestId('ble-scan-btn').click();
  await tablet.getByTestId('ble-connect-emulated-iphone').click();
  await expect(tablet.getByTestId('ble-status-pill')).toContainText('AKSmash-Cam');
  await tablet.getByTestId('remote-start-btn').click();
  await expect(phone.getByTestId('stop-capture-btn')).toBeVisible();
  await expect(tablet.getByTestId('camera-status')).toContainText('Camera on');

  // Strokes recorded from the Swift tracker arrive on the tablet with the right numbers.
  for (const [i, s] of strokes.entries()) {
    expect(await playStroke(phone, i)).toBe(true);
    await expect(phone.getByTestId('camera-sent-count')).toContainText(`Packets sent: ${i + 1}`);
    await expect
      .poll(async () => Math.abs(parseFloat(await tablet.getByTestId('hero-speed-value').innerText()) / s.speedKmh - 1))
      .toBeLessThan(0.04);
    await expect(phone.getByTestId('live-status')).toHaveText('Ball tracked');
    await expect(tablet.getByTestId('camera-status')).toHaveText('Ball tracked');
    const spin = parseFloat(await tablet.getByTestId('hero-spin-value').innerText());
    expect(Math.abs(spin / s.spinRps - 1)).toBeLessThan(0.05);
  }
  await shot(phone, '2-capturing');
  await shot(tablet, '3-live-meter');

  // A shot hit while Bluetooth is off is reported as undelivered, and the link returns by itself.
  await emulator(tablet, (e) => e.toggleBluetooth());
  await expect(phone.getByTestId('ble-status-pill')).toContainText('Advertising');
  await playStroke(phone, 0);
  await expect(phone.getByTestId('camera-sent-count')).toContainText('Not delivered: 1');
  await emulator(tablet, (e) => e.toggleBluetooth());
  await expect(tablet.getByTestId('ble-status-pill')).toContainText('AKSmash-Cam');
  await expect(tablet.getByText('Bluetooth is off')).toHaveCount(0);

  // Export goes through the share sheet with every delivered shot.
  await tablet.getByTestId('export-csv-btn').click();
  await expect.poll(() => emulator(tablet, (e) => e.shared.length)).toBe(1);
  const [csv] = await emulator(tablet, (e) => Object.values(e.files));
  expect(csv.trim().split('\n')).toHaveLength(strokes.length + 1);
  await shot(tablet, '4-after-reconnect');

  expect(errors).toEqual([]);
});

function playStroke(page: Page, index: number): Promise<boolean> {
  return page.evaluate((i) => (window as unknown as { iosEmulator: Emulator }).iosEmulator.hit(i), index);
}

test('fits the calibration picture and its controls on an iPhone held sideways', async ({ page, context }, info) => {
  await page.setViewportSize({ width: 852, height: 393 });
  const cdp = await context.newCDPSession(page);
  // iPhone 15 Pro in landscape: camera cutout on the sides, home bar below.
  const insets = { top: 0, left: 59, right: 59, bottom: 21 };
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
  await page.addInitScript({ path: 'tests/emulator/ios-plugins.js' });
  await page.addInitScript(
    (options) => (window as unknown as { installIosEmulator: (o: unknown) => void }).installIosEmulator(options),
    { role: 'camera', strokes, net }
  );
  await page.goto('/');
  await page.getByTestId('role-camera-card').click();
  await page.getByTestId('open-preview-btn').click();
  await page.addStyleTag({ content: '#ios-emulator-bar { display: none !important }' });

  // All visible at once, without scrolling by hand, clear of the cutout and the home bar.
  for (const id of ['calibration-canvas', 'quick-capture-btn', 'cal-btn-leftEdge', 'cal-btn-netTop', 'cal-btn-rightEdge']) {
    await expect
      .poll(async () => {
        const box = (await page.getByTestId(id).boundingBox())!;
        return (
          box.y >= 0 && box.y + box.height <= 393 - insets.bottom &&
          box.x >= insets.left && box.x + box.width <= 852 - insets.right
        );
      }, { message: `${id} fits on screen` })
      .toBe(true);
  }
  const picture = (await page.getByTestId('calibration-canvas').boundingBox())!;
  expect(picture.width / picture.height).toBeCloseTo(16 / 9, 1);
  expect(picture.width).toBeGreaterThan(450);
  await page.screenshot({ path: info.outputPath('landscape.png') });
});

test('net camera: set up with a ball, then every pass is measured by itself', async ({ page }, info) => {
  await page.setViewportSize({ width: 852, height: 393 });
  await page.addInitScript({ path: 'tests/emulator/ios-plugins.js' });
  await page.addInitScript(
    (options) => (window as unknown as { installIosEmulator: (o: unknown) => void }).installIosEmulator(options),
    { role: 'camera', strokes, net }
  );
  await page.goto('/');
  await page.getByTestId('role-camera-card').click();
  await page.getByTestId('placement-net').click();
  await page.addStyleTag({ content: '#ios-emulator-bar { display: none !important }' });

  await expect(page.getByTestId('start-capture-btn')).toBeDisabled();

  await page.getByTestId('open-preview-btn').click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: info.outputPath('net-1-place-ball.png') });
  await page.getByTestId('ball-setup-btn').click();
  await expect(page.getByTestId('calibration-status-badge')).toContainText(/Focus locked · [\d.]+ m · 5 dots seen/);
  await expect(page.getByTestId('ball-setup-btn')).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('net-2-ready.png') });

  await page.getByTestId('quick-capture-btn').click();
  for (const [i, s] of net.strokes.entries()) {
    expect(await playStroke(page, strokes.length + i)).toBe(true);
    await expect
      .poll(async () => {
        const [speed] = (await page.getByTestId('live-result').innerText({ timeout: 2000 })).split(' ');
        return Math.abs(parseFloat(speed) / s.speedKmh - 1);
      })
      .toBeLessThan(0.05);
  }
  await page.screenshot({ path: info.outputPath('net-3-tracked.png') });

  // The setup is kept for next time.
  await page.reload();
  await page.getByTestId('role-camera-card').click();
  await expect(page.getByTestId('calibration-status-badge')).toContainText('Focus locked');
});
