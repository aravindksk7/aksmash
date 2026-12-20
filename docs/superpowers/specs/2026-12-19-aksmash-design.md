# AKSmash Design Specification

**Date:** 2026-12-19  
**App Name:** AKSmash (`com.aksmash.tracker`)  
**Branding:** Official logo from `https://www.youtube.com/@AKSmash` (`public/assets/aksmash-logo.jpg`)  
**Target Club Hardware:** 1× iPhone 15 or newer (Camera Sensor, 1080p @ 240 fps) + 1× iPad (Live Club Meter Display)

## 1. Intent & Why
Build an offline-first table tennis telemetry system inspired by Spinsight for a local table tennis club. One app is installed on both club devices without using the Apple App Store ($0 sideloading via SideStore/Sideloadly). The iPhone sits side-on at the net post or tripod, tracks specially dotted balls (speed, 3D spin rate + axis, power/spin effect), and streams compact binary packets over direct Bluetooth Low Energy (BLE) to the iPad—requiring zero club Wi-Fi or cloud backend.

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Measure **speed** (`km/h` and `mph`), **spin** (`rps`, spin axis degrees, topspin/backspin/sidespin/mixed/no-spin), **power score**, **spin effect**, **kinetic energy (mJ)**, **launch angle**, and **net clearance (cm)** from dotted 40 mm ITTF table tennis balls.
- Native **240 fps `AVFoundation`** capture with manual fast shutter lock on iPhone 15+ to freeze high-spin balls.
- Direct offline **dual-role `CoreBluetooth`** pairing (iPhone = GATT Peripheral `"AKSmash-Cam"`, iPad = GATT Central) using a CRC-8-protected 20-byte Big-Endian binary packet plus remote command control (`START_CAPTURE`, `STOP_CAPTURE`, `RESET_SESSION`, `PING`).
- **Live Club Meter UI** on iPad: giant across-the-table hero readouts, SVG Spin Axis Dial, Club Drill Target with hit-streak tracking, spoken voice callouts, session statistics, shot history, and CSV/JSON export.
- **Physics & Video Lab** built into the app for tuning synthetic 3D dotted-ball accuracy, analyzing real slow-motion clips, and inspecting/testing 20-byte BLE packets.
- Full local Windows development workflow: strict TDD (`Vitest` parallel threads), Capacitor web-to-native bridge with a `BroadcastChannel` binary BLE simulator for 2-tab testing, and parallel Playwright E2E tests.
- Cloud macOS CI (GitHub Actions `macos-15` + Codemagic backup) producing `AKSmash-unsigned.ipa` for App-Store-free installation via SideStore or Sideloadly.

### Non-Goals (v1)
- Cloud account sync, leaderboards, or App Store distribution.
- Multi-camera 3D triangulation or automatic video highlight streaming over BLE.
- Support for personal devices of dozens of members (scoped to 2 dedicated club devices).

### Anti-Goals
- Depending on club Wi-Fi or external datacenter latency during training.
- Shipping a browser-only app that silently fails on Web Bluetooth peripheral mode or iOS Safari's 30–60 fps camera cap.
- Running nested macOS-on-Docker (`dockur/macos`) on Windows for slow, brittle, EULA-violating Xcode builds.

## 3. Technical Constraints Discovered
1. **Browser-to-Browser Bluetooth Impossible:** Web Bluetooth only implements GATT Central (no Peripheral advertising/GATT server), and iOS Safari has zero Web Bluetooth support.
2. **Mobile Browser FPS Cap:** `getUserMedia` on iOS Safari typically caps at 30–60 fps, insufficient to track dots rotating at 100+ rps without severe aliasing.
3. **macOS on Docker (`dockur/macos`) Unsuitable:** Nested virtualization over WSL2, no Metal acceleration, sluggish Xcode compiles, brittle Keychain/2FA signing, and Apple EULA violation. Cloud Apple Silicon CI (`macos-15` / Codemagic M2) resolves this cleanly for $0.

## 4. Approaches Considered

| Approach | Description | Trade-offs | Decision |
|----------|-------------|------------|----------|
| **1. Capacitor iOS + Native Swift Plugins** | One `.ipa` wrapping a fast React/TypeScript web UI with local Swift plugins (`AVFoundation` 240 fps, `BallSpinEngine`, dual-role `CoreBluetooth`). | Full native speed & offline BLE on iOS + instant Windows UI/TDD/Playwright iteration. Small glue layer. | **Selected** |
| **2. Pure Native SwiftUI** | 100% SwiftUI app with direct Metal/Accelerate vision and CoreBluetooth. | Smallest binary, zero WebView overhead, but impossible to preview/iterate UI on Windows without 3–5 min cloud builds. | Rejected |
| **3. SwiftUI + C++/OpenCV** | Shared C++/OpenCV core compiled on Windows and iOS. | Bit-for-bit identical CV math across platforms, but heavy `opencv2.xcframework` cloud builds and still slow Windows UI loop. | Rejected |

## 5. Architecture & Contracts

### 5.1 Dual-Role Native Plugin (`native-plugins/aksmash-native`)
- **`AKSmashCameraPlugin.swift`**: Selects highest-FPS `AVCaptureDevice.Format` (1080p @ 240 fps preferred, 720p fallback), locks manual shutter exposure, sends small JPEG preview frames for placing the calibration markers, runs `BallTracker` on a dedicated `.userInteractive` queue, emits `strokeDetected` (ball and dot positions per frame), `sensorStatus` and `captureState`. Speed and spin are solved from each stroke by `src/core/strokeAnalyzer.ts`, so the shipped solver is the tested one.
- **`AKSmashBluetoothPlugin.swift`**:
  - Peripheral mode (iPhone Camera): advertises `"AKSmash-Cam"` with Service UUID `A4530001-5A4B-4D53-4821-000000000001`.
  - Central mode (iPad Display): scans, connects, subscribes to Shot/Status notifications, writes remote commands.
- **`src/core/bleCodec.ts`** (the only codec; the Swift plugin passes raw bytes through):
  - Service UUID: `A4530001-5A4B-4D53-4821-000000000001`
  - Shot Telemetry Char (Notify): `A4530002-5A4B-4D53-4821-000000000001`
  - Sensor Status Char (Notify): `A4530003-5A4B-4D53-4821-000000000001`
  - Remote Command Char (Write): `A4530004-5A4B-4D53-4821-000000000001`
  - 20-byte Big-Endian packet: version (`0x01`), flags (`spinType` 0..4), `speedKmh*100` (u16), `spinRps*100` (u16), `spinAxisDeg*10` (i16), `powerScore*10` (u16), `spinEffect*10` (u16), `launchAngleDeg*10` (i16), `netClearanceCm*10` (i16), `confidence*100` (u8), `fps` (u16), `crc8` (CRC-8-CCITT `0x07` over bytes 0..18).
  - 8-byte status packet: version, flags (capturing, plain ball), tracking state, `fps` (u16), shutter denominator (u16), `crc8`.
  - The command characteristic requires an encrypted (paired) link.

### 5.2 ITTF Calibration & Spinsight Physics
- Constants: Table length `2.74 m`, width `1.525 m`, net height `0.1525 m`, ball diameter `0.040 m` (`r = 0.020 m`), mass `0.0027 kg`.
- 3-point calibration (`leftEdge`, `netTop`, `rightEdge`) computes `pixelsPerMeter`, camera `tiltAngleRad`, `tableYpx`, `netXpx`, and transforms pixel coordinates into table-relative meters (`xM = 0` at net, `yM = 0` at surface, `+yM` upward).
- 3D Spin Solver back-projects interior dark dots onto the unit front hemisphere (`u² + v² <= 0.96`), searches for the one rotation per frame that best explains dot positions across all frames up to 6 apart, refines it by Gauss-Newton, resolves spins beyond half a turn per frame from the Magnus curve of the flight, and maps `ω` to `spinRps`, `spinAxisDeg` (`0°` topspin, `180°` backspin, `±90°` sidespin), and `spinType`.
- Power & Energy: `Et = 0.5*m*v²`, `Er = 0.5*(2/3*m*r²)*(2π*rps)²`, `energyMj = (Et+Er)*1000`, `spinEffect` calibrated against `140 rps` pro benchmark, `powerScore` calibrated against `110 km/h` and `130 rps`.

### 5.3 Web/Simulator Transport
On non-native platforms (Windows browser / Playwright), `src/native/aksmashBridge.ts` routes every shot and remote command through `BroadcastChannel('aksmash-ble-sim')` using the real 20-byte `bleCodec` with CRC-8 verification.
