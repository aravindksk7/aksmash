import { test, expect } from '@playwright/test';

test.describe('AKSmash Physics Lab & BLE CRC Inspector (AKS-12)', () => {
  test('runs synthetic RGBA pixel tracker, validates accuracy, and detects CRC-8 corruption', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await page.getByTestId('role-lab-card').click();

    // Run synthetic pixel tracker at 50 km/h, 65 rps topspin
    await page.getByTestId('lab-truth-speed').fill('50');
    await page.getByTestId('lab-truth-spin').fill('65');
    await page.getByTestId('lab-truth-axis').selectOption('0');
    await page.getByTestId('lab-run-btn').click();

    const accuracyTable = page.getByTestId('lab-accuracy-table');
    await expect(accuracyTable).toBeVisible();
    await expect(accuracyTable).toContainText('topspin');

    // Corrupt a byte in the 20-byte BLE packet and verify CRC rejection
    await page.getByTestId('ble-corrupt-btn').click();
    await expect(page.getByTestId('ble-decode-status')).toContainText(/CRC/i);

    // Regenerate fresh valid packet
    await page.getByTestId('ble-regenerate-btn').click();
    await expect(page.getByTestId('ble-decode-status')).toContainText('CRC-8 Valid');

    // Send measured Lab shot directly to Display screen
    await page.getByTestId('lab-send-display-btn').click();
    await expect(page.getByTestId('hero-speed-value')).not.toHaveText('--');
    const measuredSpeed = parseFloat(await page.getByTestId('hero-speed-value').innerText());
    expect(measuredSpeed).toBeGreaterThan(40);
    expect(measuredSpeed).toBeLessThan(60);

    expect(errors).toEqual([]);
  });

  test('measures a real 240 fps clip from its frames', async ({ page }) => {
    // Synthetic flight: 60 km/h, 60 rps topspin; made by scripts/generate-video-fixture.mjs.
    await page.goto('/');
    await page.getByTestId('role-lab-card').click();
    await page.getByTestId('lab-video-input').setInputFiles('tests/fixtures/topspin-240fps.webm');
    const note = page.getByTestId('lab-video-note');
    await expect(note).toContainText('km/h', { timeout: 25_000 });
    const [, speed, spin] = (await note.innerText()).match(/([\d.]+) km\/h · ([\d.]+) rps topspin/)!;
    expect(Math.abs(Number(speed) - 60)).toBeLessThan(3);
    expect(Math.abs(Number(spin) - 60)).toBeLessThan(5);
  });

  test('renders cleanly without horizontal overflow on iPhone 15 and iPad viewports', async ({ page }) => {
    const viewports = [
      { width: 393, height: 852 },
      { width: 1024, height: 768 },
    ];
    for (const vp of viewports) {
      await page.setViewportSize(vp);
      await page.goto('/');
      for (const nav of ['home', 'camera', 'display', 'lab']) {
        await page.getByTestId(`nav-${nav}`).click();
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
        );
        expect(overflow, `Overflow detected on ${nav} at ${vp.width}x${vp.height}`).toBe(false);
      }
    }
  });
});
