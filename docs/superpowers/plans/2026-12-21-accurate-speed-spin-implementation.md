# AKSmash Accurate Speed & Spin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close gaps G1–G8 in AKSmash by implementing pinhole/rolling-shutter geometry, a SpinDOE-style known-pattern solver for custom 6 mm jig balls (with Spinsight fallback), velocity-aligned sub-pixel edges + DoG dot detection, a 6-DOF 3D flight fitter with empirical Magnus lift and conditional >150 rps alias handling, backward-compatible BLE flags, full UI wiring, and Playwright E2E coverage.

**Architecture:** A physics-first classical CV pipeline split cleanly between real-time Swift detection (`BallTracker.swift`, `AKSmashCameraPlugin.swift`) and a single tested TypeScript geometry/solver core (`cameraGeometry.ts`, `ballPatterns.ts`, `knownPatternSolver.ts`, `flight3d.ts`, `ballPhysics.ts`, `strokeAnalyzer.ts`). A shared `hardware/ball-jig/patterns.json` powers both the 3D-printed STL jig generator/verifier and the TypeScript pose solver.

**Tech Stack:** TypeScript 5, React 19, Tailwind CSS v4, Capacitor 7, Swift 5 (AVFoundation / CoreMotion), Python 3.12 (`numpy`, `trimesh`, `manifold3d`, `scipy`), Vitest (parallel threads), Docker Swift (`npm run test:swift`), Playwright E2E (parallel).

**Spec:** [2026-12-21-accurate-speed-spin-design.md](../specs/2026-12-21-accurate-speed-spin-design.md)  
**Jira Cloud & Xray Traceability:** `AKS-TP-1` / `AKS-TE-1` (`AKS-13` through `AKS-19`)

## Progress Tracking

| Task | Weight | Cumulative | Xray Key | Deliverable |
|---|---:|---:|---|---|
| Task 1 | 15% | 15% | `AKS-13` | Pinhole & rolling-shutter camera geometry + simulator upgrade |
| Task 2 | 15% | 30% | `AKS-13` | Native iOS intrinsics, flicker detector & perspective-corrected agnostic solver |
| Task 3 | 18% | 48% | `AKS-14` | Shared `patterns.json`, `jig-v2-asym-16` STLs/checks & SpinDOE known-pattern solver |
| Task 4 | 16% | 64% | `AKS-15` | Sub-pixel velocity-aligned edges, DoG dot finder (Swift + Video Lab parity) |
| Task 5 | 16% | 80% | `AKS-16` | 3D pinhole flight fit, Sony AI $C_M(S)$, >150 rps alias + bounce check, `speedConfidence`, `powerKmh` |
| Task 6 | 12% | 92% | `AKS-17`, `AKS-18` | Backward-compatible BLE bit packing & full Camera/Display/Lab UI wiring |
| Task 7 | 8% | 100% | `AKS-19` | Parallel Playwright E2E suite, Xray traceability update & full verification |

## Global Constraints

- Offline 2-device club setup: iPhone 15+ camera sensor + iPad Live Club Meter over direct CoreBluetooth BLE (`version = 0x01`); zero Wi-Fi, cloud, or companion laptop.
- 240 fps frame budget: Swift per-frame vision processing in `BallTracker.swift` must remain `< 2.5 ms/frame` (hard deadline `4.17 ms`).
- BLE backward compatibility: keep `SHOT_PACKET_LENGTH = 20` and `STATUS_PACKET_LENGTH = 8`; use only spare upper flag bits in byte 1.
- Strict TDD for every task (write failing test → verify fail → implement → verify pass → commit).
- Wire all backend features and settings to the web UI with intuitive controls and complete user access.
- Parallel test execution (`Vitest` parallel threads, parallel Playwright workers).
- Zero CoreML training pipeline dependencies in this plan (`BallSample.dots` remains a clean swap seam).

## Review Focus

1. **Portrait / rotated video or missing `intrinsics` from legacy iOS build / Web Video Lab:** Must gracefully fall back to a default 68° horizontal FoV intrinsics object (`readoutMs = 0`) without throwing or emitting `NaN` — pinned by tests in Task 1 and Task 2.
2. **Commercial Spinsight ball used while UI is accidentally set to `jig-v2-asym`:** Must fail the known-pattern inlier gate (`inlierRatio < 0.60` or `< 3` matched frames) and fall back cleanly to `solverMode: 'agnostic-fallback'` rather than reporting a bogus high-confidence pose — pinned by test in Task 3.
3. **Ultra-short 4-frame Net Camera flight at 160+ rps where Magnus curvature is noisy:** Must keep spin `confidence <= 0.50` (*uncertain*) rather than flipping confidently backwards — pinned by test in Task 5.
4. **Ball grazing net tape or bright table line during sub-pixel radial edge fit:** Outlier-ray trimming must keep `minorRadiusPx` within 3% of true ball radius — pinned by tests in Task 4 (`main.swift` and `frameTracker.test.ts`).
5. **Older iPad running pre-upgrade `bleCodec.ts` receiving new shot/status packets:** Upper flag bits (`speedQuality`, `solverModeKnown`, `flickerDetected`, `patternCode`) must leave bits `0..4` (shot) and `0..1` (status) intact and pass CRC-8 — pinned by test in Task 6.

## File Structure Map

| File | Responsibility |
|---|---|
| `src/core/types.ts` (modify) | Add `CameraIntrinsics`, `SpeedQuality`, `SolverMode`, updated `BallMarkingsMode`, optional telemetry/status fields |
| `src/core/cameraGeometry.ts` (create) | Pinhole viewing-ray basis, dot back-projection, off-axis visibility, rolling-shutter dot timestamps, fallback intrinsics |
| `src/core/ballSimulator.ts` (modify) | Add pinhole perspective + rolling-shutter rendering options and pattern selection |
| `src/core/ballPhysics.ts` (modify) | Perspective-corrected agnostic solver, empirical Sony AI $C_M(S)$, conditional 150–190 rps alias check, `powerKmh`, dual-solver dispatch |
| `hardware/ball-jig/patterns.json` (create) | Single source of truth for `jig-v1-spiral-16` and `jig-v2-asym-16` 3D unit vectors (6.0 mm dots) |
| `hardware/ball-jig/make_jig.py` (modify) | Load `patterns.json`, generate deterministic `jig-v2-asym-16` via seeded SA, export `ball-jig-v2-half-{A,B}.stl` |
| `hardware/ball-jig/check_jig.py` (modify) | Verify hemisphere uniqueness (>12° across 5,000 orientations), min separation (≥34°), min visible dots (≥5), and v2 STL geometry |
| `src/core/ballPatterns.ts` (create) | Load/export `patterns.json` into typed `BallPattern` registry |
| `src/core/knownPatternSolver.ts` (create) | Geometric hash table, Kabsch 3D SVD pose, 6-DOF $SO(3)$ Gauss-Newton regression with rolling-shutter $t_{f,i}$, fallback gate |
| `native-plugins/aksmash-native/ios/Sources/AksmashNativePlugin/AKSmashCameraPlugin.swift` (modify) | Enable `isCameraIntrinsicMatrixDeliveryEnabled`, FoV fallback, 50/60 Hz flicker detector, attach `intrinsics` |
| `native-plugins/aksmash-native/ios/Sources/AksmashNativePlugin/BallTracker.swift` (modify) | Velocity-aligned sub-pixel radial edge fit (16 rays, Kåsa/Taubin + trimming), `blurLengthPx`, two-scale integral-image DoG dot finder (`r >= 10`) |
| `native-plugins/aksmash-native/core-tests/main.swift` (modify) | True pinhole + rolling-shutter `netFrame`, diagonal blur & net-tape grazing tests, `<2.5 ms/frame` check |
| `src/core/frameTracker.ts` (modify) | Port sub-pixel edge fit & velocity-aligned integral-image DoG dot finder for Video Lab parity |
| `src/core/videoAnalyzer.ts` (modify) | Pass ball pattern mode and inferred intrinsics through Video Lab analysis |
| `src/core/flight3d.ts` (create) | 6-DOF LM 3D pinhole flight fit (RK2 gravity + $C_D=0.47$ + Sony AI $C_M(S)$), `speedConfidence`, `speedQuality`, bounce-impulse check |
| `src/core/strokeAnalyzer.ts` (modify) | Invoke 3D flight fit, bounce-impulse post-bounce helper, pass intrinsics & pattern mode to `analyzeTrajectory` |
| `src/core/bleCodec.ts` (modify) | Pack `speedQuality`, `solverModeKnown`, `flickerDetected`, `patternCode` into spare upper flag bits |
| `src/core/cameraConfig.ts` (modify) | Default Net Camera shutter to `1/4000 s`, store `intrinsics`, support 4-value `BallMarkingsMode` |
| `src/core/sessionStore.ts` (modify) | Export `speedQuality`, `solverMode`, `powerKmh` in CSV/JSON |
| `src/App.tsx` (modify) | Plumb `flickerDetected`, `ballMarkingsMode`, `intrinsics`, and power display mode |
| `src/components/CameraView.tsx` (modify) | 4-mode ball selector, intrinsics source badge, flicker warning banner, solver/speed-quality live pill |
| `src/components/DisplayView.tsx` (modify) | `"Speed at net"` label, Speed Quality pill, Power Index ↔ km/h toggle, flicker badge, new log columns |
| `src/components/LabView.tsx` (modify) | Pinhole Net / Whole Table / Orthographic selector, Ball Pattern, Cross-Court Angle, Depth Offset, Rolling Shutter controls, expanded accuracy table |
| `tests/emulator/ios-plugins.js` (modify) | Emit simulated `intrinsics` and `flickerDetected` fields |
| `tests/unit/perspectiveSpin.test.ts` (create) | Unit tests for `cameraGeometry` & pinhole/rolling-shutter spin |
| `tests/unit/knownPatternSolver.test.ts` (create) | Unit tests for `jig-v1`/`jig-v2` SpinDOE solver & Spinsight fallback |
| `tests/unit/flight3d.test.ts` (create) | Unit tests for 3D depth/cross-court fit, >150 rps aliasing, bounce impulse, `speedConfidence`, `powerKmh` |
| `tests/e2e/aksmash-accuracy-and-patterns.spec.ts` (create) | Parallel Playwright E2E tests for all new Camera/Display/Lab controls & BLE flicker propagation |
| `docs/xray/test-plan-traceability.md`, `tests/xray/xray-metadata.json` (modify) | Add `AKS-13`–`AKS-19` traceability rows and BDD scenarios |

---

### Task 1: Pinhole & Rolling-Shutter Camera Geometry + Simulator Upgrade (15% — `AKS-13`)

**Files:**
- Modify: `src/core/types.ts`
- Create: `src/core/cameraGeometry.ts`
- Modify: `src/core/ballSimulator.ts`
- Test: `tests/unit/perspectiveSpin.test.ts`

**Interfaces:**
- Produces in `src/core/types.ts`:
  - `CameraIntrinsics = { fx: number; fy: number; cx: number; cy: number; readoutMs?: number }`
  - `SpeedQuality = 'high' | 'medium' | 'low'`
  - `SolverMode = 'known-pattern' | 'agnostic' | 'agnostic-fallback'`
  - `BallMarkingsMode = 'jig-v2-asym' | 'jig-v1-spiral' | 'spinsight-dotted' | 'standard-plain'`
  - Optional `blurLengthPx?: number` on `BallFrameSample`, `intrinsics?: CameraIntrinsics` on `NativeStroke` and `CalibrationProfile`, `speedConfidence?: number`, `speedQuality?: SpeedQuality`, `solverMode?: SolverMode`, `powerKmh?: number` on `ShotTelemetry`, `flickerDetected?: boolean` on `SensorStatus`.
- Produces in `src/core/cameraGeometry.ts`:
  - `defaultIntrinsics(width: number, height: number, horizontalFovDeg?: number): CameraIntrinsics`
  - `viewingBasis(ballCenter: Point2D, intrinsics: CameraIntrinsics): { ex: Vec3; ey: Vec3; ez: Vec3 }`
  - `projectDotToWorldSphere(dot: Point2D, ballCenter: Point2D, radiusPx: number, intrinsics: CameraIntrinsics): Vec3 | null`
  - `dotTimestampMs(sample: BallFrameSample, dotY: number, frameHeight: number, readoutMs: number): number`
- Produces in `src/core/ballSimulator.ts`:
  - Extend `SyntheticSequenceParams` with optional `intrinsics?: CameraIntrinsics`, `depthOffsetM?: number`, `crossCourtDeg?: number`, `readoutMs?: number`, `patternDots?: Vec3[]`, and export `renderPinholeBallSamples(...)` for fast geometry tests.

- [ ] **Step 1: Write failing tests in `tests/unit/perspectiveSpin.test.ts`**

  Assert:
  1. `defaultIntrinsics(1920, 1080)` returns finite `fx === fy`, `cx === 960`, `cy === 540`, `readoutMs === 0` (Review Focus #1: portrait `1080×1920` also returns finite values without NaN).
  2. `viewingBasis` at frame center `(960, 540)` returns `ez ≈ [0, 0, 1]`, `ex ≈ [1, 0, 0]`, `ey ≈ [0, 1, 0]`, and at right edge `(1920, 540)` tilts `ez[0] < -0.45` with orthonormal unit vectors.
  3. `dotTimestampMs` shifts top/bottom dots on a 72 px ball at `readoutMs = 3.5`, `frameHeight = 1080` by `≈ ±0.117 ms`.
  4. `projectDotToWorldSphere` maps a centered dot on a ball at the edge onto `viewingBasis(...).ez` (within `1e-3`).
  5. `renderPinholeBallSamples` with `fx = fy = 1400`, distance `0.75 m`, `14 m/s`, `60 rps` topspin shifts apparent viewing angle by `> 45°` across the frame.

- [ ] **Step 2: Run test to verify it fails**

  Run: `npx vitest run tests/unit/perspectiveSpin.test.ts`
  Expected: FAIL (cannot resolve `src/core/cameraGeometry.ts`).

- [ ] **Step 3: Implement type additions in `src/core/types.ts`, geometry helpers in `src/core/cameraGeometry.ts`, and pinhole/rolling-shutter options in `src/core/ballSimulator.ts`**

  Use exact basis formulas from Spec Section 5.4:
  `ez = normalize(-(xc - cx)/fx, +(yc - cy)/fy, 1)`, `ex = normalize((0,1,0) × ez)`, `ey = ez × ex`.
  Keep existing `ballSimulator.ts` defaults backward-compatible so existing unit tests stay green.

- [ ] **Step 4: Run tests to verify they pass**

  Run: `npx vitest run tests/unit/perspectiveSpin.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**

  ```powershell
  git add src/core/types.ts src/core/cameraGeometry.ts src/core/ballSimulator.ts tests/unit/perspectiveSpin.test.ts
  git commit -m "feat: add pinhole viewing-ray geometry, rolling-shutter timestamps, and pinhole simulator"
  ```

---

### Task 2: Native iOS Intrinsics, Flicker Detector & Perspective-Corrected Agnostic Solver (30% — `AKS-13`)

**Files:**
- Modify: `native-plugins/aksmash-native/ios/Sources/AksmashNativePlugin/AKSmashCameraPlugin.swift`
- Modify: `native-plugins/aksmash-native/core-tests/main.swift`
- Modify: `src/core/ballPhysics.ts`
- Modify: `tests/unit/perspectiveSpin.test.ts`

**Interfaces:**
- Consumes: `CameraIntrinsics`, `viewingBasis`, `projectDotToWorldSphere`, `dotTimestampMs`, `defaultIntrinsics` from Task 1.
- Produces:
  - `AKSmashCameraPlugin.swift`: emits `intrinsics: { fx, fy, cx, cy, readoutMs }` in `setUpWithBall` and `strokeDetected`, and `flickerDetected: Bool` in `captureStats`.
  - `estimateSpinFromSamples(samples, fps, cal)` in `src/core/ballPhysics.ts` uses camera-world vectors, per-frame `ez` visibility check (`dot(p, ez) >= 0.35`), and per-dot rolling-shutter `dt`.

- [ ] **Step 1: Write failing perspective & rolling-shutter solver tests in `tests/unit/perspectiveSpin.test.ts`**

  Test 40 randomized seeds across each regime (`0.75 m` Net Camera, `fx = fy = 1400`, `1920×1080`):
  - `8 m/s, 40 rps`, `14 m/s, 60 rps`, `14 m/s, 90 rps`, `17 m/s, 100 rps` topspin: expect `40/40` (or `>= 38/40`) within `5%` spin and `10°` axis.
  - `14 m/s, 100 rps` topspin with `readoutMs = 3.5` rolling shutter: expect spin error `< 5%` and axis error `< 10°`.
  - Missing `cal.intrinsics` fallback: returns finite spin without throwing or NaN.

- [ ] **Step 2: Run test to verify it fails**

  Run: `npx vitest run tests/unit/perspectiveSpin.test.ts`
  Expected: FAIL on Net Camera perspective shots (matching documented G1 failure: 0/40–6/40 passing).

- [ ] **Step 3: Implement viewing-ray rotation & rolling-shutter `dt` in `src/core/ballPhysics.ts`**

  Update `estimateSpinFromSamples`, `matchDots`, `scoreRotation`, and `solveRotationVector` so each dot uses its frame's `ez` for visibility and its row-shifted `dotTimestampMs` for lag calculation. Leave existing orthographic callers working via `defaultIntrinsics`.

- [ ] **Step 4: Implement `isCameraIntrinsicMatrixDeliveryEnabled` (with FoV fallback) and 50/60 Hz flicker detector in `AKSmashCameraPlugin.swift`, plus pinhole `netFrame` in `core-tests/main.swift`**

  In `configureSession`, enable `isCameraIntrinsicMatrixDeliveryEnabled` before `startRunning()` when supported. Read `kCMSampleBufferAttachmentKey_CameraIntrinsicMatrix` per frame; fall back to `geometricDistortionCorrectedVideoFieldOfView` / `videoFieldOfView`. In `reportStats`, sample 16 horizontal bands across 24 frames; set `flickerDetected = true` if normalized temporal modulation `> 0.12`. Update `netFrame` in `main.swift` to render with pinhole perspective (`fx = fy = 1400`) and optional rolling shutter.

- [ ] **Step 5: Run Vitest + Swift core tests**

  Run: `npx vitest run tests/unit/perspectiveSpin.test.ts tests/unit/ballPhysics.test.ts; npm run test:swift`
  Expected: PASS across perspective and existing suites.

- [ ] **Step 6: Commit**

  ```powershell
  git add src/core/ballPhysics.ts native-plugins/aksmash-native/ios/Sources/AksmashNativePlugin/AKSmashCameraPlugin.swift native-plugins/aksmash-native/core-tests/main.swift tests/unit/perspectiveSpin.test.ts
  git commit -m "fix: add pinhole viewing-ray and rolling-shutter spin correction with iOS intrinsics and flicker guard"
  ```

---

### Task 3: Shared Pattern Registry, Asymmetric 6 mm Jig & SpinDOE Known-Pattern Solver (48% — `AKS-14`)

**Files:**
- Create: `hardware/ball-jig/patterns.json`
- Modify: `hardware/ball-jig/make_jig.py`
- Modify: `hardware/ball-jig/check_jig.py`
- Create: `src/core/ballPatterns.ts`
- Create: `src/core/knownPatternSolver.ts`
- Modify: `src/core/ballPhysics.ts`
- Test: `tests/unit/knownPatternSolver.test.ts`

**Interfaces:**
- Consumes: `BallMarkingsMode`, `SolverMode`, `CameraIntrinsics`, `viewingBasis`, `projectDotToWorldSphere`, `dotTimestampMs`.
- Produces:
  - `hardware/ball-jig/patterns.json` containing `jig-v1-spiral-16` and `jig-v2-asym-16` (`dotDiameterMm: 6.0`, 16 unit vectors each).
  - `src/core/ballPatterns.ts`: `getBallPattern(mode: BallMarkingsMode): BallPattern | null`.
  - `src/core/knownPatternSolver.ts`: `solveKnownPatternSpin(samples: BallFrameSample[], pattern: BallPattern, fps: number, cal?: CalibrationProfile): KnownPatternResult | null` where `KnownPatternResult` returns `{ spinRps, spinAxisDeg, spinType, confidence, axisVector, inlierRatio, matchedFrames, meanOrientationErrDeg }`.
  - `estimateSpinFromSamples` accepts optional `mode?: BallMarkingsMode` and returns `solverMode: SolverMode`.

- [ ] **Step 1: Generate `hardware/ball-jig/patterns.json` and update `make_jig.py` + `check_jig.py`**

  Keep existing `ball-jig-half-A.stl` / `ball-jig-half-B.stl` intact as `v1`. Add seeded simulated annealing in `make_jig.py` to generate `jig-v2-asym-16` (16 dots, `DOT_R = 3.0 mm`, min pairwise separation `>= 34°`, `>= 5` visible dots per hemisphere at `z_view > 0.30`). Export `ball-jig-v2-half-A.stl` and `ball-jig-v2-half-B.stl`. Extend `check_jig.py` with automated hemisphere-uniqueness verification across `5,000` uniformly sampled `SO(3)` orientations (false alignment must differ by `> 12°` or fail `0.10 rad` angular tolerance / missing-dot check).

- [ ] **Step 2: Run jig generator & verifier**

  Run: `uv run --python 3.12 --with numpy --with trimesh --with manifold3d --with scipy --with rtree --with matplotlib hardware/ball-jig/make_jig.py; uv run --python 3.12 --with numpy --with trimesh --with manifold3d --with scipy --with rtree --with matplotlib hardware/ball-jig/check_jig.py`
  Expected: `watertight True`, `16/16` bores open at `5.8 mm`, rim present at `6.2 mm`, min separation `>= 34°`, min visible dots `>= 5`, `100%` hemisphere uniqueness across 5,000 orientations.

- [ ] **Step 3: Write failing tests in `tests/unit/knownPatternSolver.test.ts`**

  Assert:
  1. `getBallPattern('jig-v2-asym')` and `getBallPattern('jig-v1-spiral')` load 16 unit vectors with `dotDiameterMm === 6.0`; `getBallPattern('spinsight-dotted')` returns `null`.
  2. Pure sidespin `90°` at `80, 100, 120 rps` on `jig-v2-asym`: spin error `< 5%`, axis error `< 10°`, `solverMode === 'known-pattern'`.
  3. Short 4-frame Net Camera flight (`0.75 m`, `60 rps` topspin/backspin/sidespin): spin error `< 5%`, axis error `< 10°`.
  4. `15%` missing dots + 1 false outlier dot per frame: still recovers spin within `5%` and orientation `< 3°`.
  5. **Review Focus #2:** Feed a synthetic Spinsight-like (non-matching) dot constellation while `mode = 'jig-v2-asym'`: falls back cleanly with `solverMode === 'agnostic-fallback'` and never returns a false high-confidence `known-pattern` reading.

- [ ] **Step 4: Run test to verify it fails**

  Run: `npx vitest run tests/unit/knownPatternSolver.test.ts`
  Expected: FAIL (modules missing).

- [ ] **Step 5: Implement `src/core/ballPatterns.ts`, `src/core/knownPatternSolver.ts`, and dispatch hook in `src/core/ballPhysics.ts`**

  Implement geometric hash table over co-visible triples (chord `< 1.65`, quantized sorted side lengths + chirality sign), closed-form 3×3 Kabsch SVD pose (`K = 3` hypotheses/frame, triple match `0.12 rad`, inlier gate `0.14 rad`, missed-dot penalty for `dot(R*m, ez) > 0.50`), and 6-DOF Gauss-Newton over `(R0, omega)` with per-dot rolling-shutter timestamps. Fall back to perspective-corrected agnostic solver whenever `inlierRatio < 0.60` or `matchedFrames < 3`.

- [ ] **Step 6: Run Vitest**

  Run: `npx vitest run tests/unit/knownPatternSolver.test.ts tests/unit/perspectiveSpin.test.ts tests/unit/ballPhysics.test.ts`
  Expected: PASS.

- [ ] **Step 7: Commit**

  ```powershell
  git add hardware/ball-jig/patterns.json hardware/ball-jig/make_jig.py hardware/ball-jig/check_jig.py hardware/ball-jig/ball-jig-v2-half-A.stl hardware/ball-jig/ball-jig-v2-half-B.stl src/core/ballPatterns.ts src/core/knownPatternSolver.ts src/core/ballPhysics.ts tests/unit/knownPatternSolver.test.ts
  git commit -m "feat: add asymmetric 6mm jig v2 and SpinDOE known-pattern spin solver with fallback"
  ```

---

### Task 4: Velocity-Aligned Sub-Pixel Edge Fit & DoG Dot Finder (Swift + Video Lab Parity) (64% — `AKS-15`)

**Files:**
- Modify: `native-plugins/aksmash-native/ios/Sources/AksmashNativePlugin/BallTracker.swift`
- Modify: `native-plugins/aksmash-native/core-tests/main.swift`
- Modify: `src/core/frameTracker.ts`
- Modify: `src/core/videoAnalyzer.ts`
- Modify: `tests/unit/frameTracker.test.ts`

**Interfaces:**
- Produces:
  - `BallSample.blurLengthPx` (optional `Double` in Swift, `number` in TS).
  - `BallTracker.swift`: `refineSubPixel` (16 radial rays, ±35° of ±$\hat{n}$, Kåsa/Taubin circle fit with median residual trimming) and velocity-aligned integral-image two-scale DoG `findDotsCloseUp` (`minorRadiusPx >= 10.0`, `r_in = max(1, 0.08*R)`, `r_out = max(3, 0.35*R)`, contrast ratio `>= 0.16`).
  - `src/core/frameTracker.ts`: identical algorithm ported to TypeScript so Video Lab matches Swift detection.

- [ ] **Step 1: Add failing tests in `tests/unit/frameTracker.test.ts` and `native-plugins/aksmash-native/core-tests/main.swift`**

  Assert:
  1. Diagonal (`45°`) motion-blurred ball (`1/2000 s` smear): `minorRadiusPx` error `< 1.5%` and dots recovered along the perpendicular hemisphere.
  2. Small-radius shaded ball (`minorRadiusPx = 11..14 px`): DoG dot finder recovers `>= 3` dots per frame.
  3. **Review Focus #4:** Ball grazing bright net tape / white table line: outlier-ray trimming keeps `minorRadiusPx` within `3%` of true radius.
  4. Swift performance benchmark stays `< 2.5 ms/frame` (budget `4.17 ms`).

- [ ] **Step 2: Run tests to verify they fail**

  Run: `npx vitest run tests/unit/frameTracker.test.ts; npm run test:swift`
  Expected: FAIL on diagonal blur / grazing / sub-pixel radius assertions.

- [ ] **Step 3: Implement `refineSubPixel` and velocity-aligned DoG `findDotsCloseUp` in `BallTracker.swift` and `src/core/frameTracker.ts`; pass pattern mode + inferred intrinsics in `src/core/videoAnalyzer.ts`**

- [ ] **Step 4: Run tests to verify they pass**

  Run: `npx vitest run tests/unit/frameTracker.test.ts; npm run test:swift`
  Expected: PASS with `< 2.5 ms/frame` reported by Swift benchmark.

- [ ] **Step 5: Commit**

  ```powershell
  git add native-plugins/aksmash-native/ios/Sources/AksmashNativePlugin/BallTracker.swift native-plugins/aksmash-native/core-tests/main.swift src/core/frameTracker.ts src/core/videoAnalyzer.ts tests/unit/frameTracker.test.ts
  git commit -m "feat: add velocity-aligned sub-pixel edge fitting and DoG dot finder across Swift and Video Lab"
  ```

---

### Task 5: 3D Pinhole Flight Fit, Empirical Magnus $C_M(S)$, >150 rps Aliasing & `powerKmh` (80% — `AKS-16`)

**Files:**
- Create: `src/core/flight3d.ts`
- Modify: `src/core/ballPhysics.ts`
- Modify: `src/core/strokeAnalyzer.ts`
- Create: `tests/unit/flight3d.test.ts`

**Interfaces:**
- Consumes: `CameraIntrinsics`, `BallFrameSample`, `CalibrationProfile`, `SpeedQuality`.
- Produces in `src/core/flight3d.ts`:
  - `empiricalMagnusCoeff(spinRatio: number): number`
  - `fitFlight3D(samples: BallFrameSample[], cal: CalibrationProfile, spinOmega?: Vec3): Flight3DResult | null` returning `{ speedAtNetMs, speedAtMidMs, launchAngleDeg, netClearanceCm, verticalAccelMs2, rmsPx, radiusCv, speedConfidence, speedQuality, vxAtNet, vyAtNet, vzAtNet, xAtNetM, yAtNetM, zAtNetM }`.
  - `checkBounceImpulse(preBounce: BallFrameSample[], postBounce: BallFrameSample[], cal: CalibrationProfile): 'topspin' | 'backspin' | 'inconclusive'`.
- Produces in `src/core/ballPhysics.ts`:
  - `computePowerMetrics(speedMs, spinRps)` also returns `powerKmh: number` (`3.6 * (v + 2*pi*rps*R)`).
  - Conditional `150–190 rps` alias check gated by speed `>= 10 m/s` + Magnus separation (`|Δay| > 10 m/s²`, error ratio `> 2.5×`) OR `checkBounceImpulse`.

- [ ] **Step 1: Write failing tests in `tests/unit/flight3d.test.ts`**

  Assert:
  1. Whole Table depth sweep (`−0.60 m` to `+0.76 m` relative to markers at `2.4 m`): speed error `< 2%`.
  2. Cross-court angle sweep (`0°`, `15°`, `25°`, `30°`): speed error `< 1%`.
  3. High-spin topspin at `150, 160, 170, 180 rps` (`15 m/s`): `0` confident backwards readings.
  4. Slow shots (`5–7 m/s`, `50–90 rps`): uncertain rate does not jump to `> 50%`.
  5. **Review Focus #3:** Ultra-short 4-frame Net Camera flight at `165 rps`: stays `confidence <= 0.50` (*uncertain*).
  6. `checkBounceImpulse` distinguishes heavy topspin from heavy backspin on simulated bounces.
  7. `speedQuality` rates a clean 12-frame flight `'high'` and a noisy 4-frame flight `'low'` or `'medium'`.
  8. `powerKmh` for `14 m/s, 60 rps` equals `≈ 77.5 km/h`; with `spinRps = null`, equals `50.4 km/h`.

- [ ] **Step 2: Run test to verify it fails**

  Run: `npx vitest run tests/unit/flight3d.test.ts`
  Expected: FAIL (`src/core/flight3d.ts` missing).

- [ ] **Step 3: Implement `src/core/flight3d.ts`, update `src/core/ballPhysics.ts` and `src/core/strokeAnalyzer.ts`**

  Use RK2 ODE integration (`C_D = 0.47`, `rho = 1.2`, `m = 0.0027`, `R = 0.020`) and 6-DOF Levenberg-Marquardt minimizing pixel reprojection `(u, v)` + soft radius residual `r_i ≈ f * R / Z_i`. Degrade cleanly to 2D ball-size speed when `< 4` samples or intrinsics missing.

- [ ] **Step 4: Run Vitest**

  Run: `npx vitest run tests/unit/flight3d.test.ts tests/unit/ballPhysics.test.ts tests/unit/shotFlow.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**

  ```powershell
  git add src/core/flight3d.ts src/core/ballPhysics.ts src/core/strokeAnalyzer.ts tests/unit/flight3d.test.ts
  git commit -m "feat: add 3D pinhole flight fit, empirical Magnus lift, 150-190 rps alias check, and speed confidence"
  ```

---

### Task 6: Backward-Compatible BLE Bit Packing & Full UI Wiring (92% — `AKS-17`, `AKS-18`)

**Files:**
- Modify: `src/core/bleCodec.ts`
- Modify: `src/core/cameraConfig.ts`
- Modify: `src/core/sessionStore.ts`
- Modify: `src/App.tsx`
- Modify: `src/components/CameraView.tsx`
- Modify: `src/components/DisplayView.tsx`
- Modify: `src/components/LabView.tsx`
- Modify: `tests/emulator/ios-plugins.js`
- Modify: `tests/unit/bleCodec.test.ts`
- Modify: `tests/unit/app.test.tsx`

**Interfaces:**
- BLE Shot Packet (`byte 1` flags): bits `0..2` `spinType`, bits `3..4` `shotKind`, bits `5..6` `speedQuality` (`0..3`), bit `7` `solverModeKnown`.
- BLE Status Packet (`byte 1` flags): bit `0` `capturing`, bit `1` `standard-plain`, bit `2` `flickerDetected`, bits `3..4` `patternCode` (`0..3`).

- [ ] **Step 1: Write failing unit tests in `tests/unit/bleCodec.test.ts` and `tests/unit/app.test.tsx`**

  Assert:
  1. Round-trip of `speedQuality`, `solverMode`, `flickerDetected`, and all 4 `BallMarkingsMode` values stays exactly `20` bytes (shot) and `8` bytes (status) with valid CRC-8.
  2. **Review Focus #5:** Masking off bits `5..7` of shot byte 1 and bits `2..4` of status byte 1 still yields valid `spinType`, `shotKind`, `capturing`, and `standard-plain` values matching pre-upgrade format.
  3. `CameraView` defaults Net Camera shutter to `1/4000 s`, exposes all 4 ball modes, displays flicker warning banner when `captureStats.flickerDetected` is true, and displays solver/intrinsics source badges.
  4. `DisplayView` displays `"Speed at net"`, Speed Quality pill, toggles Power between Index and `km/h`, and shows BLE flicker status.
  5. `LabView` exposes Pinhole Net / Pinhole Whole Table / Orthographic, Ball Pattern, Cross-Court Angle, Depth Offset, and Rolling Shutter controls.
  6. CSV/JSON export includes `speedQuality`, `solverMode`, and `powerKmh`.

- [ ] **Step 2: Run tests to verify they fail**

  Run: `npx vitest run tests/unit/bleCodec.test.ts tests/unit/app.test.tsx tests/unit/sessionStore.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement BLE codec updates, `cameraConfig.ts`, `sessionStore.ts`, `App.tsx`, `CameraView.tsx`, `DisplayView.tsx`, `LabView.tsx`, and `tests/emulator/ios-plugins.js`**

- [ ] **Step 4: Run Vitest**

  Run: `npx vitest run`
  Expected: PASS (all unit tests green in parallel).

- [ ] **Step 5: Commit**

  ```powershell
  git add src/core/bleCodec.ts src/core/cameraConfig.ts src/core/sessionStore.ts src/App.tsx src/components/CameraView.tsx src/components/DisplayView.tsx src/components/LabView.tsx tests/emulator/ios-plugins.js tests/unit/bleCodec.test.ts tests/unit/app.test.tsx
  git commit -m "feat: wire BLE quality/flicker flags, 4-mode ball selector, and pinhole Lab controls to UI"
  ```

---

### Task 7: Parallel Playwright E2E Suite, Xray Traceability & Full Verification (100% — `AKS-19`)

**Files:**
- Create: `tests/e2e/aksmash-accuracy-and-patterns.spec.ts`
- Modify: `docs/xray/test-plan-traceability.md`
- Modify: `tests/xray/xray-metadata.json`

- [ ] **Step 1: Write Playwright E2E tests in `tests/e2e/aksmash-accuracy-and-patterns.spec.ts`**

  Cover:
  1. Selecting `Jig v2 Asymmetric` on CameraView switches Net Camera shutter to `1/4000 s` and preserves mode across reload.
  2. Emulated iPhone flicker warning renders on CameraView and propagates over simulated BLE to DisplayView.
  3. DisplayView shows `"Speed at net"`, Speed Quality pill, and toggles Power between Index and Spinsight `km/h`.
  4. LabView runs `Pinhole Net 0.75 m` + `Jig v2` + `3.5 ms` rolling shutter and displays Speed Error %, Spin Error %, Axis Error °, and Solver Mode `< 5% / < 10°`.
  5. LabView runs `Pinhole Whole Table 2.4 m` with `30°` cross-court and `0.5 m` depth offset and verifies `< 5%` speed error.
  6. Zero console/page errors across all flows.

- [ ] **Step 2: Update Jira Cloud / Xray traceability (`docs/xray/test-plan-traceability.md` and `tests/xray/xray-metadata.json`) with `AKS-13` through `AKS-19`**

- [ ] **Step 3: Run full verification suite**

  Run:
  ```powershell
  npm run typecheck; npm test; npm run test:swift; npm run build; npm run test:e2e
  ```
  Expected: All checks PASS with zero errors.

- [ ] **Step 4: Commit**

  ```powershell
  git add tests/e2e/aksmash-accuracy-and-patterns.spec.ts docs/xray/test-plan-traceability.md tests/xray/xray-metadata.json
  git commit -m "test: add Playwright E2E tests and Xray traceability for accurate speed and spin upgrade"
  ```
