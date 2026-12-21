# Spin gate on existing clips, 2026-12-21

**Result: not passed.** Two of five dotted shots could be read (40%). The gate asks for 70% of at least 30 shots. The motor rig and phone checks have not been done. Work went on because the failures pointed at the detector, which Task 4 replaces, and because the footage at hand could not settle the question either way.

## Footage

- One dotted-ball clip, filmed with the phone's own Camera app: 20 s at 1080p and 240 fps, with five shots that count.
- Two table-tennis robot clips with a plain ball. They check tracking and size, not spin.

The Camera app chose a shutter of roughly 1/270 s, judging by the smear. The app uses 1/2000 to 1/4000 s. Fast shots in these clips are therefore smeared about ten times more than they would be live, and the ball is over-exposed.

## Dotted shots

Focal length 1140 px at 1920 px wide; 1423 px gave the same readings within 3°, apart from shots that could not be read. "Confidence" is the solver's own; a reading needs more than 0.5.

| Shot at | Background | Before Task 4 | After Task 4 | Why it failed |
|---|---|---|---|---|
| 5.1 s | bright wall, then dark | 59 rps, 0.01 | 21 rps, 0.02 | smear; ball no brighter than the wall |
| 5.4 s | dark | 15 rps, 0.43 | 18 rps, 0.75 | |
| 8.5 s | bright wall | 80 rps, 0.01 | 50 rps, 0.02 | smear; bright wall |
| 11.6 s | bright wall, then dark | 80 rps, 0.01 | 78 rps, 0.01 | smear; bright wall |
| 15.0 s | dark | 19 rps, 0.62 | 21 rps, 0.60 | |

Both columns come from the same short pieces of the clip. An earlier run over the whole clip, with the old tracker, also read two of five. The gain is one shot that was just under the line, so it proves little. The true spin is not known, so these rows show only that a reading was possible, not that it was right.

## What Task 4 changed on real frames

- Ball position scattered less around a smooth path in the clean dotted shot at 15.0 s: 0.09 px instead of 0.16 px vertically, 0.23 px instead of 0.39 px horizontally.
- Eight frames were marked by eye. The tracker finds every clearly visible dot in seven and cannot fix the ball's edge in the eighth.
- On the robot clips, position is about as steady as before. The measured radius fell from 23.7 px to about 21.8 px, because the old box around a slanted smear is wider than the ball. In a close-up session, which uses the ball as its ruler, speeds come out about 9% higher than before.
- In front of the bright wall, positions became less steady for two of three smeared shots.

## Consequences

- **Marking jig v2 (Task 8) is not justified yet.** Shots failed because of smear and glare, not because too few dots faced the camera.
- **Still open:** at least 30 dotted shots filmed by the app itself, the motor rig at known spins, and the phone checks. Until then, the geometry has been tested only on drawn pictures.

## Speed check on the robot clips, after the 3D fit

The camera was solved again from the lines of the table in clips `09.58.02` and `10.00.39`: focal length 1103 px, tilted down 42.6° (±0.3°), 0.837 m above the table and 13 cm from the net line. When the ball bounces, its center is therefore 0.817 m below the camera, whatever size it appears.

| Ball edge | Height below camera at the bounce, clip 1 / clip 2 | Speed at the net, clip 1 / clip 2 |
|---|---|---|
| Tracker before Task 4 | 0.72 / 0.72 m | 18.8 / 15.4 km/h |
| New sub-pixel edge | 0.82 / 0.81 m | 21.6 / 17.4-17.9 km/h |
| True | 0.817 m | |

The old edge included the blur's slant, so the ball looked about 12% too big and too near. The reference speeds in `2026-12-20-measurement-accuracy.md` (18.9 and 16.0 km/h) used that same size as a depth cue, so they are about 11% too low. This is one bounce per clip with the new edge; the old edge gave the same height over 6 and 11 bounces.

Dotted clip, five short pieces: the same two shots read confidently before and after the alias rule. None of the readable shots spins at 50-90 rps at 10 m/s or more, so these clips cannot show whether the alias rule hides good readings of the most common club shots.
