# AKSmash — Table Tennis Speed, Spin & Power Tracker

Offline-first Spinsight-style table tennis telemetry app built for a **local club setup**:
- **Device 1:** iPhone 15 or newer (**240 fps Camera Sensor** with manual fast shutter & 3D dotted-ball tracking)
- **Device 2:** iPad (**Live Club Meter** with giant Speed, Spin, and Power cards, Spin Axis Dial, drill streaks, voice callouts, and exports)
- **Link:** Direct **offline Bluetooth Low Energy (CoreBluetooth)** using a CRC-8-protected 20-byte Big-Endian packet (zero club Wi-Fi needed)
- **Branding:** Official `@AKSmash` logo (`https://www.youtube.com/@AKSmash`)

## Architecture
- **Web UI + Capacitor 7 Shell** (`src/`): React 19, TypeScript, Tailwind CSS v4, Lucide icons.
- **Core Physics & Codec** (`src/core/`): ITTF 3-point calibration (`2.74 m`), 3D hemisphere dot-pattern spin solver, kinetic energy / power index, 20-byte BLE binary codec, synthetic dotted-ball pixel simulator & RGBA frame tracker.
- **Native iOS Plugin** (`native-plugins/aksmash-native/`): Swift `AVFoundation` 240 fps manual-shutter capture, zero-copy `BallSpinEngine.swift`, and dual-role `CoreBluetooth` (`CBPeripheralManager` + `CBCentralManager`).
- **Windows Dev & Verification:** Full `BroadcastChannel` binary BLE simulator allowing 2-tab live testing in Chromium.

## Local Commands (Windows)
```powershell
npm install
npm run typecheck      # TypeScript strict check
npm test               # Parallel Vitest unit tests (35 tests)
npm run build          # Production Vite build
npx cap sync ios       # Sync web bundle + aksmash-native plugin to ios/
npm run test:e2e       # Parallel Playwright E2E test suite
```

## Build & Install on iPhone + iPad Without the App Store ($0)
See [docs/INSTALL_IOS_WITHOUT_APP_STORE.md](docs/INSTALL_IOS_WITHOUT_APP_STORE.md) for the complete GitHub Actions / Codemagic + SideStore / Sideloadly guide.

## Jira Cloud & Xray Traceability
- Test Plan: `AKS-TP-1`
- Test Execution: `AKS-TE-1`
- Traceability Matrix: [docs/xray/test-plan-traceability.md](docs/xray/test-plan-traceability.md)
