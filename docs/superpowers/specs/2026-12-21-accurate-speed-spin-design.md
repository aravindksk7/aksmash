# AKSmash Accurate Speed & Spin Design Specification

**Date:** 2026-12-21  
**Base Commit:** `7b40f5c`  
**Revised:** 2026-12-21, after review (see Section 8)  
**App Name:** AKSmash (`com.aksmash.tracker`)  
**Selected Approach:** Approach 1 — Physics-First Classical CV (known-pattern solver conditional)  
**Xray Test Plan:** `AKS-TP-1` (`AKS-13` through `AKS-19`)

---

## 1. Intent & Why

Upgrade AKSmash to achieve verified club-grade accuracy (**±5% speed, ±5% spin, ±10° spin axis** on confident readings, within the spin limits in Section 5.6) across **both** camera placements:

- **Net Camera (~0.5–1.0 m from the ball, near the net):** primary spin & close-up speed mode.
- **Whole Table (~1.5–2.5 m back, both table ends visible):** full-table speed, bounce detection, serve/rally classification, and readable-range spin.

Support dotted balls without breaking club play. Commercial and hand-marked dotted balls come first. The known-pattern jig ball is a **conditional** last phase, built only if real footage shows a need (Section 6):

- **Any dotted ball**, commercial or hand-marked: perspective-corrected, pattern-agnostic tracking.
- **3D-printed jig balls** (6.0 mm dots), *conditional*: known-pattern pose tracking for `jig-v2-asym-16` and the existing `jig-v1-spiral-16`, falling back to the solver above.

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
| **G2** | **CI test renderers are orthographic.** `src/core/ballSimulator.ts` and `netFrame` in `native-plugins/aksmash-native/core-tests/main.swift` do not model perspective, hiding G1 and G3 from tests. The simulated "Spinsight" ball is also the same spiral as jig v1. | Add **pinhole** rendering to both simulators (intrinsics, depth, cross-court angle), plus an irregular dot pattern unrelated to the jig. | Perspective, depth and cross-court regressions fail CI. |
| **G3** | **Whole Table 2D plane-scale depth error & missing Z-velocity.** `scaleToBall` skips ball-size scaling inside `0.75×–1.35×` of table scale; `computeSpeedMetrics` ignores line-of-sight velocity $v_z$; `calibrationOf` drops the camera pitch in Whole Table mode. | **6-DOF 3D pinhole trajectory fit** (`src/core/flight3d.ts`) using Levenberg-Marquardt with gravity direction from CoreMotion, Sony drag and Magnus tables, anchored by the blur-free ball radius. | In simulation, near/far speed error drops from **−24% / +33% → about 1%** and 30° cross-court error from **−13% → <1%**. A consistent 5% error in ball radius still costs about 4% speed. |
| **G4** | **Integer-pixel ball radius & horizontal-only blur rim trimming.** `BallTracker.swift` `refine` uses `min(width, height)/2` from an integer bounding box; `findDotsCloseUp` trims horizontally (`rimX` vs `rimY`) regardless of flight angle and uses single-scale thresholding. | **Velocity-aligned sub-pixel radial edge fitting** (48 rays, ±35° of ±$\hat{n}$, Kåsa/Taubin fit with outlier trimming) + **velocity-aligned two-scale integral-image DoG dot finder** (`minorRadiusPx >= 10.0`). | Cuts radius quantization error from **5–8% → <1%**; improves dot recall on diagonal serves, steep lobs, bounces, and Whole Table shots. |
| **G5** | **Rolling shutter is not modelled.** Rows are read at slightly different times. | **Not corrected in this version.** In simulation (14 m/s, 60–100 rps, assumed 3.5 ms readout) a correction made no useful difference: median spin error stayed below 0.2% and axis error below 1° with it on, off or reversed. The real readout time at 240 fps is unknown, and its direction in the picture depends on phone orientation. | Revisit only if the motor rig shows an axis bias that changes sign when the phone is turned over. |
| **G6** | **Pattern-agnostic solver ignores known jig geometry.** Short flights with few visible dots may read *uncertain*. | **Conditional phase:** SpinDOE-style known-pattern solver for `jig-v2-asym-16` and `jig-v1-spiral-16`, with fallback to the pattern-agnostic solver. | Could help when few dots are visible. It **cannot** resolve the high-spin alias: at 240 fps, 100 rps and 140 rps the other way give the same poses in every frame. |
| **G7** | **Hard 150 rps cutoff & idealized lift.** `MAX_PLAUSIBLE_SPIN_RPS = 150` lets 150–175 rps topspin report confidently backwards (79/80 wrong at 170 rps); `magnusVertical` over-predicts lift at high spin (25.8 against 15.1 m/s² at 17 m/s, 120 rps). | Replace the lift formula with **Sony AI's fitted $C_M(v, \omega)$** and apply the alias rule in Section 5.6. | No confident backwards readings up to **190 rps** at 10 m/s and above, without making slow 50–90 rps shots uncertain. |
| **G8** | **Video Lab drift, no speed confidence, no flicker guard, unlabeled speed location.** `src/core/frameTracker.ts` still uses fixed luma thresholds (`175` / `95`); confidence covers spin only; no 50/60 Hz LED flicker warning; `powerScore` is an abstract 0–120 index. (Choosing Net Camera already sets 1/4000 s.) | Sync `frameTracker.ts` to Swift's detector; add speed quality over BLE; add a flicker detector; label **"Speed at net"** only when it was measured there; add **Power (km/h)** alongside Index; wire the controls into Camera, Display and Lab. | Video Lab matches live capture; players see lighting and speed quality, and a power figure with physical units. |

---

## 3. Goals, Non-Goals, Anti-Goals & Hard Constraints

### Goals

- Deliver ±5% speed, ±5% spin, and ±10° spin axis on confident shots across Net Camera and Whole Table placements (checked first in pinhole simulation, then **physically**: spin at the gate before later phases, and all targets in the final check, as in Section 6).
- Support any dotted ball. Add `jig-v2-asym-16` / `jig-v1-spiral-16` modes only if the gate in Section 6 calls for them.
- Maintain full parity between Swift real-time tracking (`BallTracker.swift`) and Web Video Lab (`src/core/frameTracker.ts`).
- Wire every new capability to intuitive UI controls, CSV/JSON exports, BLE packets, and parallel Playwright E2E tests.

### Non-Goals

- PyTorch → CoreML neural dot-detector training pipeline (deferred; see Approach 2 seam below).
- Multi-camera stereo triangulation or external hardware beacons.
- Cloud telemetry backend, user accounts, or App Store distribution.
- Rolling-shutter correction (see G5).
- A confident direction for fast sidespin at 240 fps (see Section 5.6).

### Anti-Goals

- Requiring club Wi-Fi, laptops, or cloud processing during live play.
- Showing noisy/unreadable spin or ambiguous high-spin aliases as confident values.
- Breaking older iPads running the existing 20-byte `SHOT_PACKET_LENGTH` / 8-byte `STATUS_PACKET_LENGTH` BLE v1 format.

### Hard Constraints

- **Camera position:** always at the center of the table, in line with the net and looking across it, in both Net Camera and Whole Table. No other position is supported, designed for or tested. The ball's direction and its distance from the camera still vary.
- **Offline 2-device club setup:** iPhone 15+ camera sensor + iPad Live Club Meter via direct CoreBluetooth BLE (`version = 0x01`).
- **240 fps frame budget:** Swift per-frame vision processing in `BallTracker.swift` must stay **<2.5 ms/frame** (hard deadline `4.17 ms`), **measured on an iPhone**. Docker timing only catches large regressions.
- **BLE backward compatibility:** 20-byte shot packet and 8-byte status packet lengths remain unchanged; new fields use only spare upper flag bits.
- **Windows/Docker/Playwright parity:** All solvers, Swift core tests (`npm run test:swift`), Vitest parallel unit tests, and Playwright E2E tests execute cleanly without requiring a local Mac or iOS device.

---

## 4. Approaches Considered

| Approach | Summary | Trade-offs | Decision |
|---|---|---|---|
| **1. Physics-First Classical CV (selected)** | Live `AVFoundation` intrinsics + perspective-corrected solver + velocity-aligned sub-pixel edges + DoG dot finder + 3D pinhole flight fit, then an optional known-pattern solver. | Fast (<2.5 ms/frame CPU), zero ML training pipeline or `.ipa` bloat, 100% deterministic, full Windows/Docker/iOS test parity. Slightly lower dot recall than a CNN only in very dim (<250 lux) heavily blurred conditions. | **Selected** |
| **2. Hybrid Classical Geometry + CoreML Neural Dot Detector** | All geometry/solvers of Approach 1, plus replacing Swift's local-contrast dot finder with a CenterNet-style CoreML heatmap CNN (~0.8 ms/crop on Neural Engine). | Best dot recall under severe blur/shading, especially on varied-size Spinsight dots at Whole Table distance. Adds dataset labeling + PyTorch/CoreML pipeline and breaks Linux Docker `npm run test:swift` parity. | **Deferred** (clean `BallSample.dots` seam preserved for future drop-in) |
| **3. Companion-Device / Cloud Offload** | Stream 240 fps crops over Wi-Fi to a laptop or cloud server running Python/PyTorch SpinDOE + bundle adjustment. | Allows heavy compute off-device, but directly violates the offline 2-device club requirement (no Wi-Fi/laptop at the table). | **Rejected** |

---

## 5. Detailed Architecture & Technical Contracts

### 5.1 Dot Patterns & 3D Jig (conditional phase)

The canonical file is **`src/core/ballPatterns.json`**, committed and imported by `src/core/ballPatterns.ts`. `hardware/ball-jig/` is git-ignored and stays local: its scripts read the JSON from `src/core/`, and nothing in the app or CI may import from `hardware/`. Each entry stores `{ id, label, dotDiameterMm, dots: Array<[number, number, number]> }` with unit vectors.

1. **`jig-v1-spiral-16`**: the 16 golden-spiral points from `dots()` in `make_jig.py`, 6.0 mm dots. Matches the existing printed STLs.
2. **`jig-v2-asym-16`**: 16 dots, 6.0 mm, from seeded simulated annealing:
   - Pairwise separation $\ge 34^\circ$.
   - At $z_{\text{view}} > 0.30$: at least 4 visible dots from **every** direction, and at least 5 from 99% of directions. With 16 dots the average is only 5.6, and three 40-second searches never reached 5 everywhere.
   - No false pose more than 12° from the truth across 5,000 random orientations, tested with **the solver's own gates** (Section 5.5), using all visible dots. Also report the rate when only 4 dots are seen.
   - Exports `ball-jig-v2-half-{A,B}.stl`. A v2 run must not rewrite the v1 STLs.

**Ball modes.** `BallMarkingsMode` keeps its two values until this phase, then gains `'jig-v2-asym'` and `'jig-v1-spiral'`. Code must never compare a mode with `'spinsight-dotted'` to mean "has dots": use a shared `hasDots(mode)` in TypeScript, and `mode != "standard-plain"` in Swift. Today `AKSmashCameraPlugin.swift` `readSettings` and `cameraConfig.ts` (`isCameraConfig`, `needsBallSetup`, `ballSetupAdvice`) would turn dots or setup off for a jig ball.

---

### 5.2 Native iOS Capture, Intrinsics, Gravity & Flicker Guard (`AKSmashCameraPlugin.swift`)

1. **Camera Intrinsics Delivery:**
   - In `configureSession`, after attaching `videoOutput`, enable `connection.isCameraIntrinsicMatrixDeliveryEnabled = true` when `connection.isCameraIntrinsicMatrixDeliverySupported` is true (before `captureSession.startRunning()`). Set `preferredVideoStabilizationMode = .off` first: developers report that stabilization blocks delivery. Support at 240 fps is unconfirmed and must be checked on a phone.
   - In `captureOutput`, read `kCMSampleBufferAttachmentKey_CameraIntrinsicMatrix` (`matrix_float3x3`) to extract `(fx, fy, cx, cy)`.
   - Fallback when unavailable (older devices, simulator, or Web Video Lab): `fx = fy = longSide / (2 * tan(fov / 2))` using `geometricDistortionCorrectedVideoFieldOfView` (if distortion correction enabled) or `videoFieldOfView`, and `cx = width / 2`, `cy = height / 2`.
   - Apple's pages do not say how the matrix relates to a rotated buffer. Use it only if `fx` is within 15% of the field-of-view estimate and `(cx, cy)` is within 10% of the picture centre; otherwise use the fallback. Report the source as `calibrated` or `fov`.
   - Attach `intrinsics: { fx, fy, cx, cy, source }`, in **camera pixels of that frame**, to every `strokeDetected` payload and to the `setUpWithBall` result.
   - Attach `gravity: [x, y, z]`, a unit vector in the camera axes of Section 5.4, to the same payloads. From CoreMotion's `g`: `landscapeRight` $(-g_y, g_x, g_z)$, `landscapeLeft` $(g_y, -g_x, g_z)$, `portrait` $(g_x, g_y, g_z)$. A level phone gives $(0, -1, 0)$ in each.
   - Intrinsics and gravity travel with the stroke, **not** in `CalibrationProfile`, which is in 640×360 canvas pixels and is rescaled by `scaleCalibration`.
2. **50/60 Hz LED Flicker Detector:**
   - For 24 consecutive frames each second (~100 ms at 240 fps), sample mean luma in 16 horizontal bands when no ball is tracked. Collect in `captureOutput`; `reportStats` only reports the result.
   - Compute temporal peak-to-peak band modulation normalized by mean luma. If modulation exceeds `12%` at 100 Hz or 120 Hz, set `flickerDetected = true` in `captureStats` and propagate via BLE status packet bit 2. At 240 fps, 120 Hz sits exactly at the sampling limit, so test it at several phases and take the strongest band. Below 240 fps report nothing.

---

### 5.3 Sub-Pixel Velocity-Aligned Edges & DoG Dot Finder (`BallTracker.swift`, `frameTracker.ts`)

1. **Velocity Direction ($\hat{u}, \hat{n}$):**
   - For extended tracks: $\hat{u} = \text{normalize}(x_t - x_{t-1}, y_t - y_{t-1})$ and perpendicular normal $\hat{n} = (-u_y, u_x)$.
   - For frame 0 of a track: derive $\hat{u}$ from the coarse blob's principal covariance axis.
2. **Sub-Pixel Minor Radius & Center (`refineSubPixel`):**
   - Cast 48 radial rays from the coarse bounding-box center across the full-resolution luma window; select rays within $\pm 35^\circ$ of $\pm\hat{n}$ (orthogonal to motion-blur elongation), which leaves about 18.
   - Along each ray, find the half-excess brightness crossing via linear + 3-point parabolic gradient peak interpolation (<0.15 px precision).
   - Fit center $(x_c, y_c)$ and blur-free `minorRadiusPx` via algebraic Kåsa/Taubin circle fit on perpendicular edge points, rejecting outlier rays occluded by net tape, table lines, or shadows via median residual trimming. If fewer than 4 good rays remain on either side of the ball, keep the bounding-box radius and flag the sample.
   - Record optional `blurLengthPx` along $\pm\hat{u}$ for diagnostic/sanity checks.
3. **Velocity-Aligned Two-Scale Integral-Image DoG Dot Finder (`findDotsCloseUp`):**
   - Lower activation threshold from `13.0` to `minorRadiusPx >= 10.0` to improve Whole Table dot recall. Change `MIN_DOT_RADIUS_PX` in `cameraConfig.ts` with it, since the setup distance advice uses it.
   - Rotate rim-exclusion ellipse into $(\hat{u}, \hat{n})$: trim `0.4 * blurStretch` along $\hat{u}$, retain `0.93 * minorRadius` along $\hat{n}$.
   - Using integral images on the ball crop, compare inner box (`r_in = max(1, 0.08 * R)`) against outer surround (`r_out = max(3, 0.35 * R)`); mark dot pixels where `(outerMean - innerMean) / max(20, outerMean) >= 0.16`.
   - Extract connected peaks with darkness-weighted sub-pixel centroids; filter by expected dot area relative to `minorRadiusPx²`.
4. **Video Lab Parity (`src/core/frameTracker.ts`):**
   - Port the identical sub-pixel perpendicular edge fit and velocity-aligned integral-image DoG dot finder into `src/core/frameTracker.ts` so imported slow-motion clips behave identically to live native capture.

---

### 5.4 Pinhole Viewing-Ray Frame (`src/core/cameraGeometry.ts`)

For each frame $f$ with ball center $(x_c, y_c)$ and camera intrinsics $(f_x, f_y, c_x, c_y)$ (camera-world convention: $+X$ right, $+Y$ up, $+Z$ toward camera):

$$\hat{e}_z = \text{normalize}\!\left(-\frac{x_c - c_x}{f_x},\ +\frac{y_c - c_y}{f_y},\ 1\right)$$

$$\hat{e}_x = \text{normalize}\!\big((0, 1, 0) \times \hat{e}_z\big), \qquad \hat{e}_y = \hat{e}_z \times \hat{e}_x$$

- **Dot Back-Projection:** Map normalized local coordinates $(u, v)$ (using blur-free `minorRadiusPx`, corrected for radial off-axis perspective factor $1/\cos\theta$ relative to the principal point) to local hemisphere $(u, v, \sqrt{1 - u^2 - v^2})$, then rotate into camera-world coordinates:
  $$\vec{p}_{\text{cam}} = u\,\hat{e}_x + v\,\hat{e}_y + w\,\hat{e}_z$$
- **Off-Axis Visibility:** A 3D surface dot $\vec{p}$ is visible in frame $f$ iff $\vec{p} \cdot \hat{e}_{z,f} \ge 0.35$.
- **Legacy Fallback:** When `intrinsics` is absent, synthesize default intrinsics from a 68° horizontal FoV (`fx = fy = max(W, H) / (2 * tan(34°))`, `cx = W/2`, `cy = H/2`, `source = 'fov'`) without producing NaN or throwing. The correction is then always on for native strokes and Video Lab, so every test renderer that feeds them must draw with perspective.

---

### 5.5 Spin Solvers

#### A. Perspective-Corrected Pattern-Agnostic Solver (`src/core/ballPhysics.ts`), first phase

- Works on camera-world dot vectors $\vec{p}_{\text{cam}}$ and uses each frame's viewing vector $\hat{e}_{z,f}$ for visibility inside `matchDots`. The search itself is unchanged.
- A prototype read 40/40 simulated topspins within 5% and 10° at 0.75 m, for 8 m/s 40 rps, 14 m/s 60 and 90 rps, and 17 m/s 100 rps. The current solver read 2–9 of 40.

#### B. Known-Pattern Solver (`src/core/knownPatternSolver.ts`), conditional phase

1. **Index:** co-visible dot triples keyed by quantized side lengths and chirality.
2. **Pose per frame:** needs **at least 4 detected dots**; with 3, almost every orientation allows a false pose. Match triples, solve the rotation with Kabsch, and score against all dots seen. Keep the best 3 poses.
3. **Spin:** seed from pose pairs 1–6 frames apart, then refine $(R_0, \vec{\omega})$ by Gauss-Newton over all matched dots.
4. **Fallback:** with `inlierRatio < 0.60` or fewer than 3 matched frames, use solver A and tag `solverMode: 'agnostic-fallback'`.
5. **Aliases:** a pose sequence fixes rotation only modulo one turn per frame, so the result goes through the same alias rule as solver A.

**Shared gates, one definition each:** dot visibility $\vec{p} \cdot \hat{e}_z \ge 0.35$; pose inlier and triple tolerance `0.10 rad`; missing-dot penalty for predicted dots above `0.50`. `check_jig.py` must use the same values. At `0.14 rad`, 7–8% of orientations allowed a false pose in the two best trial layouts; at `0.10 rad` none of the 300 sampled did.

---

### 5.6 3D Pinhole Flight Fit, Aerodynamics & High-Spin Aliasing (`src/core/flight3d.ts`)

- **State** at the segment midpoint: $\theta = [X, Y, Z, v_x, v_y, v_z]$ in camera axes, with the measured gravity direction $\hat{g}$.
- **Equation of motion** (RK2, $\rho = 1.2$ kg/m³, $m = 0.0027$ kg, $r = 0.020$ m, $A = \pi r^2$, $V = \tfrac{4}{3}\pi r^3$):
  $$\vec{a} = 9.81\,\hat{g} - \frac{\rho A\, C_D(v, S)}{2m}\,\|\vec{v}\|\,\vec{v} + \frac{\rho V\, C_M(v, \omega)}{m}\,(\vec{\omega} \times \vec{v})$$
  Sony AI defines $C_M$ against ball **volume** and the full $\vec{\omega} \times \vec{v}$. Using it in a $\tfrac{1}{2}\rho A C v^2$ formula gives 6.4 instead of 15.1 m/s² at 17 m/s and 120 rps.
- **$C_M(v, \omega)$**, with $\omega$ in rad/s: $m_1\omega + s$ up to $\omega_b$, then $a\omega^2 + b\omega + c$; never below 0.

  | v (m/s) | $m_1$ | $s$ | $\omega_b$ | $a$ | $b$ | $c$ |
  |---|---|---|---|---|---|---|
  | 2.0 | 0 | 0.08 | 150 | -1.852e-7 | -1.296e-4 | 0.0983 |
  | 3.5 | -1.1e-3 | 0.31 | 200 | -1.667e-7 | -3.333e-5 | 0.1 |
  | 7.5 | -8.0e-4 | 0.37 | 350 | -2.000e-7 | 1.700e-4 | 0.0587 |
  | 10.5 | -6.58e-4 | 0.375 | 440 | -2.604e-7 | 3.646e-4 | -0.0225 |
  | 13.5 | -5.6e-4 | 0.383 | 550 | -3.571e-7 | 5.357e-4 | -0.0893 |
  | 17.0 | -4.48e-4 | 0.371 | 650 | -1.000e-7 | 2.300e-4 | -0.0375 |

- **$C_D(v, S)$**, with $S = \omega r / v$; breakpoints as `S: C_D`:

  | v (m/s) | Breakpoints |
  |---|---|
  | 2.5 | 0.55 throughout |
  | 7.5 | 0: 0.49, 0.4: 0.49, 0.75: 0.55, 1.1: 0.48, 1.3: 0.53, 2.0: 0.53 |
  | 12.5 | 0: 0.47, 0.4: 0.47, 0.62: 0.53, 0.95: 0.41, 1.3: 0.48, 2.0: 0.48 |
  | 17.5 | 0: 0.47, 0.4: 0.47, 0.5: 0.51, 0.84: 0.37, 1.2: 0.45, 2.0: 0.45 |

  Source: [Sony AI, Tables I–III](https://arxiv.org/html/2606.28805v2). Interpolate linearly in $v$ and hold the end rows outside the range. That is our choice for $C_M$: the paper gives no rule. It also does not state the spin range it fitted, so treat lift above about 100 rps as less certain.
- **Optimization:** Levenberg-Marquardt on reprojection error (px) plus a soft depth residual $r_i \approx f R / Z_i$, weighted by radius stability.
- **Fallback:** with fewer than 4 samples, or no convergence, use the ball-size 2D speed with reduced `speedConfidence`. With no gravity vector, use the ball setup's `pitchRad`, else assume level.
- **Speed location:** evaluate at the net plane when the measured segment crosses it (Whole Table) or at the segment midpoint (Net Camera), and set `speedAtNet: true`. Otherwise use the segment midpoint and set it to `false`; a serve's first segment ends at its first bounce, before the net. Never extrapolate through a bounce.
- **Quality:** `speedConfidence` (`0.00–1.00`) from reprojection RMS, frame count, radius variation and clean segmentation. `speedQuality` is `'high'` ≥ `0.75`, `'medium'` `0.45–0.74`, `'low'` < `0.45`.

**Alias rule.** The dots give a direct reading $X$ of at most `fps / 2`. Its alias, $A = \text{fps} - X$ the other way round, fits the dots equally well.

| Alias $A$ | Speed | Action |
|---|---|---|
| ≤ 150 rps | any | Must be settled, else `confidence ≤ 0.50` |
| 150–190 rps | ≥ 10 m/s | Must be settled, else `confidence ≤ 0.50` |
| 150–190 rps | < 10 m/s | Ignore the alias and keep $X$: so much spin on a slow ball is implausible |
| > 190 rps | any | Ignore the alias and keep $X$ |

Where the table says to ignore an alias of up to 190 rps on a slow ball, the curve is still checked. If it clearly fits the alias, the speed may be misread, so `confidence ≤ 0.50`. A ball whose speed could not be fitted counts as fast.

Below 8 m/s an alias is also ignored when the ball's surface would have to move more than 1.8 times as fast as the ball flies, as long as the direct reading does not. Without this, a phone that keeps only every other frame shows no spin at all on slow shots.

**What counts as a ball.** A flight is dropped if its outline was clear and round in under 35% of its frames (`BallTracker.swift`), or if it does not fall as gravity and the strongest possible spin allow (`fallsLikeABall`).

An alias is **settled** only by one of:

1. **Vertical curve:** predictions differ by more than 10 m/s² and one fits more than 2.5× better. Measure the acceleration with a fit whose vertical acceleration is a **free parameter**. A fit that already assumes a spin cannot be used to test that spin.
2. **Bounce** (Whole Table, axis within 35° of topspin or backspin): the change in forward speed matches one direction only.

**What this means for sidespin at 240 fps.** Neither cue works on pure sidespin, with either solver, so it reads as follows:

| True sidespin | Below 10 m/s | 10 m/s and above |
|---|---|---|
| Under 50 rps | Readable | Readable |
| 50–90 rps | Readable | Uncertain |
| 90 rps and above | Uncertain | Uncertain |

**Power:** keep `powerScore` and add `powerKmh` $= 3.6\,(v + 2\pi \cdot \text{rps} \cdot r)$, or $3.6\,v$ when spin is unreadable.

---

### 5.7 Data Contracts & Backward-Compatible BLE Layout

**Type Additions (`src/core/types.ts`):**

```ts
export type CameraIntrinsics = {
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  source: 'calibrated' | 'fov';
};

/** The camera as it was for one stroke, in that stroke's own pixels. */
export type CameraModel = {
  intrinsics: CameraIntrinsics;
  /** Unit vector pointing down, in camera axes. */
  gravity?: [number, number, number];
};

export type SpeedQuality = 'high' | 'medium' | 'low';
/** Conditional phase only. */
export type SolverMode = 'known-pattern' | 'agnostic' | 'agnostic-fallback';
```

- `BallFrameSample`: add optional `blurLengthPx?: number`.
- `NativeStroke`: add optional `intrinsics` and `gravity`. `CalibrationProfile` is unchanged.
- `ShotTelemetry`: add optional `speedConfidence?: number`, `speedQuality?: SpeedQuality`, `speedAtNet?: boolean`, `powerKmh?: number`, and later `solverMode?: SolverMode`.
- `SensorStatus`: add optional `flickerDetected?: boolean`.

**BLE Bit Packing (`src/core/bleCodec.ts`) — preserves 20-byte Shot & 8-byte Status v1 lengths:**

- **20-byte Shot Packet (`byte 1` flags):**
  - Bits `0..2`: `spinType` (unchanged)
  - Bits `3..4`: `shotKind` (unchanged)
  - Bits `5..6`: `speedQuality` (`0 = unrated/legacy`, `1 = low`, `2 = medium`, `3 = high`)
  - Bit `7`: `speedAtNet` (`0` from older senders, shown as plain "Speed")
  - Not sent: `speedConfidence` and `solverMode`, so the iPad leaves them blank in exports. The iPad computes `powerKmh` itself, using spin only when `spinIsReadable`.
- **8-byte Status Packet (`byte 1` flags):**
  - Bit `0`: `capturing` (unchanged)
  - Bit `1`: `standard-plain` (unchanged)
  - Bit `2`: `flickerDetected` (`1 = LED flicker >12%`)
  - Bits `3..4`: `patternCode`, conditional phase (`0 = any dotted`, `1 = jig-v1-spiral`, `2 = jig-v2-asym`). Bit 1 takes precedence, so plain-ball status from an older sender still decodes.

---

### 5.8 UI Wiring (`CameraView`, `DisplayView`, `LabView`, Exports)

- **`CameraView.tsx`:**
  - Ball markings dropdown: `Any Dotted Ball` and `Plain Ball`, plus the two jig modes in the conditional phase.
  - Setup badge indicates intrinsics source (`Calibrated intrinsics` vs `FoV estimate`).
  - Live **Lighting Flicker warning banner** when `captureStats.flickerDetected` is true.
  - Live shot overlay shows a speed quality badge, plus a solver tag in the conditional phase.
- **`DisplayView.tsx`:**
  - Speed card sub-label **"Speed at net"** when `speedAtNet`, otherwise **"Speed"**, + color-coded **Speed Quality pill** (`High` / `Fair` / `Low`).
  - Power card toggle: **Index (0–120)** ↔ **Spinsight Power (km/h)**.
  - Camera status badge propagates iPhone **Flicker warning** over BLE.
  - Shot history table & CSV/JSON exports include `speedQuality`, `speedAtNet` and `powerKmh`.
- **`LabView.tsx`:**
  - Synthetic 3D Runner controls: **Camera Mode** (`Pinhole Net 0.75 m`, `Pinhole Whole Table 2.4 m`, `Orthographic`), **Ball Pattern** (`Irregular`, `Spiral`), **Cross-Court Angle** (`0°–30°`), and **Depth Offset** (`−0.6 m` to `+0.75 m`).
  - Accuracy table reports Speed Error %, Spin Error %, Axis Error ° and Speed Quality.
  - Video Lab uses upgraded parity `frameTracker.ts`.

---

## 6. Physical Validation

### Gate: after the perspective fix, before anything else

1. **Motor rig:** a dotted ball at a tachometer-checked 20, 60 and 100 rps, topspin axis, 0.75 m from the phone, at the centre and near both edges of the picture. A motor-mounted ball does not fly, so score the direct reading $X$ and skip the alias rule.
2. **Real strokes:** at least 30 dotted-ball strokes in Net Camera at 0.5–1.0 m: topspin, backspin and sidespin.

| Result | Next step |
|---|---|
| Motor: ≥ 90% of readings within 5% and 10°. Strokes: ≥ 70% have spin confidence above 0.50, not counting those the alias rule makes uncertain | Continue |
| Motor passes, strokes fail | Do the detector work only, tuned on the failing clips, then repeat the gate |
| Motor fails | Stop and find the cause; later work depends on this geometry |
| Strokes still fail after the detector work | Stop and reconsider Approach 2 |
| Passes, but failures are mostly frames with 4–5 visible dots | The known-pattern phase is justified |

The 90% and 70% limits are starting proposals, not measured requirements.

### Final check: before claiming the accuracy targets

1. **Spin:** 20, 60, 100, 140 and 165 rps at centre and edges, Net Camera (0.75 m) and Whole Table (1.8 m). Target: ±5% spin, ±10° axis on the direct reading. Above 120 rps, the rig shows the alias; real strokes must show it settled correctly or as uncertain.
2. **Speed:** two light gates a measured distance apart, or in-line radar, on straight, 30° cross-court, near-side and far-side lanes. Target: ±5%.
3. **Frame time:** under 2.5 ms per frame on an iPhone 15 while tracking a close-up ball.
4. **Regression clips:** keep the labeled 240 fps clips from both stages.

---

## 7. What's Left to the Builder

- Levenberg-Marquardt damping, tolerances and step limits in `flight3d.ts`.
- 3×3 SVD helper and hash bucket width for the known-pattern solver.
- Annealing schedule for `jig-v2-asym-16`.
- Minor UI copy and badge styling within the design tokens in `src/styles/tokens.css`.

---

## 8. Review Changes, 2026-12-21

| Change | Reason |
|---|---|
| Lift equation and coefficient tables corrected | $C_M$ was used in a formula it was not fitted for |
| Alias rule rewritten; sidespin limits stated | The old rule contradicted itself, and no solver can settle fast sidespin at 240 fps |
| Known-pattern solver and jig v2 moved last and made conditional | The perspective fix already solves the simulated cases |
| Pattern file moved to `src/core/` | `hardware/ball-jig/` is local only; publishing the coordinates was approved |
| Rolling-shutter correction removed | No measurable benefit in simulation |
| Physical gate added before the later phases | No real clip has given a readable spin yet |
| Intrinsics and gravity travel with the stroke | Calibration uses different pixels, and Whole Table had no pitch |

Simulation figures in this document show that the maths is consistent. They do not show accuracy on a phone.
