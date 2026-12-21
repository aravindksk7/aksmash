// Runs the capture core (no UIKit/AVFoundation) on rendered 1080p frames.
// Usage: core-tests <fixture-output.json>. See scripts/test-swift-core.sh.
import Foundation

let W = 1920, H = 1080
let ppm = 1612.0 / 2.74
let R = ppm * 0.02
var failures = 0

func check(_ ok: Bool, _ what: String) {
    print(ok ? "  ok   \(what)" : "  FAIL \(what)")
    if !ok { failures += 1 }
}

// As sent by the app: measured on the 640x360 calibration canvas, not in camera pixels.
let calibration = TrackerCalibration(
    pixelsPerMeter: ppm / 3, tableYpx: 280, tiltAngleRad: 0, ballRadiusPx: R / 3, frameWidth: 640, isValid: true)

typealias V3 = (Double, Double, Double)
func rotate(_ v: V3, _ axis: V3, _ a: Double) -> V3 {
    let l = (axis.0 * axis.0 + axis.1 * axis.1 + axis.2 * axis.2).squareRoot()
    let k = (axis.0 / l, axis.1 / l, axis.2 / l)
    let c = cos(a), s = sin(a), d = (k.0 * v.0 + k.1 * v.1 + k.2 * v.2) * (1 - cos(a))
    return (v.0 * c + (k.1 * v.2 - k.2 * v.1) * s + k.0 * d,
            v.1 * c + (k.2 * v.0 - k.0 * v.2) * s + k.1 * d,
            v.2 * c + (k.0 * v.1 - k.1 * v.0) * s + k.2 * d)
}
let pattern: [V3] = (0..<16).map { i in
    let y = 1 - Double(i) / 15 * 2, r = max(0, 1 - y * y).squareRoot(), t = Double.pi * (3 - 5.0.squareRoot()) * Double(i)
    return rotate((cos(t) * r, y, sin(t) * r), (1, 0.4, 0.2), 1.1)
}

var noise: UInt32 = 1
let scene: [UInt8] = {
    var px = [UInt8](repeating: 30, count: W * H)
    for y in 838..<850 { for x in 154..<1766 { px[y * W + x] = 225 } }  // table edge line
    for y in 750..<759 { for x in 956..<965 { px[y * W + x] = 225 } }  // net tape
    for y in 300..<700 { for x in 100..<180 { px[y * W + x] = 235 } }  // player in a white shirt
    return px
}()

/// The lens every picture is drawn through: a phone's wide camera at 1080p.
let focal = 1400.0
let lens: [String: Any] = ["fx": focal, "fy": focal, "cx": Double(W) / 2, "cy": Double(H) / 2, "source": "calibrated"]

/// Where a ball stands, in metres (+x right, +y up, +z towards the camera), if it is seen at this pixel with this radius.
func position(x: Double, y: Double, radius: Double) -> V3 {
    let z = focal * 0.02 / radius
    return ((x - Double(W) / 2) / focal * z, -(y - Double(H) / 2) / focal * z, -z)
}

/// The point of the ball's surface a pixel shows, as a unit vector from its middle, or nil beside the ball.
func surface(_ x: Double, _ y: Double, of ball: V3) -> V3? {
    let c = (ball.0 / 0.02, ball.1 / 0.02, ball.2 / 0.02)
    var d = ((x - Double(W) / 2) / focal, -(y - Double(H) / 2) / focal, -1.0)
    let l = (d.0 * d.0 + d.1 * d.1 + 1).squareRoot()
    d = (d.0 / l, d.1 / l, d.2 / l)
    let along = d.0 * c.0 + d.1 * c.1 + d.2 * c.2
    let inside = along * along - (c.0 * c.0 + c.1 * c.1 + c.2 * c.2) + 1
    if inside < 0 { return nil }
    let t = along - inside.squareRoot()
    return (t * d.0 - c.0, t * d.1 - c.1, t * d.2 - c.2)
}

/// Conditions a hall adds to the ideal picture.
var gain = 1.0  // under-exposure
var grain = 0.0  // sensor noise, as a uniform +/- spread
var size = 1.0  // ball nearer to the camera than the table
var sleeve: ((Double) -> (x: Double, y: Double))?  // a bright, long shape moving at the same time
var clock = 0.0

func frame(ball: (x: Double, y: Double)?, spinAxis: V3 = (0, 0, -1), angle: Double = 0, dots: Bool = true) -> [UInt8] {
    let R = R * size
    var px = scene
    if let at = sleeve?(clock) {
        for y in max(0, Int(at.y) - 60)..<min(H, Int(at.y) + 60) { for x in max(0, Int(at.x) - 20)..<min(W, Int(at.x) + 20) { px[y * W + x] = 225 } }
    }
    guard let b = ball, b.x > 0 else { return exposed(px) }
    let marks = dots ? pattern.map { rotate($0, spinAxis, angle) } : []
    let at = position(x: b.x, y: b.y, radius: R)
    // Towards the edge of the picture a lens stretches the ball outwards.
    let reach = R * 1.3 + 2
    for y in max(0, Int(b.y - reach))...min(H - 1, Int(b.y + reach)) {
        for x in max(0, Int(b.x - reach))...min(W - 1, Int(b.x + reach)) {
            guard let p = surface(Double(x), Double(y), of: at) else { continue }
            noise = noise &* 1664525 &+ 1013904223
            var v = 205 + 40 * max(0, p.2) + Double((noise >> 16) % 9) - 4
            for q in marks where p.0 * q.0 + p.1 * q.1 + p.2 * q.2 > cos(0.21) { v = 25 }
            px[y * W + x] = UInt8(max(0, min(255, v)))
        }
    }
    return exposed(px)
}

func exposed(_ px: [UInt8]) -> [UInt8] {
    if gain == 1 && grain == 0 { return px }
    return px.map { v in
        noise = noise &* 1664525 &+ 1013904223
        let n = (Double((noise >> 16) % 1000) / 500 - 1) * grain
        return UInt8(max(0, min(255, Double(v) * gain + n)))
    }
}

func feed(_ t: BallTracker, _ px: [UInt8], _ i: Int) -> [BallSample]? {
    px.withUnsafeBufferPointer {
        t.process(luma: $0.baseAddress!, width: W, height: H, bytesPerRow: W, timestampMs: Double(i) * 1000 / 240)
    }
}

func makeTracker(dots: Bool = true) -> BallTracker {
    let t = BallTracker()
    t.calibration = calibration
    t.tracksDots = dots
    for i in 0..<10 { _ = feed(t, frame(ball: nil), i) }
    return t
}

/// Empty frames after a flight: a finished flight is held for 150 ms (36 frames) in case it goes on.
let tail = 40

/// Plays one flight followed by empty frames and returns every stroke the tracker reported.
func fly(_ t: BallTracker, from i0: Int = 10, frames: Int, dots: Bool = true, spinAxis: V3 = (0, 0, -1), rps: Double = 0,
         path: (Double) -> (x: Double, y: Double)) -> [[BallSample]] {
    var out: [[BallSample]] = []
    for f in 0..<(frames + tail) {
        let s = Double(f) / 240
        clock = s
        let px = f < frames ? frame(ball: path(s), spinAxis: spinAxis, angle: 2 * .pi * rps * s, dots: dots) : frame(ball: nil)
        if let stroke = feed(t, px, i0 + f) { out.append(stroke) }
    }
    return out
}

/// `push` is what the air does to the ball at this speed and spin, along the flight and upwards, in m/s²: the
/// output of aeroAcceleration in src/core/aerodynamics.ts. The speed is the one half-way, as the ball slows down.
struct Case { let name: String; let speedMs: Double; let rps: Double; let axis: V3; let axisDeg: Double; let push: (x: Double, y: Double) }
var fixture: [[String: Any]] = []
for c in [
    Case(name: "topspin", speedMs: 20, rps: 65, axis: (0, 0, -1), axisDeg: 0, push: (-52.9, -22.9)),
    Case(name: "topspin", speedMs: 24, rps: 100, axis: (0, 0, -1), axisDeg: 0, push: (-80.5, -20.1)),
    Case(name: "backspin", speedMs: 12, rps: 50, axis: (0, 0, 1), axisDeg: 180, push: (-20.3, 10.5)),
    Case(name: "sidespin", speedMs: 10, rps: 30, axis: (0, 1, 0), axisDeg: 90, push: (-13.4, 0)),
] {
    print("\(c.name) \(c.rps) rps at \(c.speedMs) m/s")
    // Over the net, the middle of the picture, half-way through its 16 frames.
    let path = { (s: Double) -> (x: Double, y: Double) in
        let t = s - 7.5 / 240
        return (960 + (c.speedMs * t + 0.5 * c.push.x * t * t) * ppm, 480 + 0.5 * (9.81 - c.push.y) * t * t * ppm)
    }
    let strokes = fly(makeTracker(), frames: 16, spinAxis: c.axis, rps: c.rps, path: path)
    check(strokes.count == 1, "reports exactly one stroke (got \(strokes.count))")
    guard let s = strokes.first else { continue }
    check(s.count >= 15, "tracks nearly every frame (\(s.count)/16)")
    let worst = s.map { p -> Double in let q = path((p.timestampMs * 240 / 1000 - 10) / 240); return hypot(p.xPx - q.x, p.yPx - q.y) }.max()!
    check(worst < 1, "center within 1 px (worst \(worst))")
    check(s.allSatisfy { $0.dots.count >= 2 }, "sees dots in every frame")
    fixture.append([
        "name": c.name, "speedKmh": c.speedMs * 3.6, "spinRps": c.rps, "spinAxisDeg": c.axisDeg,
        "stroke": ["samples": s.map { $0.dictionary }, "frameWidth": W, "frameHeight": H, "fps": 240,
                   "intrinsics": lens, "gravity": [0, -1, 0]],
    ])
}

print("segmentation")
check(fly(makeTracker(), frames: 60) { _ in (900, 400) }.isEmpty, "ignores a ball that is not moving")
let slow = fly(makeTracker(), frames: 110) { (300 + 5 * $0 * ppm, 400) }
check(slow.count == 1, "reports a slow ball once (got \(slow.count))")
check((slow.first?.count ?? 0) >= 100, "keeps the whole flight, not only its first frames (got \(slow.map { $0.count }))")
// Behind the net tape or on a white line the ball cannot be seen for a few frames; it is still one flight.
let hiddenTracker = makeTracker()
var hidden: [[BallSample]] = []
for f in 0..<(50 + tail) {
    let s = Double(f) / 240
    clock = s
    let seen = f < 50 && !(20..<28).contains(f)
    let px = seen ? frame(ball: (300 + 10 * s * ppm, 400), angle: 2 * .pi * 40 * s) : frame(ball: nil)
    if let stroke = feed(hiddenTracker, px, 10 + f) { hidden.append(stroke) }
}
check(hidden.count == 1 && hidden[0].count >= 40, "follows a ball hidden for 8 frames as one flight (got \(hidden.map { $0.count }))")
/// Plays a scripted scene and returns each stroke with the frame it was reported in.
func play(_ frames: Int, _ ball: (Int) -> (x: Double, y: Double)?) -> [(frame: Int, samples: [BallSample])] {
    let t = makeTracker()
    var out: [(frame: Int, samples: [BallSample])] = []
    for f in 0..<frames {
        clock = Double(f) / 240
        let px = frame(ball: ball(f), angle: 2 * .pi * 40 * clock)
        if let stroke = feed(t, px, 10 + f) { out.append((f, stroke)) }
    }
    return out
}
// Lost for longer than a flight is followed: two pieces, the second one long. The first must wait for it,
// or the app would measure it alone.
let pieces = play(120 + tail) { f in
    if (25..<45).contains(f) || f >= 120 { return nil }
    let metres = 5.5 * Double(f) / 240
    return (200 + metres * ppm, 400)
}
check(pieces.count == 2, "gives a flight lost for 20 frames as two pieces (got \(pieces.map { $0.samples.count }))")
let wait = pieces.count == 2 ? pieces[1].frame - pieces[0].frame : 999
check(wait <= 2 && pieces[0].samples[0].timestampMs < pieces[1].samples[0].timestampMs,
      "hands both pieces over together, in order (at frames \(pieces.map { $0.frame }))")
// The next ball must not hold up the one before it.
let two = play(150 + tail) { f in
    let out = 15 * Double(f) / 240, back = 6 * Double(f - 45) / 240
    if f < 25 { return (300 + out * ppm, 400) }
    if f < 45 || f >= 150 { return nil }
    return (1700 - back * ppm, 400)
}
check(two.count == 2 && two[0].frame < 70, "a ball coming back does not delay the shot before it (at frames \(two.map { $0.frame }))")
// Drops at the net and rolls on in view: the shot comes at once, without the rolling.
let rolling = play(200) { f in
    let flown = Double(min(f, 30)) / 240, rolled = Double(max(0, f - 30)) / 240
    let metres = 15 * flown + 0.4 * rolled
    let fallen = 0.5 * 9.81 * flown * flown
    return (300 + metres * ppm, 400 + fallen * ppm)
}
check(rolling.count == 1, "reports a ball that ends up rolling once (got \(rolling.map { $0.samples.count }))")
let rolledAt = rolling.first?.frame ?? 999, kept = rolling.first?.samples.count ?? 0
check(rolledAt < 110 && kept > 20 && kept <= 40,
      "reports it soon and without the rolling (frame \(rolling.map { $0.frame }), \(rolling.map { $0.samples.count }) samples)")
let rally = fly(makeTracker(), frames: 40) { s in (s < 20.0 / 240 ? 500 + 15 * s * ppm : 500 + 15 * (40.0 / 240 - s) * ppm, 400) }
check(rally.count == 2, "splits a return hit into its own stroke (got \(rally.count))")
let plain = fly(makeTracker(dots: false), frames: 16, dots: false) { (500 + 20 * $0 * ppm, 480) }
check(plain.count == 1 && plain[0].allSatisfy { $0.dots.isEmpty }, "tracks plain balls for speed only")
let crossing = fly(makeTracker(), frames: 16) { (100 + 20 * $0 * ppm, 480) }
check(crossing.count == 1, "picks up a ball leaving a bright player (got \(crossing.count))")
// A person or clutter crossing the picture shows no round markings. In dotted mode that is the tell
// that it is not the ball, so a flight the dot finder never sees dots on is dropped, not called out.
let dotless = fly(makeTracker(dots: true), frames: 16, dots: false) { (500 + 20 * $0 * ppm, 480) }
check(dotless.isEmpty, "a moving shape with no dots is not the ball in dotted mode (got \(dotless.count))")

print("real halls")
let straight = { (s: Double) in (x: 500 + 15 * s * ppm, y: 480.0) }
gain = 0.4; grain = 10
let dim = fly(makeTracker(), frames: 16, rps: 50, path: straight)
check(dim.count == 1 && dim[0].count >= 14, "tracks a ball in a dim, grainy picture (got \(dim.map { $0.count }))")
check(fly(makeTracker(), frames: 60) { _ in (-500, -500) }.isEmpty, "grain alone is not a ball")
gain = 1; grain = 0; size = 2.5
let near = fly(makeTracker(), frames: 16, rps: 50) { (300 + 15 * $0 * ppm * 2.5, 480) }
check(near.count == 1 && near[0].count >= 14, "tracks a ball nearer than the table (got \(near.map { $0.count }))")
check(near.first?.allSatisfy { abs($0.minorRadiusPx / (R * 2.5) - 1) < 0.06 } ?? false, "measures its true size")
size = 1
sleeve = { (x: 1500 - 3 * $0 * ppm, y: 420) }
let shared = fly(makeTracker(), frames: 16, rps: 50, path: straight)
check(shared.count == 1 && shared[0].count >= 14, "follows the ball while a sleeve moves (got \(shared.map { $0.count }))")
check(fly(makeTracker(), frames: 40) { _ in (-500, -500) }.isEmpty, "a moving sleeve is not a ball")
sleeve = nil
// A hand, sleeve or racquet edge can be as big and bright as the ball, with folds dark enough to pass for
// dots. It has no clean round outline, and changes shape as it moves.
func rag(_ i: Int, _ x: Double, _ y: Double) -> [UInt8] {
    var px = scene
    for py in Int(y - 2 * R)...Int(y + 2 * R) {
        for x1 in Int(x - 2 * R)...Int(x + 2 * R) {
            let dx = Double(x1) - x, dy = Double(py) - y, turn = atan2(dy, dx)
            let edge = R * (1.05 + 0.3 * sin(3 * turn + Double(i) * 0.4) + 0.12 * sin(7 * turn - Double(i)))
            if hypot(dx, dy) < edge { px[py * W + x1] = abs(dx + dy / 2) < 2 ? 40 : 200 }
        }
    }
    return px
}
let waved = makeTracker()
let waves = (0..<(60 + tail)).compactMap { i in feed(waved, i < 60 ? rag(i, 400 + 12 * Double(i), 420) : scene, 10 + i) }
check(waves.isEmpty, "a hand or racquet with folds in it is not a ball (got \(waves.map { $0.count }))")
let skin = [UInt8](repeating: 0, count: W * H / 2).enumerated().map { $0.offset % 2 == 0 ? UInt8(105) : UInt8(155) }
let white = [UInt8](repeating: 128, count: W * H / 2)
func flyTinted(_ chroma: [UInt8]) -> Int {
    size = 2.5
    defer { size = 1 }
    // Plain-ball mode: colour is the only tell, since there are no dots to judge by.
    let t = makeTracker(dots: false)
    return (0..<(16 + tail)).filter { f in
        let px = f < 16 ? frame(ball: (300 + 8 * Double(f) / 240 * ppm * 2.5, 480), dots: false) : frame(ball: nil)
        return px.withUnsafeBufferPointer { l in chroma.withUnsafeBufferPointer { c in
            t.process(luma: l.baseAddress!, width: W, height: H, bytesPerRow: W, timestampMs: Double(10 + f) * 1000 / 240,
                      chroma: c.baseAddress!, chromaBytesPerRow: W) != nil } }
    }.count
}
check(flyTinted(skin) == 0, "a round, skin-coloured fist is not a ball")
check(flyTinted(white) == 1, "the same shape in white is")

print("net camera")
// The phone is about 75 cm from the ball and looks down at it.
let nearR = 36.0, nearPpm = nearR / 0.02, pitch = 35 * Double.pi / 180
let netScene: [UInt8] = {
    var px = [UInt8](repeating: 55, count: W * H)
    for y in 0..<H { for x in 955..<962 { px[y * W + x] = 200 } }  // the table's white centre line
    for y in 120..<150 { for x in 0..<W { px[y * W + x] = 215 } }  // net tape
    return px
}()

/// Averages instants across the shutter time, as a sensor does, with the underside of the ball in shade.
/// `dot` is the angle a dot's radius spans, `glare` over-exposes the ball, and `hidden` marks pixels in front of it.
func netFrame(at s: Double, shutter: Double, axis: V3, rps: Double, scene: [UInt8] = netScene, dot: Double = 0.0875,
              glare: Double = 1, hidden: ((Int, Int) -> Bool)? = nil, path: (Double) -> V3) -> [UInt8] {
    var px = scene
    let steps = 6
    let mid = path(s)
    let reach = Int(-focal * 0.02 / mid.2 * 1.3) + 30
    let x0 = Int(Double(W) / 2 - focal * mid.0 / mid.2) - reach, y0 = Int(Double(H) / 2 + focal * mid.1 / mid.2) - reach
    guard x0 < W, x0 + 2 * reach > 0, y0 >= 0, y0 + 2 * reach < H else { return px }
    var light = [Double](repeating: 0, count: 4 * reach * reach)
    func toLight(_ v: Double) -> Double { return pow(v / 255, 2.2) }
    for k in 0..<steps {
        let t = s + (Double(k) / Double(steps - 1) - 0.5) / shutter
        let b = path(t)
        let marks = pattern.map { rotate($0, axis, 2 * .pi * rps * t) }
        for j in 0..<(2 * reach) {
            for i in 0..<(2 * reach) {
                let x = x0 + i, y = y0 + j
                var luma = x >= 0 && x < W ? Double(scene[y * W + x]) : 55
                var amount = toLight(luma)
                if hidden?(x, y) != true, let p = surface(Double(x), Double(y), of: b) {
                    luma = glare * (150 + 75 * max(0, 0.8 * p.1 + 0.6 * p.2))  // lit from above
                    for q in marks where p.0 * q.0 + p.1 * q.1 + p.2 * q.2 > cos(dot) { luma = 40 }  // 3.5 mm dots, unless told otherwise
                    amount = toLight(luma)
                }
                light[j * 2 * reach + i] += amount / Double(steps)
            }
        }
    }
    for j in 0..<(2 * reach) { for i in 0..<(2 * reach) where x0 + i >= 0 && x0 + i < W {
        noise = noise &* 1664525 &+ 1013904223
        let v = 255 * pow(light[j * 2 * reach + i], 1 / 2.2) + Double((noise >> 16) % 11) - 5
        px[(y0 + j) * W + x0 + i] = UInt8(max(0, min(255, v)))
    } }
    return px
}

let resting = netFrame(at: 0, shutter: 4000, axis: (0, 0, -1), rps: 0) { _ in position(x: 1010, y: 560, radius: nearR) }
let found = resting.withUnsafeBufferPointer {
    BallTracker.findRestingBall(luma: $0.baseAddress!, width: W, height: H, bytesPerRow: W)
}
check(found != nil, "finds the ball resting on the table")
if let f = found {
    check(hypot(f.xPx - 1010, f.yPx - 560) < 1.5 && abs(f.radiusPx / nearR - 1) < 0.04, "measures it (\(f.xPx), \(f.yPx), r \(f.radiusPx))")
    check(f.dots.count >= 4, "sees its dots (\(f.dots.count))")
}
check(netScene.withUnsafeBufferPointer {
    BallTracker.findRestingBall(luma: $0.baseAddress!, width: W, height: H, bytesPerRow: W)
} == nil, "does not mistake the net or a line for a ball")

// Across the table the ball is only a few pixels wide; it must be found, so the app can say it is too far.
for r in [6.0, 7.0, 8.0, 9.0] {
    size = r / R
    let distant = frame(ball: (1000, 540), dots: false)
    size = 1
    let small = distant.withUnsafeBufferPointer { BallTracker.findRestingBall(luma: $0.baseAddress!, width: W, height: H, bytesPerRow: W) }
    check(abs((small?.radiusPx ?? 0) - r) < 1, "finds a ball \(r) px in radius (\(small?.radiusPx ?? 0))")
}

var netFixture: [[String: Any]] = []
for c in [
    Case(name: "topspin", speedMs: 12, rps: 60, axis: (0, 0, -1), axisDeg: 0, push: (-21.2, -10.1)),
    Case(name: "topspin", speedMs: 18, rps: 100, axis: (0, 0, -1), axisDeg: 0, push: (-38.8, -15.1)),
    Case(name: "backspin", speedMs: 8, rps: 45, axis: (0, 0, 1), axisDeg: 180, push: (-9.6, 5.1)),
    Case(name: "sidespin", speedMs: 8, rps: 35, axis: (0, 1, 0), axisDeg: 90, push: (-9.2, 0)),
    Case(name: "no-spin", speedMs: 25, rps: 3, axis: (0, 0, -1), axisDeg: 0, push: (-82.0, -2.5)),
] {
    print("net \(c.name) \(c.rps) rps at \(c.speedMs) m/s")
    let t = BallTracker()
    t.calibration = TrackerCalibration(pixelsPerMeter: nearPpm / 3, tableYpx: 200, tiltAngleRad: 0, ballRadiusPx: nearR / 3, frameWidth: 640, isValid: true)
    for i in 0..<10 { _ = feed(t, netScene, i) }
    // World axes as seen by a camera that looks down by `pitch`.
    let axis: V3 = (c.axis.0, c.axis.1 * cos(pitch) - c.axis.2 * sin(pitch), c.axis.1 * sin(pitch) + c.axis.2 * cos(pitch))
    let start = position(x: -60, y: 420, radius: nearR)
    let n = Int(Double(W + 120) / (c.speedMs * nearPpm) * 240)
    let half = Double(n) / 480
    let path = { (s: Double) -> V3 in
        // It falls straight down, which a camera looking down sees as down and away.
        let t = s - half
        let fallen = 0.5 * (9.81 - c.push.y) * (half * half + t * t)
        return (start.0 + c.speedMs * s + 0.5 * c.push.x * t * t, start.1 - fallen * cos(pitch), start.2 - fallen * sin(pitch))
    }
    var strokes: [[BallSample]] = []
    for f in 0..<(n + tail) {
        if let s = feed(t, netFrame(at: Double(f) / 240, shutter: 4000, axis: axis, rps: c.rps, path: path), 10 + f) { strokes.append(s) }
    }
    check(strokes.count == 1, "reports exactly one stroke (got \(strokes.map { $0.count }) of \(n) frames)")
    guard let s = strokes.first else { continue }
    let size = s.map { $0.minorRadiusPx }.sorted()[s.count / 2]
    check(abs(size / nearR - 1) < 0.03, "blur does not change its size (\(s.map { ($0.minorRadiusPx * 10).rounded() / 10 }))")
    check(s.allSatisfy { $0.dots.count >= 1 }, "sees dots in every frame (\(s.map { $0.dots.count }))")
    netFixture.append([
        "name": c.name, "speedKmh": c.speedMs * 3.6, "spinRps": c.rps, "spinAxisDeg": c.axisDeg,
        "stroke": ["samples": s.map { $0.dictionary }, "frameWidth": W, "frameHeight": H, "fps": 240,
                   "intrinsics": lens, "gravity": [0, -cos(pitch), -sin(pitch)]],
    ])
}
if CommandLine.arguments.count > 1 && failures == 0 {
    let setup: [String: Any] = ["xPx": 1010 / 3.0, "yPx": 560 / 3.0, "radiusPx": nearR / 3, "pitchRad": pitch]
    let data = try! JSONSerialization.data(withJSONObject: ["setup": setup, "strokes": netFixture] as [String: Any], options: [.sortedKeys])
    try! data.write(to: URL(fileURLWithPath: CommandLine.arguments[1].replacingOccurrences(of: "swift-strokes", with: "swift-net-strokes")))
}

print("ball edges and dots")
/// Flies a ball and gives each sample with the radius and dots it should have measured.
func measure(_ name: String, radius: Double, frames: Int, rps: Double = 40, shutter: Double = 2000, scene: [UInt8] = netScene, dot: Double = 0.0875,
             glare: Double = 1, hidden: ((Int, Int) -> Bool)? = nil, path: @escaping (Double) -> (x: Double, y: Double))
    -> [(sample: BallSample, center: (x: Double, y: Double), dots: [(x: Double, y: Double)])] {
    let t = BallTracker()
    t.calibration = TrackerCalibration(pixelsPerMeter: radius / 0.06, tableYpx: 200, tiltAngleRad: 0, ballRadiusPx: radius / 3, frameWidth: 640, isValid: true)
    for i in 0..<10 { _ = feed(t, scene, i) }
    let at = { (s: Double) -> V3 in let p = path(s); return position(x: p.x, y: p.y, radius: radius) }
    var stroke: [BallSample] = []
    for f in 0..<(frames + tail) {
        let px = f < frames ? netFrame(at: Double(f) / 240, shutter: shutter, axis: (0, 0, -1), rps: rps, scene: scene, dot: dot, glare: glare, hidden: hidden, path: at) : scene
        if let s = feed(t, px, 10 + f), s.count > stroke.count { stroke = s }
    }
    check(stroke.count >= frames - 2, "\(name): follows the ball (\(stroke.count) of \(frames) frames)")
    return stroke.map { sample in
        let s = sample.timestampMs / 1000 - 10.0 / 240, c = at(s)
        let toCamera = (c.0 * c.0 + c.1 * c.1 + c.2 * c.2).squareRoot()
        let dots = pattern.map { rotate($0, (0, 0, -1), 2 * .pi * rps * s) }
            .filter { -($0.0 * c.0 + $0.1 * c.1 + $0.2 * c.2) / toCamera > 0.1 }
            .map { d -> (x: Double, y: Double) in
                let q = (c.0 + 0.02 * d.0, c.1 + 0.02 * d.1, c.2 + 0.02 * d.2)
                return (Double(W) / 2 - focal * q.0 / q.2, Double(H) / 2 + focal * q.1 / q.2)
            }
        return (sample, path(s), dots)
    }
}
/// The largest radius error, as a share of the true radius, leaving out the one worst frame.
func radiusError(_ seen: [(sample: BallSample, center: (x: Double, y: Double), dots: [(x: Double, y: Double)])], _ radius: Double) -> Double {
    let errors = seen.map { abs($0.sample.minorRadiusPx / radius - 1) }.sorted()
    return errors.count > 1 ? errors[errors.count - 2] : 1
}
func percent(_ v: Double) -> String { return String(format: "%.1f%%", v * 100) }

// 8 m/s along the diagonal. The six instants drawn, 1.4 px apart, make a smear of 8.6 px.
let slant = 8 * 1800 / 2.0.squareRoot()
let diagonal = measure("diagonal", radius: 36, frames: 16) { (500 + slant * $0, 200 + slant * $0) }
check(radiusError(diagonal, 36) < 0.015, "diagonal: radius within 1.5% (\(percent(radiusError(diagonal, 36))))")
check(diagonal.allSatisfy { hypot($0.sample.xPx - $0.center.x, $0.sample.yPx - $0.center.y) < 1 }, "diagonal: center within 1 px, the white line it crosses included")
check(diagonal.dropFirst().allSatisfy { abs(($0.sample.blurLengthPx ?? 0) - 8.6) < 2.5 }, "diagonal: measures the smear (\(diagonal.map { ($0.sample.blurLengthPx ?? -1).rounded() }))")
check(diagonal.allSatisfy { $0.sample.dots.count >= 3 }, "diagonal: finds dots (\(diagonal.map { $0.sample.dots.count }))")

for r in [11.0, 14.0] {
    // Across the table: 12 m/s, with the bigger dots of the marking jig.
    let far = measure("radius \(Int(r))", radius: r, frames: 20, dot: 0.15) { (400 + 12 * r / 0.02 * $0, 400 + 40 * $0) }
    check(radiusError(far, r) < 0.03, "radius \(Int(r)): within 3% (\(percent(radiusError(far, r))))")
    let right = far.map { f in f.sample.dots.filter { d in f.dots.contains { hypot($0.x - d.x, $0.y - d.y) < 0.12 * r + 0.5 } }.count }
    let wrong = zip(far, right).map { $0.sample.dots.count - $1 }
    check(right.allSatisfy { $0 >= 3 }, "radius \(Int(r)): finds at least 3 dots in each frame (\(right))")
    check(wrong.allSatisfy { $0 <= 1 }, "radius \(Int(r)): and no more than one false one (\(wrong))")
}

// Its top touches the net tape, which ends at row 150.
let grazing = measure("net tape", radius: 36, frames: 14) { (300 + 8 * 1800 * $0, 182) }
check(radiusError(grazing, 36) < 0.03, "net tape: radius within 3% (\(percent(radiusError(grazing, 36))))")

// A pale wall behind an over-exposed ball leaves little contrast. Cutting at a fixed step above the wall finds
// only the brightest middle of the ball.
let wall = [UInt8](repeating: 205, count: W * H)
let pale = measure("pale wall", radius: 16, frames: 20, shutter: 1000, scene: wall, dot: 0.13, glare: 1.5) { (400 + 5 * 800 * $0, 400 + 300 * $0) }
check(radiusError(pale, 16) < 0.04, "pale wall: radius within 4% (\(percent(radiusError(pale, 16))))")
check(pale.allSatisfy { $0.sample.dots.count >= 2 }, "pale wall: finds dots (\(pale.map { $0.sample.dots.count }))")

// Over-exposed: the sensor clips at white, so the ball gives more light than its picture shows, and half of
// what the picture shows lies well inside its edge.
let clipped = measure("over-exposed", radius: 16, frames: 20, shutter: 1000, dot: 0.13, glare: 1.8) { (400 + 5 * 800 * $0, 400 + 300 * $0) }
check(radiusError(clipped, 16) < 0.05, "over-exposed: radius within 5% (\(percent(radiusError(clipped, 16))))")
check(clipped.allSatisfy { $0.sample.dots.count >= 2 }, "over-exposed: finds dots (\(clipped.map { $0.sample.dots.count }))")

// Half-way along, the lower third goes behind the net: its size cannot be measured properly, and the sample says so.
let covered = measure("half hidden", radius: 36, frames: 14, hidden: { x, y in y > 412 && x > 700 }) { (300 + 8 * 1800 * $0, 400) }
check(covered.filter { $0.sample.xPx > 740 }.allSatisfy { !$0.sample.sharp }, "half hidden: marks its size as unsure")
check(diagonal.dropFirst().allSatisfy { $0.sample.sharp }, "diagonal: is sure of its size")

// Real frames, with the dots marked by eye.
var withoutEdge = 0, measured: [[String: Any]] = []
let crops = try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: "tests/fixtures/real-ball-crops.json"))) as! [String: Any]
for (i, frame) in (crops["frames"] as! [[String: Any]]).enumerated() {
    let side = crops["size"] as! Int, pixels = [UInt8](Data(base64Encoded: frame["luma"] as! String)!)
    let marked = frame["dots"] as! [[Double]], rim = frame["rimDots"] as! [[Double]]
    pixels.withUnsafeBufferPointer {
        let image = Luma(base: $0.baseAddress!, width: side, height: side, bytesPerRow: side, chroma: nil, chromaBytesPerRow: 0)
        guard let ball = BallMeasure.edge(image, x: 32, y: 32, radius: 15, heading: (1, 0)) else { withoutEdge += 1; measured.append([:]); return }
        let dots = BallMeasure.dots(image, x: ball.x, y: ball.y, radius: ball.radius, blurLength: ball.blurLength, heading: (1, 0))
        measured.append(["x": ball.x, "y": ball.y, "radius": ball.radius, "dots": dots.map { [$0.x, $0.y] }])
        let missed = marked.filter { m in !dots.contains { hypot($0.x - m[0], $0.y - m[1]) < 1.8 } }
        let extra = dots.filter { d in !(marked + rim).contains { hypot(d.x - $0[0], d.y - $0[1]) < 3 } }
        check(ball.radius > 14 && ball.radius < 17, "real ball \(i): radius \(ball.radius)")
        check(missed.isEmpty, "real ball \(i): finds the marked dots (missed \(missed))")
        check(extra.count <= 1, "real ball \(i): and no others (\(extra))")
    }
}
check(withoutEdge <= 1, "real balls: finds the edge of all but one (\(withoutEdge))")
if CommandLine.arguments.count > 1 && failures == 0 {
    // The TypeScript twin of BallMeasure has to give the same answers.
    let data = try! JSONSerialization.data(withJSONObject: measured, options: [.sortedKeys])
    try! data.write(to: URL(fileURLWithPath: CommandLine.arguments[1].replacingOccurrences(of: "swift-strokes", with: "swift-ball-crops")))
}

print("camera data")
func near(_ a: [Double], _ b: [Double]) -> Bool { return zip(a, b).allSatisfy { abs($0 - $1) < 0.01 } }
// CoreMotion measures along the phone: x to its right side and y to its top, held upright, z out of the screen.
let s20 = sin(20 * Double.pi / 180), c20 = cos(20 * Double.pi / 180)
for (name, hold, level, down, rolled) in [
    ("landscape right", PictureOrientation.landscapeRight, (-1.0, 0.0, 0.0), (-c20, 0.0, -s20), (-c20, -s20, 0.0)),
    ("landscape left", .landscapeLeft, (1.0, 0.0, 0.0), (c20, 0.0, -s20), (c20, s20, 0.0)),
    ("portrait", .portrait, (0.0, -1.0, 0.0), (0.0, -c20, -s20), (s20, -c20, 0.0)),
    ("upside down", .portraitUpsideDown, (0.0, 1.0, 0.0), (0.0, c20, -s20), (-s20, c20, 0.0)),
] {
    check(near(gravityInPicture(level, hold), [0, -1, 0]), "\(name): level")
    check(near(gravityInPicture(down, hold), [0, -c20, -s20]), "\(name): looking 20 degrees down")
    check(near(gravityInPicture(rolled, hold), [s20, -c20, 0]), "\(name): rolled 20 degrees clockwise")
}
let wide = 1423.0
let good = LensIntrinsics.trusted((1450, 1450, 965, 535), width: 1920, height: 1080, fovFocal: wide)
check(good.source == "calibrated" && good.fx == 1450 && good.cy == 535, "uses the lens data the camera gives")
for (what, matrix) in [
    ("no lens data", nil), ("a focal length for another picture size", (3000.0, 3000.0, 960.0, 540.0)),
    ("a centre for a turned picture", (1450.0, 1450.0, 540.0, 960.0)), ("nonsense", (Double.nan, 0.0, 0.0, 0.0)),
] as [(String, (Double, Double, Double, Double)?)] {
    let k = LensIntrinsics.trusted(matrix, width: 1920, height: 1080, fovFocal: wide)
    check(k.source == "fov" && k.fx == wide && k.fy == wide && k.cx == 960 && k.cy == 540, "falls back to the field of view for \(what)")
}

print("flicker")
/// 24 pictures of 16 bands under a lamp that swings by `swing` peak to peak, read out from top to bottom.
func lamp(hz: Double, swing: Double, phase: Double, fps: Double = 240) -> Bool? {
    var meter = FlickerMeter()
    var result: Bool?
    for i in 0..<24 {
        let bands = (0..<16).map { (b: Int) -> Double in
            let time = Double(i) / fps + Double(b) / 16 * 0.0035
            let wave = sin(2 * Double.pi * hz * time + phase)
            return 100 * (1 + swing / 2 * wave)
        }
        result = meter.add(bands, fps: fps) ?? result
    }
    return result
}
for phase in stride(from: 0.0, to: 6.2, by: 0.7) {
    check(lamp(hz: 100, swing: 0.3, phase: phase) == true, "sees 50 Hz mains flicker, phase \(phase)")
    check(lamp(hz: 120, swing: 0.3, phase: phase) == true, "sees 60 Hz mains flicker, phase \(phase)")
}
check(lamp(hz: 100, swing: 0.05, phase: 1) == false, "a slight swing is not worth a warning")
check(lamp(hz: 2, swing: 0.6, phase: 1) == false, "someone walking past is not flicker")
check(lamp(hz: 100, swing: 0.3, phase: 1, fps: 120) == nil, "does not judge below 240 fps")

print("performance")
let t = makeTracker()
let busy = (0..<10).map { frame(ball: (500 + Double($0) * 40, 480), angle: Double($0)) }
let t0 = Date()
for i in 0..<240 { _ = feed(t, busy[i % 10], 100 + i) }
print(String(format: "  %.2f ms per frame (budget 4.17 ms at 240 fps)", Date().timeIntervalSince(t0) * 1000 / 240))

/// Someone close by in a patterned shirt: many large bright outlines, all moving.
func crowd(_ i: Int, ball: (x: Double, y: Double)?) -> [UInt8] {
    var px = frame(ball: ball, angle: Double(i) * 0.6)
    for k in 0..<50 {
        let x = 10 + (k % 17) * 111 + (i * 7) % 60, y = [20, 140, 620][k / 17] + (i * 5) % 40, side = 80 + k % 20
        for a in 0..<side { for b in 0..<4 {
            px[(y + b) * W + x + a] = 200
            px[(y + side - b) * W + x + a] = 200
            px[(y + a) * W + x + b] = 200
            px[(y + a) * W + x + side - b] = 200
        } }
    }
    return px
}
let shirts = (0..<40).map { crowd($0, ball: (300 + Double($0) * 30, 480)) }
let past = makeTracker()
var seenPast: [[BallSample]] = []
let t1 = Date()
for i in 0..<40 { if let stroke = feed(past, shirts[i], 10 + i) { seenPast.append(stroke) } }
let crowdMs = Date().timeIntervalSince(t1) * 1000 / 40
for i in 0..<tail { if let stroke = feed(past, scene, 50 + i) { seenPast.append(stroke) } }
print(String(format: "  %.2f ms per frame with someone close by", crowdMs))
// Half the budget: a phone also has the picture to receive and the app to run.
check(crowdMs < 2.08, "keeps up with 240 fps with someone close by")
check(seenPast.count == 1 && seenPast[0].count >= 36, "follows the ball past someone close by (got \(seenPast.map { $0.count }))")

if CommandLine.arguments.count > 1 && failures == 0 {
    let data = try! JSONSerialization.data(withJSONObject: fixture, options: [.sortedKeys])
    try! data.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
}
print(failures == 0 ? "PASS" : "\(failures) FAILED")
exit(failures == 0 ? 0 : 1)
