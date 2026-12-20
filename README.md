# AKSmash — Table Tennis Speed, Spin & Power Tracker

Offline-first Spinsight-style table tennis telemetry app built for a **local club setup**:
- **Device 1:** iPhone 15 or newer (**240 fps Camera Sensor** with manual fast shutter & 3D dotted-ball tracking)
- **Device 2:** iPad (**Live Club Meter** with giant Speed, Spin, and Power cards, Spin Axis Dial, drill streaks, voice callouts, and exports)
- **Link:** Direct **offline Bluetooth Low Energy (CoreBluetooth)** using a CRC-8-protected 20-byte Big-Endian packet (zero club Wi-Fi needed). iOS asks to pair the two devices on the first remote command.
- **Branding:** Official `@AKSmash` logo (`https://www.youtube.com/@AKSmash`)

## Architecture
- **Web UI + Capacitor 7 Shell** (`src/`): React 19, TypeScript, Tailwind CSS v4, Lucide icons.
- **Core Physics & Codec** (`src/core/`): ITTF 3-point calibration (`2.74 m`), 3D hemisphere dot-pattern spin solver, kinetic energy / power index, 20-byte BLE binary codec, synthetic dotted-ball pixel simulator & RGBA frame tracker.
- **Native iOS Plugin** (`native-plugins/aksmash-native/`): Swift `AVFoundation` 240 fps manual-shutter capture, `BallTracker.swift` (finds the ball and its dots; speed and spin are solved in `src/core/`), and dual-role `CoreBluetooth` (`CBPeripheralManager` + `CBCentralManager`).
- **Windows Dev & Verification:** Full `BroadcastChannel` binary BLE simulator allowing 2-tab live testing in Chromium.

## Getting Real Shots
1. Tap **Start Capture** on the iPhone, or **Remote Start** on the iPad. Preview alone does not track.
2. Each ball that passes shows **Ball tracked** and goes to the iPad by itself. **Send Made-Up Shot** only tests the link.
3. The picture shows the real frame rate and ISO. Aim for close to 240 fps; if it says **Too dark**, add light or use 1/1000 s.
4. Speed works from about 8 pixels of ball width. Spin needs the dots to be visible, so move the phone closer if it says **spin not readable**.

## Measurement Limits
Figures below come from synthetic frames at full-table 1080p framing. Nothing has been checked against a radar or a real Spinsight ball yet.
- **Topspin and backspin:** within 5% up to about 110 rps at 240 fps.
- **Faster than half a turn per frame** (120 rps at 240 fps, 60 rps at 120 fps): frames alone cannot tell a spin from a slower opposite one. The app decides by how the flight curves; when it cannot, the reading is marked *uncertain*.
- **Pure sidespin** above roughly 65 rps is often *uncertain*, because too few dots stay in view between frames.
- **Plain balls or 60 fps:** speed only; spin shows `--`.

## Local Commands (Windows)
```powershell
npm install
npm run typecheck      # TypeScript strict check
npm test               # Parallel Vitest unit tests
npm run emulate        # App as an emulated iPhone and iPad side by side; camera and Bluetooth are stand-ins
npm run test:swift     # Swift capture core, in Docker unless swiftc is installed; refreshes tests/fixtures/swift-strokes.json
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
