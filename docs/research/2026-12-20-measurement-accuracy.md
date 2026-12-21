# Improving speed, spin and power accuracy

Date: 2026-12-20. Code examined: branch `fix/live-tracking` at `4a6900b`. No app code was changed.

## Summary

The spin solver itself is good. Most of the error comes from what it assumes about the camera and the flight:

1. Spin ignores perspective. In simulated Net Camera shots, this makes most readings wrong.
2. Whole Table speed is off by up to about 24% low or 33% high, depending on how near the camera the ball passes.
3. One real ball was reported as three shots, and bounces are not separated from flights.
4. Spins of about 150 rps and above can be reported confidently as the opposite spin.
5. Speed along the camera's line of sight is missed: about 13% at a 30° cross-court angle.

Fix 1 to 3 first. Then measure against a known reference, because nothing here has been.

## What the evidence is

| Evidence | What it can show | What it cannot show |
|---|---|---|
| **Simulation:** the app's real TypeScript solver, fed a pinhole camera (focal length 1400 px at 1920 wide), drag, published Magnus coefficients and random pixel noise | Size of geometric errors against a known truth | Blur, lighting, lens distortion and detector faults |
| **Real clip:** one 20 s, 240 fps iPhone 16 Pro recording of a dotted ball, run through the app's real `BallTracker.swift` | Tracking and segmentation faults | Accuracy, because the true speed and spin are unknown |
| **Published work** | Methods that work and typical spin ranges | How this app performs |

The clip contains only slow shots, about 15-21 rps, with the phone well back from the table. It has no close-up or fast shots.

## Findings

### 1. Spin ignores perspective (highest impact, Net Camera)

`estimateSpinFromSamples` treats each ball as if it were seen straight on. A wide phone lens sees a ball at the edge of the picture from about 30° to one side, and this angle changes as the ball crosses. The solver reads that change as extra rotation.

Share of simulated shots with spin within 5% and axis within 15°:

| Shot (topspin) | Distance | Today | With the fix |
|---|---|---|---|
| 8 m/s, 40 rps | 0.75 m | 5 / 40 | 40 / 40 |
| 14 m/s, 60 rps | 0.75 m | 0 / 40 | 40 / 40 |
| 14 m/s, 90 rps | 0.75 m | 6 / 40 | 40 / 40 |
| 17 m/s, 100 rps | 0.75 m | 3 / 40 | 40 / 40 |
| 14 m/s, 60 rps | 2.4 m | 35 / 40 | 40 / 40 |
| 5 m/s, 20 rps | 1.8 m | 40 / 40 | 39 / 40 |

- Spin type and the axis dial are wrong along with the number. Confidence is usually low on these shots, so many would show as uncertain, but not all.
- A control run with the same dots and no perspective was solved correctly.
- **Existing tests cannot catch this.** `netFrame` in `core-tests/main.swift` draws the ball with no perspective, so the README's "within 5%" for Net Camera has not been tested under real camera geometry.
- The Sony AI event-camera system makes the same straight-on assumption, but its view is only ±0.9° wide [1]. This app's is about ±34°.

**The real clip neither confirms nor rules this out.** On its 9 table-crossing segments the fix moved the axis by 5-15° and spin by under 2%. The two halves of a segment agreed better in only 4 of 9. At these slow speeds the simulation also predicts little difference. A close-up clip is needed.

**Fix:**
- Where dots become 3D points, rotate each frame's points by that frame's viewing direction.
- Test dot visibility along the viewing direction too. `matchDots` currently uses the camera axis.
- Take the focal length from `isCameraIntrinsicMatrixDeliveryEnabled` [2], or from `videoFieldOfView` if that is unsupported. In simulation a focal length 20% off still worked in 120 of 120 shots.
- Add a test fixture drawn with perspective.

### 2. Whole Table speed depends on where the ball passes

The table markers give one scale for the whole picture, but a nearer ball looks bigger and faster. `scaleToBall` only corrects this when the ball looks more than 25% smaller or 35% larger than expected, so smaller differences go straight into speed.

Simulated speed error, with markers 2.4 m from the camera:

| Ball position relative to markers | Today | 3D fit |
|---|---|---|
| 0.76 m farther | -23.8% | +0.9% |
| 0.40 m farther | -14.1% | +0.8% |
| Level with markers | +0.4% | +0.8% |
| 0.40 m nearer | +20.5% | +0.7% |
| 0.60 m nearer | +33.3% | +0.4% |

In the real clip the far table edge fits in the picture while the near edge runs out of it, so one scale cannot suit both. The camera also clearly looks down, but Whole Table mode assumes it is level. Net clearance and launch angle use the same scale and share the error.

**Fix:** always get distance from the ball's apparent size, and fit the whole flight in 3D. This also fixes finding 5.

**Cost:** any consistent error in measured ball size passes into speed. Reading the ball 5% too large gives about 4% too little speed. At 12 px radius, 5% is about half a pixel, so ball size needs sub-pixel edge fitting and a check against real balls. Very short flights are also noisy: 90% of results fell within -10% to +13% with 4 frames, and within about ±2% with 10.

### 3. One ball becomes several shots, and bounces are mixed in

In the real clip, one ball crossing from 5.10 s to 5.81 s produced three strokes: before the net, after the net, and after a further break. The same happened at 8.5-9.2 s. I found no de-duplication in `App.tsx`, so each stroke that passes the speed check becomes a shot. This distorts averages, counts and streaks.

Strokes also run through bounces. The first one falls, bounces and rises within its 48 samples. Spin changes at a bounce, and the solver assumes it is constant. In the two segments where I traced a bounce (from 5.10 s and 8.53 s), the spin of the first and second halves disagreed by over 100 rps, although both segments still scored about 0.7-0.8 confidence.

**Fix:**
- Split flights where vertical direction reverses sharply.
- Measure the chosen part of the flight only. Before the first bounce is closest to the racket.
- Join segments that continue the same path, and report one shot.

### 4. Very fast spin can be reported backwards, with confidence

At 240 fps, a spin of X rps looks identical to an opposite spin of 240 - X. The app uses flight curve to choose, but only considers spins up to `MAX_PLAUSIBLE_SPIN_RPS = 150`. Beyond that it never checks.

With finding 1 fixed, out of 80 simulated topspins at each rate:

| True spin | Confident but wrong, limit 150 | Confident but wrong, limit 190 |
|---|---|---|
| 140 rps | 0 | 0 |
| 150 rps | 34 | 0 |
| 160 rps | 21 | 0 |
| 170 rps | 79 | 0 |

This range matters for strong players. One study's six skilled young players reportedly averaged 117 ± 29 rps on forehand topspin [3]. Spinsight says it measures up to 150 rps and that few players exceed it [4].

**Do not simply raise the limit to 190.** At 5-7 m/s, 50-90 rps shots marked uncertain rose from about 25% to about 90%, although their values stayed correct. Instead, consider faster spins only when the flight curve clearly separates the two options, or when the ball is fast enough for such spin to be plausible.

The app's lift formula agrees with Sony's fitted coefficients [5] at moderate spin but is stronger at high spin: 25.8 against 15.1 m/s² at 17 m/s and 120 rps. This caused almost no wrong choices in simulation. Other work reports an unexpected dip in lift at low spin ratios [6], so treat curve-based decisions with care.

### 5. Cross-court speed reads low

Motion toward or away from the camera is not measured.

| Angle across the table | Today | 3D fit |
|---|---|---|
| 0° | +0.2% | +0.4% |
| 15° | -3.1% | -0.1% |
| 25° | -9.0% | 0.0% |
| 30° | -12.8% | -0.2% |

### 6. "Speed" needs a definition

A ball loses about 15-17% of its speed over 1.4 m of flight in simulation. Net Camera therefore shows a correct but lower speed than at the racket. A shot leaving at 17 m/s (61 km/h) reads about 14 m/s (51 km/h).

Choose one and label it: "speed at net" is what the camera can measure. "Speed off the racket" needs the distance to contact, which Net Camera cannot see.

### 7. Power is a formula, not a measurement

`powerScore` is 58% speed relative to 110 km/h plus 42% spin relative to 130 rps. It can only be as accurate as those inputs, and the weights are a choice.

Spinsight defines power as movement speed plus rotational speed, in km/h [7]. That is easier to explain and compare. A 14 m/s, 60 rps ball would be 50 + 27 = 77 km/h.

### 8. Confidence only covers spin

Speed has no quality indicator. Useful signals are the 3D fit error, number of frames, ball-size stability and whether a bounce was removed. Spinsight shows speed but leaves spin blank when quality is too low [8]. Finding 3's duplicate shots show why a speed check is needed too.

## Smaller improvements

- **Known dot pattern.** The solver matches dots between frames without knowing the layout. SpinDOE knows the layout, so each frame gives an absolute orientation. It reports a 2.4° mean orientation error and spins up to 175 rps at 350 fps [9]. This would help when few dots are visible, but needs the exact layout of the ball in use.
- **Lighting.** Spinsight asks for at least 300 lux, even and flicker-free, and a dark, smooth background [8][10]. The app could check for flicker and warn.
- **Focus.** Spinsight warns that iPhone focus can drift after a few minutes when set up cold [8]. The app could suggest a new setup when dot counts fall.
- **Blur as a speed check.** Blur length divided by shutter time gives an independent speed estimate. BlurBall shows blur can be measured reliably enough to aid tracking [11].

## Recommended order

| Step | Work | Addresses |
|---|---|---|
| 1 | Perspective-drawn test fixtures, so the faults fail in CI | 1, 2, 5 |
| 2 | Viewing-direction correction in the spin solver | 1 |
| 3 | Split at bounces; one shot per stroke | 3 |
| 4 | 3D flight fit using ball size, with sub-pixel ball edges | 2, 5 |
| 5 | Conditional check for spins above 150 rps | 4 |
| 6 | Speed label, speed confidence, power definition | 6, 7, 8 |
| 7 | Known dot pattern | Few visible dots |

## Checking against reality

1. **Spin:** fix a dotted ball to a motor of known speed. Test 20-150 rps, with the ball at the centre and the edge of the picture. This is the direct test of finding 1.
2. **Speed:** two light gates a measured distance apart, or a radar gun in line with the flight. Include cross-court shots and near and far sides of the table.
3. **Clips:** record close-up Net Camera clips of fast topspin, backspin and sidespin, and keep them as regression tests.

Suggested targets are 5% for speed, 5% for spin and 10° for axis on confident readings. A Spinsight forum reply claims better than ±5% [12]; its help pages that I read give no figure.

## Robot clips, 21 December

Two Whole Table clips from an iPad Pro 11-inch (3rd generation), 1920x1080 at 240 fps, about 20 s each (`2026-12-21 08.06.18.MOV`, `2026-12-21 08.11.45.MOV`). A ball robot at one end of the table fires a plain ball, without dots, across the table every 1.48 s. Each clip holds 13 shots. The iPad was handheld.

A separate, simple detector (white round blobs over the table, linked across frames) found all 26 shots and served as the reference. The app's Swift tracker was run on every frame in Docker, and each tracked stroke was passed through `analyzeNativeStroke`. The calibration assumed was a table scale of 533 px/m, from the centre line. Every real ball was larger than that scale predicts, so the app measured them by ball size.

Results:

- **Speed is repeatable.** Shot-to-shot spread was 3-5% (CV), with medians of 15.6 km/h (clip 1) and 16.6-17.0 km/h (clip 2). The reference measured 15.3 and 16.0 km/h. The same robot read about 6% faster in clip 2, where the iPad was nearer. Ball blur makes the ball look larger, which pulls the ball-size scale down. True speed is unknown.
- **One ball gave 2-4 shots.** Every flight was cut where the ball crossed the net post and the white centre line, and again at the bounce. Each piece became a shot. This confirms finding 3 on far more data.
- **Detection depends on the calibrated ball size.** With a ball radius of 8 px, clip 1 reported 0 of 13 shots and clip 2 reported 7 of 13. The real ball (17-23 px) fell outside 0.6-1.7 times the expected size, so it had to pass the stricter test (aspect at most 1.5, colourfulness at most 18). A blurred, cream ball under warm light fails that test. With 15 px, 10 of 13 and 12 of 13 were reported.
- **Clutter.** The tracker produced 117-118 strokes per clip from still objects: balls in a box on the sideboard, a white charger and the table's white edge. Hand shake makes them appear to move. The speed limits in `analyzeNativeStroke` rejected all but 2-4 per clip, which were still reported as shots.
- **Spin is noise, and it is shown.** These balls have no dots, so spin cannot be read. Yet readings ranged from 0 to 120 rps for identical robot shots, with clusters at 120, 80, 60, 48 and 40 rps. Those are 240 divided by 2, 3, 4, 5 and 6: a mark that looks the same every n frames. Confidence was 0.00-0.24, and `hasSpinReading` shows any confidence above 0.
- **Power follows the bad spin.** Identical robot shots scored from 8 to 48. Spin carries 42% of the power score.

Implications:

1. `hasSpinReading` needs a real threshold, and the app should say "spin not readable" when the ball has no dots.
2. Power should not use spin that fails that threshold.
3. Joining pieces of one flight (finding 3) matters more than it seemed; it is the common case here.
4. A still-object filter is needed: a candidate that returns to the same image position across many frames, or moves with the whole picture, is not the ball.
5. The ball size used for detection should come from the first balls seen, not only from table taps.
6. A tripod and a short shutter would cut both the clutter and the blur.

These clips give a good speed-repeatability test. They cannot check spin, and cannot check true speed without the robot's speed setting or a radar reading.

### Third clip, steadier camera

`IMG_0571.MOV` comes from an iPhone 16 Pro at 1920x1080 and 240 fps, 26.7 s long. The phone was higher and nearer, and the picture is steady. The same robot, ball and 1.48 s interval give 11 shots between 7.3 s and 22.1 s. The calibration assumed was 660 px/m, from the centre line, with the Swift tracker given a ball radius of 20 px.

- **Every shot was found, and there was no clutter.** All 24 strokes were pieces of the 11 balls. With a steady camera, the still objects no longer looked like moving balls.
- **The main flight is very repeatable.** From the net to the bounce, every ball read 14.7-15.6 km/h, a spread of about 2%. The reference read 14.1 km/h with the same spread.
- **One ball still gave about two shots.** There were 23 shots for 11 balls. Each ball split into up to three pieces: the launch near the robot (4 balls), net to bounce (11), and after the bounce (8).
- **The pieces disagree, in ways physics rules out.** After the bounce the app read 19.3-21.3 km/h, about 35% faster than just before it. A bounce can only slow the ball. The launch pieces read 20-36 km/h. In both, the ball is near the edge of the picture or partly hidden, so its size, and with it the scale, is wrong. Finding 2 predicted this. A speed check against the previous piece would catch it.
- **Spin and power are still noise.** Spin read either about 0 or about 118-120 rps for identical shots, with confidence up to 0.34. Power swung between 8 and 49 as a result.

The steady clip shows how much a tripod helps: no clutter, every shot found, and 2% speed spread. Joining the pieces of a flight and stopping spin noise from reaching the screen remain the fixes that matter most.

### Robot settings and a 3D reference

Two more clips come from the same iPhone on a steady mount: `2026-12-21 09.58.02.MOV` (41.5 s) and `2026-12-21 10.00.39.MOV` (32.2 s). Screenshots from the robot's app show its settings: speed 44 (scale 20-100), frequency 80 (1.5 s per shot), arc 10, topspin, angle 0. Spin was 51 for the first clip and 54 for the second (scale 0-60). These are the robot's own units, not km/h or rps. Clip 1 holds 12 balls, starting at 18.3 s; clip 2 holds 13, starting at 8.3 s.

**Reference method.** Four points on the table give the camera directly: the two far corners, and the centre line at the net and at the right end. The focal length came out as 1129 px from one constraint and 1150 px from another, which shows the points are consistent. The camera sat 0.37 m out from the near side, 0.86 m above the table and level with the net. Each ball's track, as found by the app's own tracker, was then fitted with a full 3D flight model: gravity, drag (C_D 0.47) and Magnus lift (Sony C_M table), solving for start position, velocity and topspin. The fit used ball position in the picture, the ball's minor radius as a soft depth cue, and the bounce where one was seen. Good fits matched the tracked ball within 1-4 px; four fits with 12-35 px error were dropped. Fitted landing points (X 1.7-2.1 m, Y 0.4-0.56 m) agree with the landing spot shown in the robot's app.

| | Clip 1 (spin 51) | Clip 2 (spin 54) |
|---|---|---|
| 3D fit, speed at the net | 18.2-19.4 km/h, median about 18.9 | 15.4-16.2 km/h, median about 16.0 |
| App speed, main piece | 17.0-18.6 km/h, median 18.0 | 15.2-16.6 km/h, median 16.0 |
| App speed, piece after bounce | 15.9-18.0 km/h | 18.9-19.8 km/h |
| App spin | 40-120 rps | 0-120 rps |
| App spin type | mostly mixed or backspin; topspin once | mixed, backspin, no-spin, sidespin; topspin once |
| App power | 22-49 | 8.6-47 |
| Shots reported | 14 for 12 balls | 19 for 13 balls |

Findings:

- **Speed is close to the 3D reference**: about 5% low in clip 1, and within about 1% in clip 2. Both methods agree that clip 2 was about 15% slower, even though the robot's speed setting did not change. Either the robot's ball speed falls as its spin setting rises, or the robot varies by that much between runs.
- **Speed after the bounce is wrong again.** In clip 2 it reads about 20% faster than the same ball before the bounce.
- **Spin type is wrong almost every time.** The robot was set to topspin, but the app said topspin for 2 of 27 shots. Spin size is noise, and power follows it.
- **Physics-based spin is not reliable yet.** The 3D fit gave a steady 8-14 rps topspin in clip 1, but in clip 2 it jumped between about 5 and about 105 rps. A 0.2 s track is too short to separate Magnus lift from drag and depth error with confidence. This method needs longer tracks, or a dotted ball to check it against.
- **Tracks stop at 48 samples.** In clip 2 the tracker picked the ball up at the robot's mouth, so its 48-sample limit ran out just past the net. The bounce went unseen, and no single piece covers the whole flight.

## Limits of this research

- Simulated pixel noise was random. Real detector errors can be systematic.
- iPhone sensor readout time at 240 fps was not found. Its effect on spin and speed is not estimated here.
- [3] and [12] come from search extracts; the pages themselves blocked access. [11] was also read only as a search extract.
- SpinDOE's abstract claims under 1% spin error, but its results text says 90% of errors are below 0.20. The paper does not explain the difference.
- Perplexity was requested but is not connected to this environment. Web search was used instead.

## Sources

1. [Event-based Gaze Control System for Spin Estimation, Sony AI](https://arxiv.org/html/2606.26780)
2. [Apple: isCameraIntrinsicMatrixDeliveryEnabled](https://developer.apple.com/documentation/avfoundation/avcaptureconnection/iscameraintrinsicmatrixdeliveryenabled)
3. [Kidokoro et al., A topspin rate exceeding 110 rps](https://revistaseug.ugr.es/index.php/IJRSS/article/view/32956)
4. [Spinsight: why the spin value is sometimes missing](https://intercom.help/spinsight/en/articles/12638742-why-is-the-spin-value-sometimes-missing)
5. [Physics Models for Sim-to-Real Transfer, Sony AI](https://arxiv.org/html/2606.28805v2)
6. [University of Electro-Communications: lift dip of table tennis balls](https://www.ru.uec.ac.jp/e-bulletin/topics/2017/fluid-mechanics-of-table-tennis-balls-discovery-of-spin-crisis.html)
7. [Spinsight: what the measurements mean](https://intercom.help/spinsight/en/articles/12638892-what-do-the-individual-measurements-spin-speed-spin-effect-power-mean)
8. [Spinsight: why the spin value is sometimes missing](https://intercom.help/spinsight/en/articles/12638742-why-is-the-spin-value-sometimes-missing)
9. [SpinDOE](https://ar5iv.labs.arxiv.org/html/2303.03879)
10. [Spinsight: technical requirements](https://intercom.help/spinsight/en/articles/12637526-what-do-i-need-to-get-started-with-spinsight-technical-requirements)
11. [BlurBall](https://arxiv.org/html/2509.18387v2)
12. [TableTennisDaily forum thread](https://www.tabletennisdaily.com/forum/goto/post?id=553236)
