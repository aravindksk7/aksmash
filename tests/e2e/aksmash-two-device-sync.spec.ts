import { test, expect } from '@playwright/test';

test.describe('AKSmash 2-Device Live BLE Sync (AKS-11)', () => {
  test('Camera page broadcasts CRC-8 binary shot packets directly to Display page and remote Reset syncs', async ({ context }) => {
    const camErrors: string[] = [];
    const dispErrors: string[] = [];

    // BroadcastChannel operates between pages sharing the same BrowserContext & origin
    const pageCamera = await context.newPage();
    const pageDisplay = await context.newPage();

    pageCamera.on('pageerror', (e) => camErrors.push(e.message));
    pageDisplay.on('pageerror', (e) => dispErrors.push(e.message));

    await pageCamera.setViewportSize({ width: 393, height: 852 });
    await pageDisplay.setViewportSize({ width: 1024, height: 768 });

    await pageCamera.goto('/');
    await pageDisplay.goto('/');

    await pageCamera.getByTestId('role-camera-card').click();
    await pageDisplay.getByTestId('role-display-card').click();

    // 1. iPhone starts BLE advertising as AKSmash-Cam
    await pageCamera.getByTestId('ble-advertise-btn').click();
    await expect(pageCamera.getByTestId('ble-status-pill')).toContainText('Advertising');

    // 2. iPad scans & connects to AKSmash-Cam
    await pageDisplay.getByTestId('ble-scan-btn').click();
    const connectBtn = pageDisplay.getByTestId('ble-connect-aksmash-web-cam');
    await expect(connectBtn).toBeVisible();
    await connectBtn.click();

    // Both devices show Connected status
    await expect(pageDisplay.getByTestId('ble-status-pill')).toContainText('AKSmash-Cam');
    await expect(pageCamera.getByTestId('ble-status-pill')).toContainText('AKSmash-iPad');

    // 3. Camera fires a topspin loop shot over 20-byte binary BLE codec
    await pageCamera.getByTestId('camera-test-preset').selectOption('topspin-loop');
    await pageCamera.getByTestId('broadcast-test-shot-btn').click();
    await expect(pageCamera.getByTestId('camera-sent-count')).toContainText('Packets sent: 1');

    // Display receives and updates Speed / Spin / Power in real time
    await expect(pageDisplay.getByTestId('hero-speed-value')).not.toHaveText('--');
    const dispSpeed = parseFloat(await pageDisplay.getByTestId('hero-speed-value').innerText());
    const dispSpin = parseFloat(await pageDisplay.getByTestId('hero-spin-value').innerText());
    expect(dispSpeed).toBeGreaterThan(50);
    expect(dispSpin).toBeGreaterThan(70);

    // 4. Display starts the camera remotely and sees it running
    await pageDisplay.getByTestId('remote-start-btn').click();
    await expect(pageCamera.getByTestId('stop-capture-btn')).toBeVisible();
    await expect(pageDisplay.getByTestId('camera-status')).toContainText('Camera on');

    // 5. Display sends remote RESET_SESSION command back to Camera
    pageDisplay.on('dialog', (d) => void d.accept());
    await pageDisplay.getByTestId('reset-session-btn').click();
    await expect(pageDisplay.getByTestId('hero-speed-value')).toHaveText('--');
    await expect(pageCamera.getByTestId('camera-sent-count')).toContainText('Packets sent: 0');

    expect(camErrors).toEqual([]);
    expect(dispErrors).toEqual([]);

    await pageCamera.close();
    await pageDisplay.close();
  });
});
