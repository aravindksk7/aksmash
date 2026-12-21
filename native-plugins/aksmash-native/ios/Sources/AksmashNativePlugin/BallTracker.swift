import Foundation

/// Calibration as measured by the app, in pixels of an image `frameWidth` wide.
public struct TrackerCalibration {
    public var pixelsPerMeter: Double
    public var tableYpx: Double
    public var tiltAngleRad: Double
    public var ballRadiusPx: Double
    public var frameWidth: Double
    public var isValid: Bool

    public init(pixelsPerMeter: Double, tableYpx: Double, tiltAngleRad: Double, ballRadiusPx: Double, frameWidth: Double, isValid: Bool) {
        self.pixelsPerMeter = pixelsPerMeter
        self.tableYpx = tableYpx
        self.tiltAngleRad = tiltAngleRad
        self.ballRadiusPx = ballRadiusPx
        self.frameWidth = frameWidth
        self.isValid = isValid
    }
}

/// The ball in one frame, in camera pixels. Mirrors `BallFrameSample` in src/core/types.ts.
public struct BallSample {
    public let timestampMs: Double
    public let xPx: Double
    public let yPx: Double
    public let radiusPx: Double
    /// Across its shorter side, which motion blur does not lengthen.
    public let minorRadiusPx: Double
    public let dots: [(x: Double, y: Double)]
    /// How far the ball moved while the shutter was open.
    public var blurLengthPx: Double?
    /// Whether its edge was clear enough on both sides to trust its size.
    public var sharp = false

    public var dictionary: [String: Any] {
        var fields: [String: Any] = [
            "timestampMs": timestampMs,
            "xPx": xPx,
            "yPx": yPx,
            "radiusPx": radiusPx,
            "minorRadiusPx": minorRadiusPx,
            "dots": dots.map { ["x": $0.x, "y": $0.y] },
            "sharp": sharp,
        ]
        if let blur = blurLengthPx { fields["blurLengthPx"] = blur }
        return fields
    }
}

/// Finds the ball and its dots in luma frames and groups them into strokes.
///
/// Speed and spin are computed in TypeScript (src/core/strokeAnalyzer.ts), so there is one solver and
/// it is the tested one. This file has no Apple-only imports so scripts/test-swift-core.sh can run it.
public final class BallTracker {
    public var calibration: TrackerCalibration?
    public var tracksDots = true
    /// Whether something is flying through the picture right now.
    public var isTracking: Bool { return tracks.contains { $0.samples.count >= 4 && $0.isMoving } }

    // Deliberately low: indoors, a shutter fast enough to freeze the ball leaves it grey, not white.
    private let ballLuma = 50
    private let contrast = 25
    private let minRadius = 4.0
    private let maxTracks = 8
    private let minSamples = 6
    /// A ball this big is close by: it crosses the picture in fewer frames, but is unmistakable in each.
    private let closeUpRadius = 20.0
    /// Above this radius the local-contrast dot finder runs. Real balls show shading and greyish dots
    /// that a single brightness cut misses; the local finder handles them well down to about this size.
    private let closeUpDotRadius = 10.0
    private let closeUpSamples = 4
    /// Two seconds at 240 fps: a whole flight, bounces included, so one ball is one stroke.
    private let maxSamples = 480
    /// Frames a flight is followed without a sighting: long enough to carry it behind the net or across a
    /// white line, where the ball cannot be told from its background.
    private let maxMissed = 10
    /// Longest gap between two pieces of one flight. As MAX_JOIN_GAP_MS in src/core/strokeAnalyzer.ts,
    /// where the pieces are joined.
    private let maxJoinGapMs = 150.0
    /// A ball that for this long hardly rises or falls, and moves slowly, is lying or rolling: in this
    /// time a ball in flight falls at least 7 cm.
    private let restMs = 250.0
    private let maxSpeedMs = 45.0
    /// Pixels looked at closely in one frame. Someone walking past breaks into dozens of large shapes; looking
    /// at them all takes longer than the time between frames, and the camera then skips frames.
    private let maxInspectedPixels = 120_000
    /// Share of a flight in which the outline has to be clear and round. Balls filmed on an iPhone reach 0.53
    /// or more, even smeared by a slow shutter; hands, clothes and reflections mostly stay below 0.25.
    private let minSharpShare = 0.35

    // Slowly adapting backdrop on a coarse grid, 8-bit fixed point.
    private var background: [Int32] = []
    private var mask: [UInt8] = []
    private var gridWidth = 0
    private var gridHeight = 0
    private var stride = 1
    private var framesSeen = 0

    /// Everything moving that could be the ball. Following them all keeps a sleeve from hiding the ball.
    private var tracks: [Track] = []
    /// Finished flights, oldest first, kept back while more of the same ball may follow.
    private var held: [[BallSample]] = []

    private struct Track {
        var samples: [BallSample]
        var missed = 0
        var reported = false

        var isMoving: Bool {
            guard let a = samples.first, let b = samples.last else { return false }
            return hypot(b.xPx - a.xPx, b.yPx - a.yPx) > b.radiusPx * 4
        }
    }

    public init() {}

    public func reset() {
        tracks.removeAll()
        held.removeAll()
        background.removeAll()
        framesSeen = 0
    }

    /// Relearns the backdrop quickly after the exposure was changed.
    public func exposureChanged() {
        framesSeen = min(framesSeen, 1)
    }

    /// Returns the samples of a stroke once the ball has left, turned around, come to rest or been seen long
    /// enough. A flight that was lost and picked up again gives its pieces one after the other, in
    /// consecutive frames, once the last of them has ended.
    public func process(luma: UnsafePointer<UInt8>, width: Int, height: Int, bytesPerRow: Int, timestampMs: Double,
                        chroma: UnsafePointer<UInt8>? = nil, chromaBytesPerRow: Int = 0) -> [BallSample]? {
        guard let cal = calibration, cal.isValid, cal.frameWidth > 0 else { return nil }
        let scale = Double(width) / cal.frameWidth
        let radius = cal.ballRadiusPx * scale
        let ppm = cal.pixelsPerMeter * scale
        guard radius >= 3 else { return nil }

        let image = Luma(base: luma, width: width, height: height, bytesPerRow: bytesPerRow,
                         chroma: chroma, chromaBytesPerRow: chromaBytesPerRow)
        return track(findBalls(image, radius: radius, timestampMs: timestampMs), image: image, ppm: ppm, timestampMs: timestampMs)
    }

    // MARK: - Detection

    private struct Box {
        var minX = Int.max, maxX = Int.min, minY = Int.max, maxY = Int.min, count = 0, sum = 0
        var width: Int { return maxX - minX + 1 }
        var height: Int { return maxY - minY + 1 }
        mutating func add(_ x: Int, _ y: Int, _ value: Int) {
            minX = min(minX, x); maxX = max(maxX, x)
            minY = min(minY, y); maxY = max(maxY, y)
            count += 1; sum += value
        }
    }

    private struct Candidate {
        var x: Double, y: Double, radius: Double, minorRadius: Double, meanLuma: Double, cost: Double
        /// The way it is stretched, as a unit vector: the flight direction, when there is no earlier frame to tell.
        var heading: BallMeasure.Point = (1, 0)
    }

    private func findBalls(_ image: Luma, radius: Double, timestampMs: Double) -> [Candidate] {
        let step = max(1, min(4, Int(radius / 3)))
        let gw = image.width / step, gh = image.height / step
        if background.count != gw * gh || step != stride {
            stride = step
            gridWidth = gw
            gridHeight = gh
            background = [Int32](repeating: 0, count: gw * gh)
            mask = [UInt8](repeating: 0, count: gw * gh)
            for gy in 0..<gh { for gx in 0..<gw { background[gy * gw + gx] = Int32(image.at(gx * step, gy * step)) << 8 } }
            framesSeen = 1
            return []
        }

        // Settle quickly after start-up or an exposure change, then adapt over about a second.
        let shift: Int32 = framesSeen < 60 ? 3 : 8
        framesSeen += 1
        var hits: [Int] = []
        let bright = Int32(ballLuma), delta = Int32(contrast)
        background.withUnsafeMutableBufferPointer { bg in
            mask.withUnsafeMutableBufferPointer { m in
                for gy in 0..<gh {
                    let row = image.base + gy * step * image.bytesPerRow
                    let offset = gy * gw
                    for gx in 0..<gw {
                        let value = Int32(row[gx * step])
                        let old = bg[offset + gx]
                        if value >= bright && value - (old >> 8) >= delta {
                            m[offset + gx] = 1
                            hits.append(offset + gx)
                        }
                        bg[offset + gx] = old + (((value << 8) - old) >> shift)
                    }
                }
            }
        }
        defer { for h in hits { mask[h] = 0 } }
        // A lighting change lights up everything; wait for the backdrop to settle.
        guard hits.count < gw * gh / 20 else { return [] }

        let expected: [(x: Double, y: Double, radius: Double)] = tracks.compactMap { track in
            guard track.isMoving, track.samples.count >= 4 else { return nil }
            let last = track.samples[track.samples.count - 1], before = track.samples[track.samples.count - 2]
            let k = (timestampMs - last.timestampMs) / max(0.1, last.timestampMs - before.timestampMs)
            return (last.xPx + (last.xPx - before.xPx) * k, last.yPx + (last.yPx - before.yPx) * k, last.radiusPx)
        }
        var shapes: [(cx: Int, cy: Int, reach: Int, excess: Int, oddness: Double)] = []
        var stack: [Int] = []
        let largest = image.height / 4 / step
        for start in hits where mask[start] == 1 {
            var box = Box()
            mask[start] = 2
            stack.append(start)
            while let p = stack.popLast() {
                let x = p % gw, y = p / gw
                box.add(x, y, image.at(x * step, y * step) - Int(background[p] >> 8))
                for ny in max(0, y - 1)...min(gh - 1, y + 1) {
                    for nx in max(0, x - 1)...min(gw - 1, x + 1) where mask[ny * gw + nx] == 1 {
                        mask[ny * gw + nx] = 2
                        stack.append(ny * gw + nx)
                    }
                }
            }
            if box.width > largest || box.height > largest { continue }
            let cx = (box.minX + box.maxX) * step / 2, cy = (box.minY + box.maxY) * step / 2
            let reach = max(box.width, box.height) * step * 3 / 4 + 2 * step
            let size = Double((box.width + box.height) * step) / 4
            // Something large that is mostly holes, or long and thin, is not a ball come close.
            if size > 2 * radius, Double(box.count) < 0.45 * Double(box.width * box.height)
                || max(box.width, box.height) > 2 * min(box.width, box.height) { continue }
            let followed = expected.contains { hypot(Double(cx) - $0.x, Double(cy) - $0.y) < 2 * $0.radius }
            shapes.append((cx, cy, reach, box.sum / box.count, followed ? -1 : abs(log(size / radius))))
        }
        // What is already being followed and then the most ball-sized, so that the ball is not what gets left out.
        shapes.sort { $0.oddness < $1.oddness }
        var found: [Candidate] = []
        var inspected = 0
        for s in shapes {
            inspected += (2 * s.reach + 1) * (2 * s.reach + 1)
            if inspected > maxInspectedPixels { break }
            if let ball = refine(image, cx: s.cx, cy: s.cy, reach: s.reach, excess: s.excess, radius: radius) { found.append(ball) }
        }
        return found
    }

    /// Measures a coarse hit at full resolution and rejects it unless it looks like the ball.
    /// `excess` is how much brighter than the backdrop it is; its edge is where that has fallen by half.
    private func refine(_ image: Luma, cx: Int, cy: Int, reach: Int, excess: Int, radius: Double) -> Candidate? {
        let edge = max(contrast, excess / 2)
        let x0 = max(0, cx - reach), x1 = min(image.width - 1, cx + reach)
        let y0 = max(0, cy - reach), y1 = min(image.height - 1, cy + reach)
        let w = x1 - x0 + 1, h = y1 - y0 + 1
        guard w > 4, h > 4 else { return nil }

        var window = [UInt8](repeating: 0, count: w * h)
        let columns = (0..<w).map { min(gridWidth - 1, (x0 + $0 + stride / 2) / stride) }
        for y in 0..<h {
            let row = min(gridHeight - 1, (y0 + y + stride / 2) / stride) * gridWidth
            for x in 0..<w {
                let value = image.at(x0 + x, y0 + y)
                if value >= ballLuma && value - Int(background[row + columns[x]] >> 8) >= edge { window[y * w + x] = 1 }
            }
        }
        var best = Box(), blob: [Int] = []
        BallTracker.components(&window, w, h) { pixels in
            if pixels.count <= best.count { return }
            blob = pixels
            var box = Box()
            for p in pixels { box.add(x0 + p % w, y0 + p / w, image.at(x0 + p % w, y0 + p / w)) }
            best = box
        }
        guard best.count >= 12 else { return nil }
        // Cut off by the picture's edge, so its center is unknown.
        guard best.minX > 0, best.minY > 0, best.maxX < image.width - 1, best.maxY < image.height - 1 else { return nil }

        let r = Double(best.width + best.height) / 4
        let aspect = Double(max(best.width, best.height)) / Double(min(best.width, best.height))
        let fill = Double(best.count) / (Double.pi / 4 * Double(best.width * best.height))
        let x = Double(best.minX + best.maxX) / 2, y = Double(best.minY + best.maxY) / 2
        let expected = r >= radius * 0.6 && r <= radius * 1.7
        if expected {
            guard aspect <= 1.8, fill >= 0.4 else { return nil }
        } else {
            // Nearer or farther than the table. Without its size to go by, it has to look more like a ball.
            guard r >= minRadius, aspect <= 1.5, fill >= 0.65, image.colorfulness(x, y, reach: r / 2) <= 18 else { return nil }
        }
        return Candidate(
            x: x,
            y: y,
            radius: r,
            minorRadius: Double(min(best.width, best.height)) / 2,
            meanLuma: Double(best.sum) / Double(best.count),
            cost: abs(log(r / radius)) + aspect - 1,
            heading: BallTracker.longAxis(blob, w)
        )
    }

    private static func longAxis(_ pixels: [Int], _ w: Int) -> BallMeasure.Point {
        let n = Double(pixels.count)
        let mx = Double(pixels.reduce(0) { $0 + $1 % w }) / n, my = Double(pixels.reduce(0) { $0 + $1 / w }) / n
        var xx = 0.0, yy = 0.0, xy = 0.0
        for p in pixels {
            let dx = Double(p % w) - mx, dy = Double(p / w) - my
            xx += dx * dx; yy += dy * dy; xy += dx * dy
        }
        let a = atan2(2 * xy, xx - yy) / 2
        return (cos(a), sin(a))
    }

    /// Mirrors the dot search in src/core/frameTracker.ts.
    private func findDots(_ image: Luma, _ ball: Candidate) -> [(x: Double, y: Double)] {
        let x0 = max(0, Int((ball.x - ball.radius).rounded(.down)))
        let x1 = min(image.width - 1, Int((ball.x + ball.radius).rounded(.up)))
        let y0 = max(0, Int((ball.y - ball.radius).rounded(.down)))
        let y1 = min(image.height - 1, Int((ball.y + ball.radius).rounded(.up)))
        let w = x1 - x0 + 1, h = y1 - y0 + 1
        guard w > 4, h > 4 else { return [] }

        let dark = Int(ball.meanLuma * 0.55)
        let searchRadius = ball.radius * 0.97, centerRadius = ball.radius * 0.92
        var window = [UInt8](repeating: 0, count: w * h)
        for y in 0..<h {
            for x in 0..<w {
                let dx = Double(x0 + x) - ball.x, dy = Double(y0 + y) - ball.y
                if dx * dx + dy * dy <= searchRadius * searchRadius && image.at(x0 + x, y0 + y) <= dark {
                    window[y * w + x] = 1
                }
            }
        }
        let largest = Double.pi * ball.radius * ball.radius * 0.18
        var dots: [(x: Double, y: Double)] = []
        BallTracker.components(&window, w, h) { pixels in
            guard pixels.count >= 3, Double(pixels.count) <= largest else { return }
            let n = Double(pixels.count)
            let x = Double(x0) + Double(pixels.reduce(0) { $0 + $1 % w }) / n
            let y = Double(y0) + Double(pixels.reduce(0) { $0 + $1 / w }) / n
            if hypot(x - ball.x, y - ball.y) <= centerRadius { dots.append((x, y)) }
        }
        return dots
    }

    /// Finds a ball lying still near the middle of the picture, without needing a backdrop to compare with.
    public static func findRestingBall(luma: UnsafePointer<UInt8>, width: Int, height: Int, bytesPerRow: Int) -> BallSample? {
        let image = Luma(base: luma, width: width, height: height, bytesPerRow: bytesPerRow, chroma: nil, chromaBytesPerRow: 0)
        let side = height / 2
        let x0 = (width - side) / 2, y0 = (height - side) / 2

        // Otsu's method: the brightness that best separates the region into light and dark.
        var histogram = [Int](repeating: 0, count: 256)
        for y in y0..<(y0 + side) { for x in x0..<(x0 + side) { histogram[image.at(x, y)] += 1 } }
        let all = Double(side * side)
        let mean = histogram.enumerated().reduce(0.0) { $0 + Double($1.offset * $1.element) } / all
        var below = 0.0, sumBelow = 0.0, threshold = 0, spread = 0.0
        for v in 0..<255 {
            below += Double(histogram[v])
            sumBelow += Double(v * histogram[v])
            guard below > 0, below < all else { continue }
            let gap = mean * below - sumBelow
            let between = gap * gap / (below * (all - below))
            if between > spread { spread = between; threshold = v }
        }

        var window = [UInt8](repeating: 0, count: side * side)
        for y in 0..<side { for x in 0..<side where image.at(x0 + x, y0 + y) > threshold { window[y * side + x] = 1 } }
        var best: Candidate?
        var bestIsBig = false
        components(&window, side, side) { pixels in
            guard pixels.count >= 100 else { return }
            var box = Box()
            for p in pixels { box.add(x0 + p % side, y0 + p / side, image.at(x0 + p % side, y0 + p / side)) }
            let aspect = Double(max(box.width, box.height)) / Double(min(box.width, box.height))
            let fill = Double(box.count) / (Double.pi / 4 * Double(box.width * box.height))
            let cut = box.minX == x0 || box.minY == y0 || box.maxX == x0 + side - 1 || box.maxY == y0 + side - 1
            let isBig = pixels.count >= 300
            // Whole pixels make a small disc fill more of its box; a square fills 1.27.
            guard !cut, aspect <= 1.15, fill >= 0.7, fill <= (isBig ? 1.08 : 1.15) else { return }
            let found = Candidate(
                x: Double(box.minX + box.maxX) / 2, y: Double(box.minY + box.maxY) / 2,
                radius: Double(box.width + box.height) / 4, minorRadius: Double(min(box.width, box.height)) / 2,
                meanLuma: Double(box.sum) / Double(box.count), cost: aspect - 1 + abs(1 - fill))
            // A ball across the table covers few pixels, but so does a round speck: settle for something
            // small only when there is nothing bigger.
            if isBig == bestIsBig ? found.cost < best?.cost ?? .infinity : isBig {
                best = found
                bestIsBig = isBig
            }
        }
        guard let ball = best else { return nil }
        // As in flight, so that sizes measured at setup and in play can be compared.
        let seen = BallTracker().measure(image, ball), radius = seen.edge?.radius
        var sample = BallSample(timestampMs: 0, xPx: seen.edge?.x ?? ball.x, yPx: seen.edge?.y ?? ball.y, radiusPx: radius ?? ball.radius,
                                minorRadiusPx: radius ?? ball.minorRadius, dots: seen.dots)
        sample.sharp = radius != nil
        return sample
    }

    /// Visits each 4-connected group of set pixels, clearing the window as it goes.
    static func components(_ window: inout [UInt8], _ w: Int, _ h: Int, within: [Int]? = nil, _ visit: ([Int]) -> Void) {
        var pixels: [Int] = []
        for start in within ?? Array(0..<(w * h)) where window[start] == 1 {
            pixels.removeAll(keepingCapacity: true)
            window[start] = 0
            pixels.append(start)
            var next = 0
            while next < pixels.count {
                let p = pixels[next]
                next += 1
                let x = p % w
                if x > 0 && window[p - 1] == 1 { window[p - 1] = 0; pixels.append(p - 1) }
                if x < w - 1 && window[p + 1] == 1 { window[p + 1] = 0; pixels.append(p + 1) }
                if p >= w && window[p - w] == 1 { window[p - w] = 0; pixels.append(p - w) }
                if p + w < w * h && window[p + w] == 1 { window[p + w] = 0; pixels.append(p + w) }
            }
            visit(pixels)
        }
    }

    // MARK: - Stroke segmentation

    /// Extends every track with its nearest candidate and returns the next flight known to be complete.
    private func track(_ candidates: [Candidate], image: Luma, ppm: Double, timestampMs: Double) -> [BallSample]? {
        var free = candidates
        // Longest first, so an established flight gets its ball before a newcomer does.
        tracks.sort { $0.samples.count > $1.samples.count }

        for i in tracks.indices {
            guard let k = nearest(free, to: tracks[i], ppm: ppm, timestampMs: timestampMs) else {
                tracks[i].missed += 1
                if tracks[i].missed >= maxMissed { finish(tracks[i]) }
                continue
            }
            let ball = free.remove(at: k)
            tracks[i].missed = 0

            let samples = tracks[i].samples
            if samples.count >= 4, let first = samples.first, let last = samples.last {
                let heading = last.xPx - first.xPx, move = ball.x - last.xPx
                if heading * move < 0 && abs(move) > ball.radius * 0.5 && abs(heading) > ball.radius * 2 {
                    finish(tracks[i])  // the other player hit it back
                    tracks[i] = Track(samples: [])
                }
            }
            tracks[i].samples.append(sample(ball, image, timestampMs, after: samples))

            if let rest = restStart(tracks[i].samples) {
                var flown = tracks[i]
                flown.samples.removeSubrange(rest...)
                finish(flown)
                // Start afresh, so that a ball picked up and played again counts as a new flight.
                tracks[i] = Track(samples: [tracks[i].samples[tracks[i].samples.count - 1]])
            } else if tracks[i].samples.count >= maxSamples {
                if finish(tracks[i]) { tracks[i].reported = true }
                // Keep following the same flight.
                tracks[i].samples.removeFirst(tracks[i].samples.count - minSamples)
            }
        }

        tracks.removeAll { $0.missed >= maxMissed }
        for ball in free.sorted(by: { $0.cost < $1.cost }).prefix(max(0, maxTracks - tracks.count)) {
            tracks.append(Track(samples: [sample(ball, image, timestampMs)]))
        }
        return nextComplete(timestampMs)
    }

    @discardableResult
    private func finish(_ track: Track) -> Bool {
        guard let stroke = flight(track) else { return false }
        held.append(stroke)
        return true
    }

    /// Index of the first sample since which the ball has been lying or rolling, or nil if it is flying.
    private func restStart(_ samples: [BallSample]) -> Int? {
        guard let last = samples.last, let first = samples.first, last.timestampMs - first.timestampMs >= restMs else { return nil }
        var i = samples.count - 1
        var minX = last.xPx, maxX = last.xPx, minY = last.yPx, maxY = last.yPx
        while i > 0 && last.timestampMs - samples[i].timestampMs < restMs {
            i -= 1
            minX = min(minX, samples[i].xPx); maxX = max(maxX, samples[i].xPx)
            minY = min(minY, samples[i].yPx); maxY = max(maxY, samples[i].yPx)
            // 1.5 radii are 3 cm; 25 radii in a quarter of a second are 2 m/s.
            if maxY - minY > 1.5 * last.radiusPx || maxX - minX > 25 * last.radiusPx { return nil }
        }
        return i
    }

    /// The oldest held flight that nothing can be added to any more.
    private func nextComplete(_ now: Double) -> [BallSample]? {
        if held.isEmpty { return nil }
        var waiting = held.map { stroke in
            now - stroke[stroke.count - 1].timestampMs <= maxJoinGapMs || tracks.contains {
                // A thing that has been around for a while without moving is not a flying ball.
                !$0.reported && ($0.isMoving || $0.samples.count < 12) && BallTracker.mayContinue(stroke, $0.samples)
            }
        }
        // A piece waits for the pieces after it, so that they are handed over together.
        var changed = true
        while changed {
            changed = false
            for i in held.indices where !waiting[i] {
                if held.indices.contains(where: { $0 != i && waiting[$0] && BallTracker.mayContinue(held[i], held[$0]) }) {
                    waiting[i] = true
                    changed = true
                }
            }
        }
        guard let ready = waiting.firstIndex(of: false) else { return nil }
        return held.remove(at: ready)
    }

    /// Whether `next` could be the same ball as `stroke`. Deliberately looser than continuesFlight in
    /// src/core/strokeAnalyzer.ts, which decides: a wrong yes here only delays a shot.
    private static func mayContinue(_ stroke: [BallSample], _ next: [BallSample]) -> Bool {
        guard let last = stroke.last, let start = stroke.first, let first = next.first, let end = next.last else { return false }
        let ratio = first.radiusPx / last.radiusPx
        guard ratio > 0.55, ratio < 1.8 else { return false }
        if first.timestampMs <= last.timestampMs {
            // Seen at the same time: the same ball only if it was in the same place.
            guard let i = stroke.firstIndex(where: { $0.timestampMs >= first.timestampMs }),
                  let same = next.first(where: { $0.timestampMs >= stroke[i].timestampMs }) else { return false }
            return hypot(stroke[i].xPx - same.xPx, stroke[i].yPx - same.yPx) <= 3 * last.radiusPx
        }
        guard first.timestampMs - last.timestampMs <= 150 else { return false }
        // Sent back the other way is another shot.
        let heading = last.xPx - start.xPx, move = end.xPx - first.xPx
        return heading * move >= 0 || abs(move) <= last.radiusPx
    }

    private func sample(_ coarse: Candidate, _ image: Luma, _ timestampMs: Double, after earlier: [BallSample] = []) -> BallSample {
        var ball = coarse
        if let last = earlier.last {
            // A line or tape behind the ball can leave only part of it standing out. Look for the rest of it
            // where the flight should have got to.
            if ball.minorRadius < 0.9 * last.minorRadiusPx, last.sharp, earlier.count >= 2 {
                let before = earlier[earlier.count - 2]
                let k = (timestampMs - last.timestampMs) / max(0.1, last.timestampMs - before.timestampMs)
                ball.x = last.xPx + (last.xPx - before.xPx) * k
                ball.y = last.yPx + (last.yPx - before.yPx) * k
                ball.minorRadius = last.minorRadiusPx
            }
            let dx = ball.x - last.xPx, dy = ball.y - last.yPx, move = hypot(dx, dy)
            if move > 1 { ball.heading = (dx / move, dy / move) }
        }
        var seen = measure(image, ball)
        if seen.edge == nil { ball = coarse; seen = measure(image, ball) }
        var sample = BallSample(
            timestampMs: timestampMs, xPx: seen.edge?.x ?? ball.x, yPx: seen.edge?.y ?? ball.y,
            radiusPx: max(ball.radius, seen.edge?.radius ?? 0), minorRadiusPx: seen.edge?.radius ?? ball.minorRadius, dots: seen.dots)
        sample.blurLengthPx = seen.edge?.blurLength
        sample.sharp = seen.edge != nil
        return sample
    }

    private func measure(_ image: Luma, _ ball: Candidate) -> (edge: BallMeasure.Edge?, dots: [(x: Double, y: Double)]) {
        let edge = BallMeasure.edge(image, x: ball.x, y: ball.y, radius: ball.minorRadius, heading: ball.heading, backdrop: background.isEmpty ? nil : { x, y in
            let gx = max(0, min(self.gridWidth - 1, Int(x / Double(self.stride) + 0.5))), gy = max(0, min(self.gridHeight - 1, Int(y / Double(self.stride) + 0.5)))
            return Double(self.background[gy * self.gridWidth + gx] >> 8)
        })
        guard tracksDots else { return (edge, []) }
        let radius = edge?.radius ?? ball.minorRadius
        if radius < closeUpDotRadius { return (edge, findDots(image, ball)) }
        return (edge, BallMeasure.dots(image, x: edge?.x ?? ball.x, y: edge?.y ?? ball.y, radius: radius,
                                       blurLength: edge?.blurLength ?? 4 * max(0, ball.radius - ball.minorRadius), heading: ball.heading))
    }

    private func nearest(_ candidates: [Candidate], to track: Track, ppm: Double, timestampMs: Double) -> Int? {
        guard let last = track.samples.last else { return nil }
        let dt = (timestampMs - last.timestampMs) / 1000
        let radius = last.radiusPx
        var x = last.xPx, y = last.yPx
        // A nearer ball crosses more pixels per metre; its own 20 mm radius gives the scale.
        var gate = maxSpeedMs * max(ppm, radius / 0.02) * dt + 2 * radius
        if track.samples.count >= 2 {
            let prev = track.samples[track.samples.count - 2]
            let k = (timestampMs - last.timestampMs) / max(0.1, last.timestampMs - prev.timestampMs)
            let dx = (last.xPx - prev.xPx) * k, dy = (last.yPx - prev.yPx) * k
            x += dx
            y += dy
            // Wide enough to follow the ball when it is hit straight back.
            gate = min(gate, max(3 * radius, 2.2 * hypot(dx, dy) + 2 * radius))
        }
        var best: Int?
        for (i, c) in candidates.enumerated() where c.radius > radius * 0.6 && c.radius < radius * 1.7 {
            let distance = hypot(c.x - x, c.y - y)
            if distance <= gate {
                gate = distance
                best = i
            }
        }
        return best
    }

    private func flight(_ track: Track) -> [BallSample]? {
        guard !track.reported, track.isMoving,
              track.samples.count >= (track.samples[0].radiusPx >= closeUpRadius ? closeUpSamples : minSamples) else { return nil }
        let sharp = track.samples.filter { $0.sharp }.count
        guard Double(sharp) >= minSharpShare * Double(track.samples.count) else { return nil }
        // A person or other clutter crossing the picture shows no round markings. When dots are being
        // tracked, a flight the dot finder never saw dots on is not the ball, so it is dropped rather than
        // called out. (A plain-ball session tracks for speed only and has no dots to judge by.)
        if tracksDots {
            let dots = track.samples.map { $0.dots.count }.sorted()
            guard dots[dots.count / 2] >= 1 else { return nil }
        }
        return track.samples
    }
}
