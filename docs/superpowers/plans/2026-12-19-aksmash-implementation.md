# AKSmash Implementation Plan

**Spec:** [2026-12-19-aksmash-design.md](../specs/2026-12-19-aksmash-design.md)  
**App Name:** AKSmash (`com.aksmash.tracker`)  
**Methodology:** Strict TDD (Vitest parallel threads), Wire All Functions to UI, Parallel Playwright E2E, Jira Cloud & Xray Traceability (`AKS-TP-1`, `AKS-TE-1`).

## Milestones
1. **Step 1 (10%)** — Git repo, `@AKSmash` logo download, design/plan docs, Vite/React/TS/Tailwind/Capacitor/Vitest/Playwright scaffold, opaque 1024×1024 & 192×192 PNG icons.
2. **Step 2 (20%)** — Core domain types & ITTF 3-point calibration engine (`src/core/types.ts`, `src/core/calibration.ts`) with TDD.
3. **Step 3 (35%)** — Ball speed, 3D hemisphere dot-tracking spin solver, power/energy physics (`src/core/ballPhysics.ts`) with TDD.
4. **Step 4 (50%)** — 20-byte Big-Endian CRC-8 BLE codec (`src/core/bleCodec.ts`), synthetic dotted-ball pixel simulator (`src/core/ballSimulator.ts`), RGBA pixel frame tracker (`src/core/frameTracker.ts`), session/drill/export store (`src/core/sessionStore.ts`) with TDD.
5. **Step 5 (60%)** — Unified Capacitor native bridge + real binary `BroadcastChannel` simulator (`src/native/aksmashBridge.ts`) with TDD.
6. **Step 6 (75%)** — Local Capacitor iOS plugin (`native-plugins/aksmash-native`) in Swift (`AKSmashBleCodec.swift`, `BallSpinEngine.swift`, `AKSmashCameraPlugin.swift`, `AKSmashBluetoothPlugin.swift`), `npx cap add ios`, `Info.plist`, AppIcon, `npx cap sync ios`.
7. **Step 7 (85%)** — Dark Arena Broadcast UI (`BrandHeader`, `SpinAxisDial`, `HomeView`, `DisplayView`, `CameraView`, `LabView`) wired to every backend function.
8. **Step 8 (92%)** — Cloud macOS CI (`.github/workflows/build-ios-ipa.yml`, `codemagic.yaml`), Windows sideload guide (`docs/INSTALL_IOS_WITHOUT_APP_STORE.md`), Jira/Xray traceability (`docs/xray/test-plan-traceability.md`, `tests/xray/xray-metadata.json`), `README.md`.
9. **Step 9 (97%)** — Parallel Playwright E2E suite covering core flows, 2-device live sync, Lab accuracy & BLE CRC corruption, responsive viewports, and zero console/page errors.
10. **Step 10 (100%)** — Fresh verification (`typecheck`, `test`, `build`, `cap sync ios`, `test:e2e`) and clean git commit.
