# AKSmash Accurate Speed & Spin Design Specification

**Date:** 2026-12-21  
**Base Commit:** `7b40f5c`  
**App Name:** AKSmash (`com.aksmash.tracker`)  
**Selected Approach:** Approach 1 — Physics-First Classical CV + Dual Solver  
**Xray Test Plan:** `AKS-TP-1` (`AKS-13` through `AKS-19`)

---

## 1. Intent & Why

Upgrade AKSmash to achieve verified club-grade accuracy (**±5% speed, ±5% spin, ±10° spin axis** on confident readings) across **both** camera placements:

- **Net Camera (~0.5–1.0 m from the ball, near the net):** primary spin & close-up speed mode.
- **Whole Table (~1.5–2.5 m back, both table ends visible):** full-table speed, bounce detection, serve/rally classification, and readable-range spin.

Support **both** dotted ball types seamlessly without breaking club play:

- **Custom 3D-printed jig balls** (`hardware/ball-jig/`, 6.0 mm dots): known-pattern SpinDOE-style 3D pose tracking (`jig-v2-asym-16` recommended + backward support for existing `jig-v1-spiral-16`).
- **Commercial Spinsight balls** (and any unmarked dotted ball): perspective-corrected pattern-agnostic tracking with automatic fallback if a known-pattern match fails.

Everything preserves the 100% offline 2-device club architecture (iPhone 15+ camera sensor + iPad Live Club Meter over direct CoreBluetooth BLE, zero club Wi-Fi or cloud backend).

---

## 2. Current State (`7b40f5c`) & Before-vs-After Gap Matrix

### Already Solved in `dc94152` and `7b40f5c`

- Full-flight tracking up to 480 samples with 10-frame occlusion bridging in `BallTracker.swift`, plus rolling-ball cutoff (`restStart`) and ordered piece delivery.
- Cross-piece joining (`StrokeJoiner`), bounce splitting (`findBounces`, `measuredSegment`), and `serve` vs. `rally` classification in `src/core/strokeAnalyzer.ts`.
- Confidence gating via `spinIsReadable` (`confidence > 0.5`): unreadable spin noise is hidden from UI, excluded from averages and spin drill checks, and excluded from power score.
- Resting-ball focus lock and distance / dot-range warning (`setUpWithBall` in `AKSmashCameraPlugin.swift`).

### Remaining Gaps & Expected Improvements

| # | Gap & Current Code (`7b40f5c`) | Improved System (Approach 1) | Measured / Expected Impact |
|---|---|---|---|
| **G1** | **Net Camera spin ignores perspective.** `projectDotToHemisphere` and `matchDots` in `src/core/ballPhysics.ts` assume orthographic straight-on viewing; `focalLengthPx` computed in `setUpWithBall` is discarded; `isCameraIntrinsicMatrixDeliveryEnabled` is not enabled in `AKSmashCameraPlugin.swift`. | Enable `AVFoundation` per-frame camera intrinsics `(fx, fy, cx, cy)` with FoV fallback; rotate projected dots by each frame's viewing ray and test visibility along that ray. | Net Camera simulated pass rate (within 5% spin / 15° axis at 0.75 m) improves from **0–15% (0/40–6/40) → 98–100% (40/40)**. |
| **G2** | **CI test renderers are orthographic.** `src/core/ballSimulator.ts` and `netFrame` in `native-plugins/aksmash-native/core-tests/main.swift` do not model perspective rays or rolling shutter, hiding G1/G3/G5 from tests. | Upgrade both TS and Swift simulators to true **pinhole + rolling-shutter** rendering (configurable intrinsics, depth, cross-court angle, readout time). | Perspective, depth, cross-court, and rolling-shutter regressions fail CI immediately. |
| **G3** | **Whole Table 2D plane-scale depth error & missing Z-velocity.** `scaleToBall` (`src/core/strokeAnalyzer.ts`) skips ball-size scaling inside `0.75×–1.35×` of table scale; `computeSpeedMetrics` ignores Whole Table pitch and line-of-sight velocity $v_z$. | **6-DOF 3D pinhole trajectory fit** (`src/core/flight3d.ts`) using Levenberg-Marquardt with gravity, drag ($C_D = 0.47$), and empirical Magnus lift, anchored by blur-free ball radius depth cue. | Near/far depth speed error drops from **−24% / +33% → <1–2%**; 30° cross-court error drops from **−13% → <1%**. |
| **G4** | **Integer-pixel ball radius & horizontal-only blur rim trimming.** `BallTracker.swift` `refine` uses `min(width, height)/2` from an integer bounding box; `findDotsCloseUp` trims horizontally (`rimX` vs `rimY`) regardless of flight angle and uses single-scale thresholding. | **Velocity-aligned sub-pixel radial edge fitting** (16 rays, ±35° of ±$\hat{n}$, Kåsa/Taubin fit with outlier trimming) + **velocity-aligned two-scale integral-image DoG dot finder** (`minorRadiusPx >= 10.0`). | Cuts radius quantization error from **5–8% → <1%**; improves dot recall on diagonal serves, steep lobs, bounces, and Whole Table shots. |
| **G5** | **Zero rolling-shutter compensation.** Every dot in a frame shares one `timestampMs` despite ~3.5 ms CMOS row readout at 240 fps (~0.25 ms across a 72 px ball = 9–12° intra-frame twist at 120 rps). | Per-dot row timestamp offset $t_{f,i} = t_f + \frac{y_{f,i} - y_{c,f}}{H} T_{\text{readout}}$ applied in both spin solvers' rotation residuals. | Removes systematic rolling-shutter spin-axis tilt and fake topspin/backspin bias on fast close-ups. |
| **G6** | **Pattern-agnostic solver ignores known jig geometry.** `hardware/ball-jig/make_jig.py` uses a 16-dot golden spiral, yet the solver never uses its 3D coordinates. Pure sidespin >65 rps and short 4–6 frame close-ups frequently report *uncertain*. | **Dual Solver:** SpinDOE-style geometric hashing + Kabsch SVD 3D pose + 6-DOF $SO(3)$ spin regression for `jig-v2-asym-16` and `jig-v1-spiral-16` (6.0 mm dots), with automatic fallback to perspective-corrected pattern-agnostic solver for Spinsight balls. | Recovers absolute 3D pose per frame from ≥3 visible dots; resolves pure sidespin >100 rps and short close-ups while remaining seamless for Spinsight balls. |
| **G7** | **Hard 150 rps cutoff & over-strong idealized lift.** `MAX_PLAUSIBLE_SPIN_RPS = 150` in `src/core/ballPhysics.ts` causes 150–175 rps topspin to report confidently backwards (79/80 wrong at 170 rps); `magnusVertical` over-predicts lift at high spin vs. Sony AI empirical $C_M$ data. | Replace lift formula with **empirical Sony AI $C_M(S)$ table**; check aliases up to **190 rps** conditionally only when speed ≥ 10 m/s and Magnus curve or Whole Table bounce impulse decisively separates candidates. | Eliminates confident backwards flips at **150–185 rps** without increasing *uncertain* rates on slow 5–7 m/s shots. |
| **G8** | **Video Lab drift, no speed confidence, no flicker guard, unlabeled speed location.** `src/core/frameTracker.ts` still uses fixed luma thresholds (`175` / `95`); confidence covers spin only; no 50/60 Hz LED flicker warning; default Net Camera shutter is `1/2000 s` in `cameraConfig.ts`; `powerScore` is an abstract 0–120 index. | Sync `frameTracker.ts` to Swift's sub-pixel + DoG detector; add `speedConfidence` / `speedQuality` over BLE; add 50/60 Hz flicker detector; default Net Camera to `1/4000 s`; label **"Speed at net"**; add toggleable Spinsight **Power (km/h)** alongside Index; wire all controls into Camera, Display, and Lab UI. | Video Lab works identically on real iPhone clips; players see lighting/focus/depth quality immediately and get physically interpretable power. |

---

## 3. Goals, Non-Goals, Anti-Goals & Hard Constraints

### Goals

- Deliver ±5% speed, ±5% spin, and ±10° spin axis on confident shots across Net Camera and Whole Table placements (validated first in pinhole/rolling-shutter simulation, then physically on motor/light-gate rig).
- Support both `jig-v2-asym-16` / `jig-v1-spiral-16` custom jig balls and commercial Spinsight balls in one seamless UI.
- Maintain full parity between Swift real-time tracking (`BallTracker.swift`) and Web Video Lab (`src/core/frameTracker.ts`).
- Wire every new capability to intuitive UI controls, CSV/JSON exports, BLE packets, and parallel Playwright E2E tests.

### Non-Goals

- PyTorch → CoreML neural dot-detector training pipeline (deferred; see Approach 2 seam below).
- Multi-camera stereo triangulation or external hardware beacons.
- Cloud telemetry backend, user accounts, or App Store distribution.

### Anti-Goals

- Requiring club Wi-Fi, laptops, or cloud processing during live play.
- Showing noisy/unreadable spin or ambiguous high-spin aliases as confident values.
- Breaking older iPads running the existing 20-byte `SHOT_PACKET_LENGTH` / 8-byte `STATUS_PACKET_LENGTH` BLE v1 format.

### Hard Constraints

- **Offline 2-device club setup:** iPhone 15+ camera sensor + iPad Live Club Meter via direct CoreBluetooth BLE (`version = 0x01`).
- **240 fps frame budget:** Swift per-frame vision processing in `BallTracker.swift` must stay **<2.5 ms/frame** (hard deadline `4.17 ms`).
- **BLE backward compatibility:** 20-byte shot packet and 8-byte status packet lengths remain unchanged; new fields use only spare upper flag bits.
- **Windows/Docker/Playwright parity:** All solvers, Swift core tests (`npm run test:swift`), Vitest parallel unit tests, and Playwright E2E tests execute cleanly without requiring a local Mac or iOS device.

---

## 4. Approaches Considered

| Approach | Summary | Trade-offs | Decision |
|---|---|---|---|
| **1. Physics-First Classical CV + Dual Solver** | Live `AVFoundation` intrinsics + velocity-aligned sub-pixel edges + integral-image DoG dot finder + rolling-shutter compensation + 3D pinhole flight fit + SpinDOE known-pattern geometric hashing/Kabsch (with pattern-agnostic fallback for Spinsight). | Fast (<2.5 ms/frame CPU), zero ML training pipeline or `.ipa` bloat, 100% deterministic, full Windows/Docker/iOS test parity. Slightly lower dot recall than a CNN only in very dim (<250 lux) heavily blurred conditions. | **Selected** |
| **2. Hybrid Classical Geometry + CoreML Neural Dot Detector** | All geometry/solvers of Approach 1, plus replacing Swift's local-contrast dot finder with a CenterNet-style CoreML heatmap CNN (~0.8 ms/crop on Neural Engine). | Best dot recall under severe blur/shading, especially on varied-size Spinsight dots at Whole Table distance. Adds dataset labeling + PyTorch/CoreML pipeline and breaks Linux Docker `npm run test:swift` parity. | **Deferred** (clean `BallSample.dots` seam preserved for future drop-in) |
| **3. Companion-Device / Cloud Offload** | Stream 240 fps crops over Wi-Fi to a laptop or cloud server running Python/PyTorch SpinDOE + bundle adjustment. | Allows heavy compute off-device, but directly violates the offline 2-device club requirement (no Wi-Fi/laptop at the table). | **Rejected** |

---

## 5. Detailed Architecture & Technical Contracts

### 5.1 Shared Ball Patterns & 3D Jig (`hardware/ball-jig/`, `src/core/ballPatterns.ts`)

Single canonical JSON file: `hardware/ball-jig/patterns.json` (imported by both Python jig scripts and TypeScript via `src/core/ballPatterns.ts`). Each entry stores `{ id, label, dotDiameterMm, dots: Array<[number, number, number]> }` with unit vectors on $S^2$.

1. **`jig-v1-spiral-16`** *(backward-compatible with existing printed STL)*:
   - Exact 16-point golden-spiral coordinates currently generated by `dots()` in `hardware/ball-jig/make_jig.py`.
   - `dotDiameterMm = 6.0` (`DOT_R = 3.0 mm`).
2. **`jig-v2-asym-16`** *(new recommended asymmetric jig)*:
   - 16 dots, **6.0 mm diameter** (`DOT_R = 3.0 mm`) so markings remain readable in **both** Whole Table (~1.5–2.0 m) and Net Camera (0.5–1.0 m).
   - Generated deterministically in `hardware/ball-jig/make_jig.py` via seeded simulated annealing enforcing:
     - **Minimum pairwise angular separation** $\ge 34^\circ$ (prevents adjacent dots merging under 3–4 mm blur and keeps STL bore walls intact).
     - **Minimum visible dots per hemisphere** ($z_{\text{view}} > 0.30$): $\ge 5$ dots across 100% of viewing directions on $S^2$.
     - **Hemisphere uniqueness guarantee:** Across 5,000 uniformly sampled $SO(3)$ orientations, any false rotation aligning the visible subset must differ from ground truth by $> 12^\circ$ or fail angular inlier tolerance (`0.10 rad`) / missing-dot check.
   - Exports `ball-jig-v2-half-A.stl` and `ball-jig-v2-half-B.stl` (keeping `ball-jig-half-A.stl` / `ball-jig-half-B.stl` untouched as v1).
   - `hardware/ball-jig/check_jig.py` adds automated hemisphere-uniqueness verification alongside watertightness, bore opening (`5.8 mm` open / `6.2 mm` rim present), and split-plane clearance checks.

**Updated `BallMarkingsMode` (`src/core/types.ts`):**

```ts
export type BallMarkingsMode =
  | 'jig-v2-asym'
  | 'jig-v1-spiral'
  | 'spinsight-dotted'
  | 'standard-plain';
```

---

### 5.2 Native iOS Capture, Intrinsics & Flicker Guard (`AKSmashCameraPlugin.swift`)

1. **Camera Intrinsics Delivery:**
   - In `configureSession`, after attaching `videoOutput`, enable `connection.isCameraIntrinsicMatrixDeliveryEnabled = true` when `connection.isCameraIntrinsicMatrixDeliverySupported` is true (before `captureSession.startRunning()`).
   - In `captureOutput`, read `kCMSampleBufferAttachmentKey_CameraIntrinsicMatrix` (`matrix_float3x3`) to extract `(fx, fy, cx, cy)`.
   - Fallback when unavailable (older devices, simulator, or Web Video Lab): `fx = fy = longSide / (2 * tan(fov / 2))` using `geometricDistortionCorrectedVideoFieldOfView` (if distortion correction enabled) or `videoFieldOfView`, and `cx = width / 2`, `cy = height / 2`.
   - Rolling-shutter readout duration `readoutMs`: `3.5` at 240 fps 1080p, `6.0` at 120 fps, `0` when global shutter or synthetic.
   - Attach `intrinsics: { fx, fy, cx, cy, readoutMs }` to both the `setUpWithBall` result and every emitted `strokeDetected` payload.
2. **50/60 Hz LED Flicker Detector:**
   - Once per second inside `reportStats`, sample mean luma across 16 evenly spaced horizontal bands over 24 consecutive frames (~100 ms at 240 fps) when no ball occupies the frame.
   - Compute temporal peak-to-peak band modulation normalized by mean luma. If modulation exceeds `12%` at 100 Hz / 120 Hz beat frequency, set `flickerDetected = true` in `captureStats` and propagate via BLE status packet bit 2.

---

### 5.3 Sub-Pixel Velocity-Aligned Edges & DoG Dot Finder (`BallTracker.swift`, `frameTracker.ts`)

1. **Velocity Direction ($\hat{u}, \hat{n}$):**
   - For extended tracks: $\hat{u} = \text{normalize}(x_t - x_{t-1}, y_t - y_{t-1})$ and perpendicular normal $\hat{n} = (-u_y, u_x)$.
   - For frame 0 of a track: derive $\hat{u}$ from the coarse blob's principal covariance axis.
2. **Sub-Pixel Minor Radius & Center (`refineSubPixel`):**
   - Cast 16 radial rays from the coarse bounding-box center across the full-resolution luma window; select rays within $\pm 35^\circ$ of $\pm\hat{n}$ (orthogonal to motion-blur elongation).
   - Along each ray, find the half-excess brightness crossing via linear + 3-point parabolic gradient peak interpolation (<0.15 px precision).
   - Fit center $(x_c, y_c)$ and blur-free `minorRadiusPx` via algebraic Kåsa/Taubin circle fit on perpendicular edge points, rejecting outlier rays occluded by net tape, table lines, or shadows via median residual trimming.
   - Record optional `blurLengthPx` along $\pm\hat{u}$ for diagnostic/sanity checks.
3. **Velocity-Aligned Two-Scale Integral-Image DoG Dot Finder (`findDotsCloseUp`):**
   - Lower activation threshold from `13.0` to `minorRadiusPx >= 10.0` to improve Whole Table dot recall.
   - Rotate rim-exclusion ellipse into $(\hat{u}, \hat{n})$: trim `0.4 * blurStretch` along $\hat{u}$, retain `0.93 * minorRadius` along $\hat{n}$.
   - Using integral images on the ball crop, compare inner box (`r_in = max(1, 0.08 * R)`) against outer surround (`r_out = max(3, 0.35 * R)`); mark dot pixels where `(outerMean - innerMean) / max(20, outerMean) >= 0.16`.
   - Extract connected peaks with darkness-weighted sub-pixel centroids; filter by expected dot area relative to `minorRadiusPx²`.
4. **Video Lab Parity (`src/core/frameTracker.ts`):**
   - Port the identical sub-pixel perpendicular edge fit and velocity-aligned integral-image DoG dot finder into `src/core/frameTracker.ts` so imported slow-motion clips behave identically to live native capture.

---

### 5.4 Pinhole Viewing-Ray Frame & Rolling Shutter (`src/core/cameraGeometry.ts`)

For each frame $f$ with ball center $(x_c, y_c)$ and camera intrinsics $(f_x, f_y, c_x, c_y)$ (camera-world convention: $+X$ right, $+Y$ up, $+Z$ toward camera):

$$\hat{e}_z = \text{normalize}\!\left(-\frac{x_c - c_x}{f_x},\ +\frac{y_c - c_y}{f_y},\ 1\right)$$

$$\hat{e}_x = \text{normalize}\!\big((0, 1, 0) \times \hat{e}_z\big), \qquad \hat{e}_y = \hat{e}_z \times \hat{e}_x$$

- **Dot Back-Projection:** Map normalized local coordinates $(u, v)$ (using blur-free `minorRadiusPx`, corrected for radial off-axis perspective factor $1/\cos\theta$ relative to the principal point) to local hemisphere $(u, v, \sqrt{1 - u^2 - v^2})$, then rotate into camera-world coordinates:
  $$\vec{p}_{\text{cam}} = u\,\hat{e}_x + v\,\hat{e}_y + w\,\hat{e}_z$$
- **Off-Axis Visibility:** A 3D surface dot $\vec{p}$ is visible in frame $f$ iff $\vec{p} \cdot \hat{e}_{z,f} \ge 0.35$.
- **Per-Dot Rolling-Shutter Timestamp:**
  $$t_{f,i} = t_f + \left(\frac{y_{f,i} - y_{c,f}}{H}\right) T_{\text{readout}}$$
- **Legacy Fallback:** When `intrinsics` is absent, synthesize default intrinsics from a 68° horizontal FoV (`fx = fy = max(W, H) / (2 * tan(34°))`, `cx = W/2`, `cy = H/2`, `readoutMs = 0`) without producing NaN or throwing.

---

### 5.5 Dual Spin Solver (`src/core/knownPatternSolver.ts` + `src/core/ballPhysics.ts`)

#### A. Known-Pattern SpinDOE Solver (`src/core/knownPatternSolver.ts`) — for `jig-v2-asym` & `jig-v1-spiral`

1. **Geometric Hash Index (precomputed once per pattern):**
   - Index all co-visible dot triples $(i, j, k)$ (pairwise chord distances $< 1.65$) keyed by quantized sorted side lengths and chirality $\text{sign}((m_i \times m_j) \cdot m_k)$.
2. **Per-Frame 3D Pose Recovery ($R_f \in SO(3)$):**
   - For each frame with $\ge 3$ projected dots $\{\vec{p}_{f,a}\}$, query matching model triples within angular tolerance `0.12 rad`.
   - Compute optimal rotation $R$ via closed-form **Kabsch SVD** on the $3 \times 3$ cross-covariance matrix.
   - Score each candidate against all detected dots in the frame (inliers within `0.14 rad` minus penalty for predicted visible model dots with $(R m_j) \cdot \hat{e}_{z,f} > 0.50$ that are missing).
   - Keep top $K = 3$ distinct pose hypotheses per frame.
3. **Joint Multi-Frame $SO(3)$ Spin Regression:**
   - Generate $(\vec{\omega}, R_0)$ candidates from pose pairs across lags `1..6` via matrix logarithm $\log(R_{f_2} R_{f_1}^T) / \Delta t$.
   - Refine top consensus candidates directly against **all raw matched dot observations** with per-dot rolling-shutter timestamps $t_{f,i}$ using 6-DOF Gauss-Newton over $(R_0 \in SO(3), \vec{\omega} \in \mathbb{R}^3)$:
     $$\min_{R_0, \vec{\omega}} \sum_{f,i} \left\| \exp\!\big(\vec{\omega}(t_{f,i} - t_0)\big)\, R_0\, m_{\text{id}(f,i)} - \vec{p}_{f,i} \right\|^2$$
4. **Automatic Fallback:**
   - Confidence combines inlier ratio, total matched dots, and margin over the best rival hypothesis.
   - If `inlierRatio < 0.60` or matched frames `< 3` (e.g., player accidentally uses a Spinsight ball while `jig-v2-asym` is selected), automatically fall back to the perspective-corrected pattern-agnostic solver and tag `solverMode: 'agnostic-fallback'`.

#### B. Perspective-Corrected Pattern-Agnostic Solver (`src/core/ballPhysics.ts`) — for `spinsight-dotted` & fallback

- Operates on camera-world dot vectors $\vec{p}_{\text{cam}}$, uses each frame's viewing vector $\hat{e}_{z,f}$ inside `matchDots`, and incorporates per-dot $\Delta t_{ij} = t_{b,j} - t_{a,i}$ inside `solveRotationVector`.

---

### 5.6 3D Pinhole Flight Fit, Aerodynamics & High-Spin Aliasing (`src/core/flight3d.ts`)

- **State vector** (at segment midpoint $t_m$): $\theta = [X_m, Y_m, Z_m, v_{xm}, v_{ym}, v_{zm}]$ in gravity-aligned world coordinates (incorporating camera `pitchRad` and `tiltAngleRad`).
- **Aerodynamic ODE** (RK2 integration across the pre-bounce flight segment):
  $$\vec{a} = \begin{pmatrix}0 \\ -g \\ 0\end{pmatrix} - \frac{\rho A C_D}{2m}\|\vec{v}\|\vec{v} + \frac{\rho A C_M(S)}{2m}\|\vec{v}\| \frac{\vec{\omega} \times \vec{v}}{\|\vec{\omega}\|}$$
  with $C_D = 0.47$, $\rho = 1.2\text{ kg/m}^3$, $m = 0.0027\text{ kg}$, $R = 0.020\text{ m}$.
- **Empirical Sony AI $C_M(S)$ Table:** Piecewise-linear interpolation of wind-tunnel/sim-to-real lift coefficients as a function of spin ratio $S = \omega R / \|\vec{v}\|$, avoiding high-spin over-prediction and respecting low-$S$ sensitivity.
- **Optimization:** 6-DOF Levenberg-Marquardt minimizing image reprojection error $(u_i, v_i)$ (px) plus soft depth residual from blur-free ball radius $r_i \approx f \cdot R / Z_i$ weighted by radius stability.
- **Initialization & Graceful Fallback:** Smooth initial depth $Z_i = f \cdot R / r_i$ with linear velocity seed; degrade cleanly to pitch-corrected 2D ball-size speed when `< 4` samples or intrinsics unavailable (with reduced `speedConfidence`).
- **Speed Reporting & Quality:**
  - Report **"Speed at net"** (evaluated at $x = 0$ in Whole Table mode or flight midpoint in Net Camera mode).
  - Compute `speedConfidence` (`0.00–1.00`) and `speedQuality` (`'high'` ≥ `0.75`, `'medium'` `0.45–0.74`, `'low'` < `0.45`) from 3D reprojection RMS, frame count, radius CV, and clean bounce segmentation.
- **Conditional High-Spin Alias Check (`150–190 rps`):**
  - Always evaluate aliases $\le 150\text{ rps}$ using 3D vertical acceleration + empirical $C_M(S)$.
  - Check aliases in **`150–190 rps`** *only* when:
    1. 3D speed $\ge 10\text{ m/s}$ ($36\text{ km/h}$), AND
    2. Either Magnus vertical acceleration decisively separates candidates ($|\Delta a_y| > 10\text{ m/s}^2$ and error ratio $> 2.5\times$), OR (Whole Table mode with post-bounce segment) **bounce impulse check** ($\Delta v_x$ before vs. after bounce) confirms topspin vs. backspin.
  - Otherwise keep `confidence <= 0.50` (*uncertain*) rather than risking a confident backwards flip.
- **Power Metrics:** Keep `powerScore` (0–120 index) and add **`powerKmh`**:
  $$\text{powerKmh} = 3.6 \cdot (v + 2\pi \cdot \text{rps} \cdot R)$$
  (falls back to speed-only $3.6\,v$ when spin is unreadable).

---

### 5.7 Data Contracts & Backward-Compatible BLE Layout

**Type Additions (`src/core/types.ts`):**

```ts
export type CameraIntrinsics = {
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  readoutMs?: number;
};

export type SpeedQuality = 'high' | 'medium' | 'low';
export type SolverMode = 'known-pattern' | 'agnostic' | 'agnostic-fallback';
```

- `BallFrameSample`: add optional `blurLengthPx?: number`.
- `NativeStroke` & `CalibrationProfile`: add optional `intrinsics?: CameraIntrinsics`.
- `ShotTelemetry`: add optional `speedConfidence?: number`, `speedQuality?: SpeedQuality`, `solverMode?: SolverMode`, `powerKmh?: number`.
- `SensorStatus`: add optional `flickerDetected?: boolean`.

**BLE Bit Packing (`src/core/bleCodec.ts`) — preserves 20-byte Shot & 8-byte Status v1 lengths:**

- **20-byte Shot Packet (`byte 1` flags):**
  - Bits `0..2`: `spinType` (unchanged)
  - Bits `3..4`: `shotKind` (unchanged)
  - Bits `5..6`: `speedQuality` (`0 = unrated/legacy`, `1 = low`, `2 = medium`, `3 = high`)
  - Bit `7`: `solverModeKnown` (`1 = known-pattern`, `0 = agnostic` / `agnostic-fallback`)
- **8-byte Status Packet (`byte 1` flags):**
  - Bit `0`: `capturing` (unchanged)
  - Bit `1`: `standard-plain` (unchanged)
  - Bit `2`: `flickerDetected` (`1 = LED flicker >12%`)
  - Bits `3..4`: `patternCode` (`0 = spinsight-dotted`, `1 = jig-v1-spiral`, `2 = jig-v2-asym`, `3 = standard-plain`)

---

### 5.8 UI Wiring (`CameraView`, `DisplayView`, `LabView`, Exports)

- **`CameraView.tsx`:**
  - Ball markings dropdown with all 4 modes (`Jig v2 Asymmetric`, `Jig v1 Spiral`, `Spinsight / Any Dotted`, `Plain Ball`).
  - Net Camera defaults to `1/4000 s` shutter; setup badge indicates intrinsics source (`Calibrated intrinsics` vs `FoV estimate`).
  - Live **Lighting Flicker warning banner** when `captureStats.flickerDetected` is true.
  - Live shot overlay shows solver tag (`Jig 3D` / `Dotted` / `Fallback`) and speed quality badge.
- **`DisplayView.tsx`:**
  - Speed card sub-label **"Speed at net"** + color-coded **Speed Quality pill** (`High` / `Fair` / `Low`).
  - Power card toggle: **Index (0–120)** ↔ **Spinsight Power (km/h)**.
  - Camera status badge propagates iPhone **Flicker warning** over BLE.
  - Shot history table & CSV/JSON exports include `speedQuality`, `solverMode`, and `powerKmh`.
- **`LabView.tsx`:**
  - Synthetic 3D Runner controls: **Camera Mode** (`Pinhole Net 0.75 m`, `Pinhole Whole Table 2.4 m`, `Orthographic`), **Ball Pattern** (`Jig v2`, `Jig v1`, `Spinsight`), **Cross-Court Angle** (`0°–30°`), **Depth Offset** (`−0.6 m` to `+0.75 m`), and **Rolling Shutter** (`0 ms` / `3.5 ms`).
  - Accuracy table reports Speed Error %, Spin Error %, Axis Error °, Speed Quality, and Solver Mode.
  - Video Lab uses upgraded parity `frameTracker.ts` and the selected Ball Pattern mode.

---

## 6. Physical Ground-Truth Validation Protocol

Before claiming accuracy targets are met on real hardware:

1. **Known-RPM Motor Spin Rig:** Test both a `jig-v2-asym-16` ball and a commercial Spinsight ball at 20, 60, 100, 140, and 165 rps (verified with optical tachometer), positioned at frame **center** and **±30° edges** in Net Camera (0.75 m) and Whole Table (1.8 m). Target: ±5% spin, ±10° axis.
2. **Speed Reference:** Two optical light gates a measured distance apart (or in-line Doppler radar) across straight, 30° cross-court, near-side, and far-side lanes. Target: ±5% speed.
3. **Regression Clips:** Capture and archive labeled 240 fps iPhone 15/16 Pro `.mov` fixtures (Spinsight + Jig v2, topspin/backspin/sidespin, serves & rallies).

---

## 7. What's Left to the Builder

- Exact Levenberg-Marquardt damping schedule, convergence tolerances, and step clamping in `flight3d.ts`.
- Internal 3×3 SVD implementation helper (Jacobi / Golub-Kahan) for Kabsch pose fitting in `knownPatternSolver.ts`.
- Exact geometric-hash bucket width tuning (within the spec's `0.12 rad` triple match and `0.14 rad` inlier gates) for lookup speed.
- Seeded simulated-annealing cooling schedule for generating `jig-v2-asym-16` in `hardware/ball-jig/make_jig.py`.
- Minor UI micro-copy and badge styling within the repository's existing Tailwind v4 design tokens (`src/styles/tokens.css`).
