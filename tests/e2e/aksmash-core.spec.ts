import { test, expect } from '@playwright/test';

test.describe('AKSmash Core Flows (AKS-8, AKS-9, AKS-10)', () => {
  test('Home screen renders AKSmash brand, YouTube logo, and all 3 role cards (AKS-8)', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.goto('/');
    await expect(page.getByRole('heading', { name: /AKSMASH/i })).toBeVisible();

    // Verify official @AKSmash logo image loaded cleanly
    const logo = page.getByTestId('home-logo');
    await expect(logo).toBeVisible();
    const loaded = await logo.evaluate((img: HTMLImageElement) =>
      img.complete
        ? img.naturalWidth > 0
        : new Promise<boolean>((resolve) => {
            img.addEventListener('load', () => resolve(img.naturalWidth > 0), { once: true });
            img.addEventListener('error', () => resolve(false), { once: true });
          })
    );
    expect(loaded).toBe(true);

    await expect(page.getByTestId('role-camera-card')).toBeVisible();
    await expect(page.getByTestId('role-display-card')).toBeVisible();
    await expect(page.getByTestId('role-lab-card')).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('iPad Live Club Meter updates metrics, toggles units, tracks drill streak & exports (AKS-9)', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.setViewportSize({ width: 1024, height: 768 });

    await page.goto('/');
    await page.getByTestId('role-display-card').click();

    await expect(page.getByTestId('hero-speed-value')).toHaveText('--');
    await expect(page.getByTestId('spin-axis-dial')).toBeVisible();

    // Trigger simulated Topspin Loop
    await page.getByTestId('sim-shot-topspin-loop').click();
    const speedKmhText = await page.getByTestId('hero-speed-value').innerText();
    const speedKmh = parseFloat(speedKmhText);
    expect(speedKmh).toBeGreaterThan(40);

    const spinText = await page.getByTestId('hero-spin-value').innerText();
    expect(parseFloat(spinText)).toBeGreaterThan(50);

    const powerText = await page.getByTestId('hero-power-value').innerText();
    expect(parseFloat(powerText)).toBeGreaterThan(30);

    // Toggle km/h -> mph and verify conversion ratio
    await page.getByTestId('unit-toggle-btn').click();
    await expect(page.getByTestId('unit-toggle-btn')).toHaveText(/mph/i);
    const speedMph = parseFloat(await page.getByTestId('hero-speed-value').innerText());
    expect(Math.abs(speedMph - speedKmh * 0.621371)).toBeLessThan(1.5);

    // Voice callout toggle
    const voiceBtn = page.getByTestId('voice-toggle-btn');
    await voiceBtn.click();
    await expect(voiceBtn).toHaveAttribute('aria-pressed', 'true');

    // Fire another shot & verify shot history grows
    await page.getByTestId('sim-shot-flat-smash').click();
    const rows = page.locator('[data-testid="shot-history-table"] tbody tr');
    await expect(rows).toHaveCount(2);

    // Export CSV and JSON downloads
    const [csvDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-csv-btn').click(),
    ]);
    expect(csvDownload.suggestedFilename()).toMatch(/\.csv$/);
    await expect(page.getByTestId('export-status')).toContainText('CSV');

    const [jsonDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-json-btn').click(),
    ]);
    expect(jsonDownload.suggestedFilename()).toMatch(/\.json$/);
    await expect(page.getByTestId('export-status')).toContainText('JSON');

    // Reset session clears shots once confirmed
    page.on('dialog', (d) => void d.accept());
    await page.getByTestId('reset-session-btn').click();
    await expect(page.getByTestId('hero-speed-value')).toHaveText('--');
    expect(errors).toEqual([]);
  });

  test('iPhone Camera Sensor calibration, FPS/shutter controls, and capture toggle (AKS-10)', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.setViewportSize({ width: 393, height: 852 });

    await page.goto('/');
    await page.getByTestId('role-camera-card').click();

    await expect(page.getByTestId('calibration-status-badge')).toContainText('Valid');
    const beforeMetrics = await page.getByTestId('calibration-status-badge').innerText();

    // Move left edge marker via calibration canvas click
    await page.getByTestId('cal-btn-leftEdge').click();
    const canvas = page.getByTestId('calibration-canvas');
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.click(box!.x + box!.width * 0.18, box!.y + box!.height * 0.76);

    const afterMetrics = await page.getByTestId('calibration-status-badge').innerText();
    expect(afterMetrics).not.toBe(beforeMetrics);

    // Adjust FPS & shutter settings
    await page.getByTestId('camera-fps-select').selectOption('120');
    await page.getByTestId('camera-shutter-select').selectOption('4000');
    await page.getByTestId('camera-ball-mode-select').selectOption('spinsight-dotted');

    await page.getByTestId('start-capture-btn').click();
    await expect(page.getByTestId('stop-capture-btn')).toBeVisible();

    await page.getByTestId('broadcast-test-shot-btn').click();
    await expect(page.getByTestId('camera-sent-count')).toContainText('Not delivered: 1');

    expect(errors).toEqual([]);
  });
});
