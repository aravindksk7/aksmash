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
    public let dots: [(x: Double, y: Double)]

    public var dictionary: [String: Any] {
        return [
            "timestampMs": timestampMs,
            "xPx": xPx,
            "yPx": yPx,
            "radiusPx": radiusPx,
            "dots": dots.map { ["x": $0.x, "y": $0.y] },
        ]
    }
}

/// Finds the ball and its dots in luma frames and groups them into strokes.
///
/// Speed and spin are computed in TypeScript (src/core/strokeAnalyzer.ts), so there is one solver and
/// it is the tested one. This file has no Apple-only imports so scripts/test-swift-core.sh can run it.
public final class BallTracker {
    public var calibration: TrackerCalibration?
    public var tracksDots = true
    public var isTracking: Bool { return !samples.isEmpty }

    private let ballLuma = 140
    private let contrast = 45
    private let minSamples = 6
    private let maxSamples = 48
    private let maxMissed = 5
    private let maxSpeedMs = 45.0

    // Slowly adapting backdrop on a coarse grid, 8-bit fixed point.
    private var background: [Int32] = []
    private var mask: [UInt8] = []
    private var gridWidth = 0
    private var gridHeight = 0
    private var stride = 1
    private var framesSeen = 0

    private var samples: [BallSample] = []
    private var missed = 0
    private var reported = false

    public init() {}

    public func reset() {
        samples.removeAll()
        missed = 0
        reported = false
        background.removeAll()
        framesSeen = 0
    }

    /// Returns the samples of a stroke once the ball has left, turned around or been seen long enough.
    public func process(luma: UnsafePointer<UInt8>, width: Int, height: Int, bytesPerRow: Int, timestampMs: Double) -> [BallSample]? {
        guard let cal = calibration, cal.isValid, cal.frameWidth > 0 else { return nil }
        let scale = Double(width) / cal.frameWidth
        let radius = cal.ballRadiusPx * scale
        let ppm = cal.pixelsPerMeter * scale
        guard radius >= 3 else { return nil }

        let image = Luma(base: luma, width: width, height: height, bytesPerRow: bytesPerRow)
        let candidates = findBalls(image, radius: radius, tableY: cal.tableYpx * scale, ppm: ppm, tilt: cal.tiltAngleRad)
        return track(candidates, image: image, radius: radius, ppm: ppm, timestampMs: timestampMs)
    }

    // MARK: - Detection

    private struct Luma {
        let base: UnsafePointer<UInt8>
        let width: Int
        let height: Int
        let bytesPerRow: Int
        @inline(__always) func at(_ x: Int, _ y: Int) -> Int { return Int(base[y * bytesPerRow + x]) }
    }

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
        let x: Double, y: Double, radius: Double, meanLuma: Double, cost: Double
    }

    private func findBalls(_ image: Luma, radius: Double, tableY: Double, ppm: Double, tilt: Double) -> [Candidate] {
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
        // The ball never drops below the table's far corner; skip the floor.
        let lowest = tableY + (0.1 + abs(tan(tilt)) * 1.5) * ppm
        let rows = max(0, min(gh, Int(lowest) / step))
        var hits: [Int] = []
        let bright = Int32(ballLuma), delta = Int32(contrast)
        background.withUnsafeMutableBufferPointer { bg in
            mask.withUnsafeMutableBufferPointer { m in
                for gy in 0..<rows {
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

        var found: [Candidate] = []
        var stack: [Int] = []
        let largest = Int(2 * radius * 1.7) / step + 2
        for start in hits where mask[start] == 1 {
            var box = Box()
            mask[start] = 2
            stack.append(start)
            while let p = stack.popLast() {
                let x = p % gw, y = p / gw
                box.add(x, y, 0)
                for ny in max(0, y - 1)...min(gh - 1, y + 1) {
                    for nx in max(0, x - 1)...min(gw - 1, x + 1) where mask[ny * gw + nx] == 1 {
                        mask[ny * gw + nx] = 2
                        stack.append(ny * gw + nx)
                    }
                }
            }
            if box.width > largest || box.height > largest { continue }
            let cx = (box.minX + box.maxX) * step / 2, cy = (box.minY + box.maxY) * step / 2
            if let ball = refine(image, cx: cx, cy: cy, radius: radius) { found.append(ball) }
        }
        return found
    }

    /// Measures a coarse hit at full resolution and rejects it unless it looks like the ball.
    private func refine(_ image: Luma, cx: Int, cy: Int, radius: Double) -> Candidate? {
        let reach = Int(radius * 2) + stride
        let x0 = max(0, cx - reach), x1 = min(image.width - 1, cx + reach)
        let y0 = max(0, cy - reach), y1 = min(image.height - 1, cy + reach)
        let w = x1 - x0 + 1, h = y1 - y0 + 1
        guard w > 4, h > 4 else { return nil }

        var window = [UInt8](repeating: 0, count: w * h)
        for y in 0..<h {
            let gy = min(gridHeight - 1, (y0 + y + stride / 2) / stride)
            for x in 0..<w {
                let value = image.at(x0 + x, y0 + y)
                let gx = min(gridWidth - 1, (x0 + x + stride / 2) / stride)
                if value >= ballLuma && value - Int(background[gy * gridWidth + gx] >> 8) >= contrast {
                    window[y * w + x] = 1
                }
            }
        }
        var best = Box()
        BallTracker.components(&window, w, h) { pixels in
            if pixels.count <= best.count { return }
            var box = Box()
            for p in pixels { box.add(x0 + p % w, y0 + p / w, image.at(x0 + p % w, y0 + p / w)) }
            best = box
        }
        guard best.count >= 12 else { return nil }

        let r = Double(best.width + best.height) / 4
        let aspect = Double(max(best.width, best.height)) / Double(min(best.width, best.height))
        let fill = Double(best.count) / (Double.pi / 4 * Double(best.width * best.height))
        guard r >= radius * 0.6, r <= radius * 1.7, aspect <= 1.8, fill >= 0.4 else { return nil }
        return Candidate(
            x: Double(best.minX + best.maxX) / 2,
            y: Double(best.minY + best.maxY) / 2,
            radius: r,
            meanLuma: Double(best.sum) / Double(best.count),
            cost: abs(log(r / radius)) + aspect - 1
        )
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

    /// Visits each 4-connected group of set pixels, clearing the window as it goes.
    private static func components(_ window: inout [UInt8], _ w: Int, _ h: Int, _ visit: ([Int]) -> Void) {
        var pixels: [Int] = []
        for start in 0..<(w * h) where window[start] == 1 {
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

    private func track(_ candidates: [Candidate], image: Luma, radius: Double, ppm: Double, timestampMs: Double) -> [BallSample]? {
        guard let ball = nextBall(candidates, radius: radius, ppm: ppm, timestampMs: timestampMs) else {
            guard !samples.isEmpty else { return nil }
            missed += 1
            return missed >= maxMissed ? finish(radius: radius) : nil
        }
        missed = 0

        var completed: [BallSample]?
        if samples.count >= 4, let first = samples.first, let last = samples.last {
            let heading = last.xPx - first.xPx, move = ball.x - last.xPx
            if heading * move < 0 && abs(move) > radius * 0.5 && abs(heading) > radius * 2 {
                completed = finish(radius: radius)  // the other player hit it back
            }
        }

        samples.append(BallSample(
            timestampMs: timestampMs, xPx: ball.x, yPx: ball.y, radiusPx: ball.radius,
            dots: tracksDots ? findDots(image, ball) : []))

        if samples.count >= maxSamples {
            if !reported && isMoving(radius: radius) {
                completed = samples
                reported = true
            }
            samples.removeFirst(samples.count - minSamples)  // keep following the same flight
        }
        return completed
    }

    private func nextBall(_ candidates: [Candidate], radius: Double, ppm: Double, timestampMs: Double) -> Candidate? {
        guard let last = samples.last else { return candidates.min { $0.cost < $1.cost } }
        let dt = (timestampMs - last.timestampMs) / 1000
        var x = last.xPx, y = last.yPx
        var gate = maxSpeedMs * ppm * dt + 2 * radius
        if samples.count >= 2 {
            let prev = samples[samples.count - 2]
            let k = (timestampMs - last.timestampMs) / max(0.1, last.timestampMs - prev.timestampMs)
            let dx = (last.xPx - prev.xPx) * k, dy = (last.yPx - prev.yPx) * k
            x += dx
            y += dy
            // Wide enough to follow the ball when it is hit straight back.
            gate = min(gate, max(3 * radius, 2.2 * hypot(dx, dy) + 2 * radius))
        }
        return candidates
            .map { ($0, hypot($0.x - x, $0.y - y)) }
            .filter { $0.1 <= gate }
            .min { $0.1 < $1.1 }?.0
    }

    private func isMoving(radius: Double) -> Bool {
        guard let a = samples.first, let b = samples.last else { return false }
        return hypot(b.xPx - a.xPx, b.yPx - a.yPx) > radius * 4
    }

    private func finish(radius: Double) -> [BallSample]? {
        let stroke = samples
        let report = !reported && stroke.count >= minSamples && isMoving(radius: radius)
        samples.removeAll()
        missed = 0
        reported = false
        return report ? stroke : nil
    }
}
