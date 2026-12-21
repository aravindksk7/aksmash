import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';

const net = JSON.parse(readFileSync('tests/fixtures/swift-net-strokes.json', 'utf8'));
const strokes = JSON.parse(readFileSync('tests/fixtures/swift-strokes.json', 'utf8'));

function collectErrors(page: Page, errors: string[]) {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
}

test.describe('Accurate speed and spin (AKS-19)', () => {
  test('carries flicker, speed quality and place from the iPhone to the iPad, and keeps the power choice', async ({ context }, info) => {
    const errors: string[] = [];
    const open = async (role: 'camera' | 'display', width: number, height: number) => {
      const page = await context.newPage();
      collectErrors(page, errors);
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

    await phone.getByTestId('placement-net').click();
    await phone.getByTestId('open-preview-btn').click();
    await phone.getByTestId('ball-setup-btn').click();
    await expect(phone.getByTestId('lens-source')).toHaveText('Calibrated intrinsics');
    await phone.getByTestId('ble-advertise-btn').click();
    await tablet.getByTestId('ble-scan-btn').click();
    await tablet.getByTestId('ble-connect-emulated-iphone').click();
    await tablet.getByTestId('remote-start-btn').click();
    await expect(tablet.getByTestId('camera-status')).toContainText('Camera on');

    await phone.evaluate('window.iosEmulator.toggleFlicker()');
    await expect(phone.getByTestId('flicker-warning')).toBeVisible();
    await expect(tablet.getByTestId('camera-flicker')).toBeVisible();

    expect(await phone.evaluate(`window.iosEmulator.hit(${strokes.length})`)).toBe(true);
    await expect(tablet.getByTestId('hero-speed-label')).toHaveText('Speed at net');
    await expect(tablet.getByTestId('speed-quality')).toHaveText('High');
    await expect(phone.getByTestId('live-speed-quality')).toHaveText('Speed: High');
    await phone.screenshot({ path: info.outputPath('phone.png'), fullPage: true });

    await phone.evaluate('window.iosEmulator.toggleFlicker()');
    await expect(phone.getByTestId('flicker-warning')).toHaveCount(0);
    await expect(tablet.getByTestId('camera-flicker')).toHaveCount(0);

    // 12 m/s and 60 rps: movement and rotation together.
    await tablet.getByTestId('power-unit-kmh').click();
    const powerKmh = 3.6 * (12 + 2 * Math.PI * 60 * 0.02);
    expect(Math.abs(parseFloat(await tablet.getByTestId('hero-power-value').innerText()) / powerKmh - 1)).toBeLessThan(0.05);
    await tablet.screenshot({ path: info.outputPath('tablet.png'), fullPage: true });
    await tablet.reload();
    await tablet.getByTestId('role-display-card').click();
    await expect(tablet.getByTestId('power-unit-kmh')).toHaveAttribute('aria-checked', 'true');
    expect(errors).toEqual([]);
  });

  test('measures Lab flights drawn through a real lens', async ({ page }, info) => {
    const errors: string[] = [];
    collectErrors(page, errors);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/');
    await page.getByTestId('role-lab-card').click();
    await page.getByTestId('lab-truth-speed').fill('50');
    await page.getByTestId('lab-truth-spin').fill('60');
    const error = async (metric: string) => parseFloat(await page.getByTestId(`lab-${metric}-error`).innerText());

    await page.getByTestId('lab-camera-mode').selectOption({ label: 'Pinhole Net 0.75 m' });
    await page.getByTestId('lab-run-btn').click();
    await expect(page.getByTestId('lab-accuracy-table')).toBeVisible();
    expect(await error('spin')).toBeLessThan(5);
    expect(await error('axis')).toBeLessThan(10);
    expect(await error('speed')).toBeLessThan(5);
    await page.screenshot({ path: info.outputPath('lab.png'), fullPage: true });

    await page.getByTestId('lab-camera-mode').selectOption({ label: 'Pinhole Whole Table 2.4 m' });
    await page.getByTestId('lab-cross-court').fill('30');
    await page.getByTestId('lab-depth-offset').fill('0.5');
    const packet = await page.getByTestId('ble-hex-input').inputValue();
    await page.getByTestId('lab-run-btn').click();
    await expect(page.getByTestId('ble-hex-input')).not.toHaveValue(packet);
    expect(await error('speed')).toBeLessThan(5);
    expect(errors).toEqual([]);
  });
});
