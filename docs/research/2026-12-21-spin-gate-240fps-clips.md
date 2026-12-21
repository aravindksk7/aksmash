# Spin gate on new 240 fps clips, 2026-12-21

**Real strokes: passed.** Spin was readable on 52 of 56 shots (93%); the gate asks for 70% of at least 30. **The motor rig has not been done**, so the gate as a whole is still open.

## Footage

Four clips from a ball machine, filmed with ProMovie Recorder: 1080p, 240 fps, no missing frames, dark backdrop, dotted ball, camera at the net. Each clip has 14 shots. The tracker found one flight for each shot and nothing else. The files are not in the repository.

The clips are recordings, so this tests `BallTracker.swift` and the solver, not live capture in the app. The lens is not known; the figures use the app's fallback focal length, 1423 px, with the tilt worked out from the table lines (43 degrees).

| Clip | Read as | Readable | Speed, km/h | Spin, rps | Typical axis (0 top, 90 side, 180 back) |
|---|---|---|---|---|---|
| 1 | backspin | 14/14 | 21.1-21.7 | 20.8-22.4 | 185 |
| 2 | topspin | 14/14 | 18.0-18.7 | 22.6-24.5 | 6 |
| 3 | topspin | 14/14 | 18.2-20.0 | 22.6-25.3 | 8 |
| 4 | sidespin | 10/14 | 21.0-22.0 | 24.8-26.5 | 82 |

The last four shots of clip 4 are out of focus: the phone refocused while recording. All four came out as "not readable" (confidence 0.17 or less), so no wrong spin would have been shown.

## Checks

- **Spin, without the dot finder.** The whole picture of the ball was wrapped on a sphere and turned until it matched frames 1, 2, 9, 10 and 11 later. The spin rate agreed within 2.1% on all 52 shots (median difference 1.0% or less per clip). The axis agreed within 3 degrees for topspin and backspin. Both methods share the ball's position, size and the lens, so an error there would not show.
- **Size of the ball.** At 28 bounces the distance worked out from the ball's size was between 1% and 4% more than the distance worked out from the table lines, for a focal length of 1423 px; for 1300 px it was 1% to 3% less (medians 1.01 and 1.035, 0.97 and 0.99). Speed goes with this distance.
- **Lens.** Focal lengths from 1000 to 1423 px changed the median speed by about 1% and the median spin by about 3%, but moved the axis by up to 7 degrees.

## Open

- **The sidespin axis is 6 to 9 degrees from the whole-picture answer**, always by about the same amount, and the whole-picture answer fits the frames better (0.71 against 0.60). The limit is 10 degrees. Cause not known.
- Every shot is slow, 18-22 km/h and 21-27 rps. Nothing here tests fast strokes, blur at speed, or the alias rule (50-90 rps at 10 m/s or more).
- Motor rig at known spins, and live capture on the phone.
