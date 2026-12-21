import Foundation

/// The brightness of one frame.
struct Luma {
    let base: UnsafePointer<UInt8>
    let width: Int
    let height: Int
    let bytesPerRow: Int
    /// Interleaved Cb and Cr at half resolution, when the camera supplies them.
    let chroma: UnsafePointer<UInt8>?
    let chromaBytesPerRow: Int
    @inline(__always) func at(_ x: Int, _ y: Int) -> Int { return Int(base[y * bytesPerRow + x]) }

    /// How far the area around a point is from neutral grey; skin is about 25, a white ball under 12.
    func colorfulness(_ x: Double, _ y: Double, reach: Double) -> Int {
        guard let chroma = chroma else { return 0 }
        let x0 = max(0, Int(x - reach) / 2), x1 = min(width / 2 - 1, Int(x + reach) / 2)
        let y0 = max(0, Int(y - reach) / 2), y1 = min(height / 2 - 1, Int(y + reach) / 2)
        guard x0 <= x1, y0 <= y1 else { return 0 }
        var cb = 0, cr = 0
        for cy in y0...y1 {
            for cx in x0...x1 {
                cb += Int(chroma[cy * chromaBytesPerRow + cx * 2])
                cr += Int(chroma[cy * chromaBytesPerRow + cx * 2 + 1])
            }
        }
        let n = (x1 - x0 + 1) * (y1 - y0 + 1)
        return max(abs(cb / n - 128), abs(cr / n - 128))
    }

    /// Brightness between pixels, 0 to 255.
    func value(_ x: Double, _ y: Double) -> Double? {
        let x0 = Int(x.rounded(.down)), y0 = Int(y.rounded(.down))
        guard x0 >= 0, y0 >= 0, x0 + 1 < width, y0 + 1 < height else { return nil }
        let fx = x - Double(x0), fy = y - Double(y0)
        let top = Double(at(x0, y0)) * (1 - fx) + Double(at(x0 + 1, y0)) * fx
        let bottom = Double(at(x0, y0 + 1)) * (1 - fx) + Double(at(x0 + 1, y0 + 1)) * fx
        return top * (1 - fy) + bottom * fy
    }

    /// Amount of light for a brightness value. Motion blur averages light, not the values stored from it, so
    /// half-way across a blurred edge is only half-way when counted in light.
    static func light(_ value: Double) -> Double { return toLight[Int(value.rounded())] }
    private static let toLight: [Double] = (0..<256).map { pow(Double($0) / 255, 2.2) }
}

/// Measures the ball in one frame. Mirrored in src/core/ballMeasure.ts.
enum BallMeasure {
    typealias Point = (x: Double, y: Double)

    struct Edge {
        let x: Double, y: Double
        /// Across the flight, which motion blur does not lengthen.
        let radius: Double
        let blurLength: Double
    }

    private static let rays = 48
    /// How many edge points must fit in each quarter of the outline: front, back and both sides.
    private static let minPerQuarter = 3
    /// And how many of all 48. Fewer happen to fit when dots and glare are all there is to see.
    private static let minAgreeing = 30

    /// Finds the ball's outline to a fraction of a pixel from a rough place and size, or nil when too little
    /// of it is visible. `heading` is the direction of flight, as a unit vector, and `backdrop` how bright the
    /// picture is without the ball.
    static func edge(_ image: Luma, x: Double, y: Double, radius: Double, heading: Point, backdrop: ((Double, Double) -> Double)? = nil) -> Edge? {
        // The rough size can be far too small in front of something pale, so look widely first.
        var ball = Outline(x: x, y: y, radius: radius, half: 0)
        for (from, to, needed) in [(0.45, 1.9, 0), (0.7, 1.35, 0), (0.7, 1.35, minPerQuarter)] {
            guard let next = fit(image, ball, from: from, to: to, heading: heading, needed: needed, backdrop: backdrop) else { return nil }
            ball = next
        }
        guard ball.radius > 0.6 * radius, ball.radius < 1.9 * radius, hypot(ball.x - x, ball.y - y) < radius else { return nil }
        return Edge(x: ball.x, y: ball.y, radius: ball.radius, blurLength: blur(image, ball, heading))
    }

    /// A ball, or one smeared along its flight: every point `radius` away from a line of twice `half` in length.
    private struct Outline {
        var x: Double, y: Double, radius: Double, half: Double

        /// How far a point is outside, and which way is out, with the point given along and across the flight.
        func offset(_ p: Point) -> (Double, Point) {
            let along = p.x - x, across = p.y - y
            let beyond = along - max(-half, min(half, along)), length = max(1e-6, hypot(beyond, across))
            return (length - radius, (beyond / length, across / length))
        }
        /// Distance from the middle to the outline.
        func reach(_ dir: Point) -> Double {
            // Beyond the straight part, the end is a circle around the end of the line.
            let side = abs(dir.y) > 1e-6 ? radius / abs(dir.y) : .infinity
            if side * abs(dir.x) <= half { return side }
            return half * abs(dir.x) + (radius * radius - half * half * dir.y * dir.y).squareRoot()
        }
    }

    private static func fit(_ image: Luma, _ ball: Outline, from: Double, to: Double, heading: Point, needed: Int, backdrop: ((Double, Double) -> Double)?) -> Outline? {
        // Away from the middle of the picture a lens stretches a ball outwards, by up to a sixth in the corners.
        // Undoing that makes the outline a circle again. The usual focal length of a phone is close enough here.
        let focal = 0.68 * Double(max(image.width, image.height))
        let outX = ball.x - Double(image.width) / 2, outY = ball.y - Double(image.height) / 2, out = max(1e-6, hypot(outX, outY))
        let stretch = (1 + out * out / (focal * focal)).squareRoot()
        func scaled(_ dx: Double, _ dy: Double, by k: Double) -> Point {
            let outwards = (dx * outX + dy * outY) / (out * out) * (k - 1)
            return (dx + outwards * outX, dy + outwards * outY)
        }

        // The brightness of the ball itself, between its dots.
        var inside: [Double] = []
        for k in stride(from: -0.6, through: 0.6, by: 0.15) {
            for m in stride(from: -0.6, through: 0.6, by: 0.15) where k * k + m * m <= 0.36 {
                if let v = image.value(ball.x + k * ball.radius, ball.y + m * ball.radius) { inside.append(v) }
            }
        }
        guard inside.count > 20 else { return nil }
        inside.sort()
        let body = inside[inside.count * 2 / 3]

        // A line or tape behind the ball has edges of its own, so do not look past where one starts.
        var isLine: ((Double, Double) -> Bool)?
        if let backdrop = backdrop {
            let around = (0..<16).map { i -> Double in
                let a = Double(i) * .pi / 8
                return backdrop(ball.x + 1.5 * ball.radius * cos(a), ball.y + 1.5 * ball.radius * sin(a))
            }.sorted()[8]
            let bright = around + 0.4 * max(20, body - around)
            isLine = { backdrop($0, $1) > bright }
        }

        // Edge points from the middle of the ball, along and across the flight.
        var points: [Point] = []
        for i in 0..<rays {
            let a = 2 * Double.pi * (Double(i) + 0.5) / Double(rays)
            let dir = (x: cos(a) * heading.x - sin(a) * heading.y, y: cos(a) * heading.y + sin(a) * heading.x)
            let reach = ball.reach((cos(a), sin(a)))
            guard let d = crossing(image, ball, dir, from: from * reach, to: to * reach, body: body, isLine: isLine) else { continue }
            let p = scaled(d * dir.x, d * dir.y, by: 1 / stretch)
            points.append((p.x * heading.x + p.y * heading.y, p.y * heading.x - p.x * heading.y))
        }
        guard points.count >= rays / 2 else { return nil }

        // Start from the shape that most points agree with, then keep to those that agree and drop what is
        // in the way. Tried are the shape so far, with more or less smear, and circles through three points.
        let close = max(0.7, 0.04 * ball.radius)
        var model = ball, most = -1
        func attempt(_ shape: Outline) {
            let agree = points.reduce(0) { $0 + (abs(shape.offset($1).0) <= 1.5 * close ? 1 : 0) }
            if agree > most { most = agree; model = shape }
        }
        for half in [ball.half, 0, 0.15 * ball.radius, 0.3 * ball.radius, 0.5 * ball.radius] { attempt(Outline(x: 0, y: 0, radius: ball.radius, half: half)) }
        for i in points.indices {
            for gap in [points.count / 4, points.count / 3, points.count * 5 / 12] {
                if let circle = through(points[i], points[(i + gap) % points.count], points[(i + 2 * gap) % points.count]),
                   hypot(circle.x, circle.y) < ball.radius, circle.radius > from * ball.radius, circle.radius < to * ball.radius { attempt(circle) }
            }
        }

        var kept: [Point] = []
        for round in 0..<8 {
            let errors = points.map { abs(model.offset($0).0) }
            let typical = errors.sorted()[errors.count / 2]
            let slack = max(close, min(2 * typical, round < 5 ? .infinity : 0.08 * ball.radius))
            kept = zip(points, errors).filter { $0.1 <= slack }.map { $0.0 }
            let rows = kept.map { p -> (row: [Double], distance: Double) in
                let (error, out) = model.offset(p)
                return ([1, out.x, out.y, abs(out.x)], error)
            }
            guard kept.count >= rays / 3, var change = solve(rows, 4) else { return nil }
            if model.half + change[3] < 0 { change = (solve(rows, 3) ?? [0, 0, 0]) + [-model.half] }
            model = Outline(x: model.x + change[1], y: model.y + change[2], radius: model.radius + change[0], half: min(1.5 * ball.radius, model.half + change[3]))
            guard model.radius > 0 else { return nil }
        }
        var quarters = [0, 0, 0, 0]
        for p in kept {
            let (_, out) = model.offset(p)
            quarters[abs(out.x) > abs(out.y) ? (out.x > 0 ? 0 : 1) : (out.y > 0 ? 2 : 3)] += 1
        }
        guard needed == 0 || (quarters.min()! >= needed && kept.count >= minAgreeing) else { return nil }
        let middle = scaled(model.x * heading.x - model.y * heading.y, model.x * heading.y + model.y * heading.x, by: stretch)
        return Outline(x: ball.x + middle.x, y: ball.y + middle.y, radius: model.radius, half: model.half)
    }

    private static func through(_ a: Point, _ b: Point, _ c: Point) -> Outline? {
        let bx = b.x - a.x, by = b.y - a.y, cx = c.x - a.x, cy = c.y - a.y, d = 2 * (bx * cy - by * cx)
        guard abs(d) > 1e-6 else { return nil }
        let bb = bx * bx + by * by, cc = cx * cx + cy * cy
        let x = (cy * bb - by * cc) / d, y = (bx * cc - cx * bb) / d
        return Outline(x: a.x + x, y: a.y + y, radius: hypot(x, y), half: 0)
    }

    /// Least squares for the numbers that describe the outline.
    private static func solve(_ points: [(row: [Double], distance: Double)], _ size: Int) -> [Double]? {
        var m = [[Double]](repeating: [Double](repeating: 0, count: size + 1), count: size)
        for p in points {
            for i in 0..<size {
                for j in 0..<size { m[i][j] += p.row[i] * p.row[j] }
                m[i][size] += p.row[i] * p.distance
            }
        }
        for i in 0..<size {
            guard let top = (i..<size).max(by: { abs(m[$0][i]) < abs(m[$1][i]) }), abs(m[top][i]) > 1e-3 else { return nil }
            m.swapAt(i, top)
            for r in 0..<size where r != i {
                let k = m[r][i] / m[i][i]
                for c in i...size { m[r][c] -= k * m[i][c] }
            }
        }
        return (0..<size).map { m[$0][size] / m[$0][$0] }
    }

    /// Distance along a ray to the ball's edge.
    private static func crossing(_ image: Luma, _ ball: Outline, _ dir: Point, from: Double, to: Double, body: Double,
                                 isLine: ((Double, Double) -> Bool)?) -> Double? {
        let step = 0.5, width = max(2, 0.12 * ball.radius)
        let w = max(4, Int((width / step).rounded()))
        let start = max(0, from - 1.5 * width)
        var total = [0.0], values: [Double] = []
        for d in stride(from: start, through: to + 1.5 * width, by: step) {
            let px = ball.x + d * dir.x, py = ball.y + d * dir.y
            guard let v = image.value(px, py), d < 0.7 * ball.radius || isLine?(px, py) != true else { break }
            values.append(v)
            total.append(total[total.count - 1] + v)
        }
        let n = values.count
        func mean(_ a: Int, _ b: Int) -> Double { return (total[b] - total[a]) / Double(b - a) }
        let far = w * 3 / 2, near = max(1, w / 2)
        guard n - far > far else { return nil }
        let falls = (far..<(n - far)).map { mean($0 - far, $0 - near) - mean($0 + near + 1, $0 + far + 1) }
        guard let best = falls.max(), best > 8 else { return nil }
        // A ball darkens towards its rim and has dots, so take the outermost clear fall, not the steepest.
        guard var i = falls.lastIndex(where: { $0 > 0.35 * best }) else { return nil }
        while i > 0 && falls[i - 1] >= falls[i] { i -= 1 }
        let at = i + far
        // Half-way in light from the ball's rim to the backdrop, or in brightness from its middle, if lower:
        // the picture shows less of the light of an over-exposed ball than there was.
        let rim = mean(at - far, at - near), outside = mean(at + near + 1, at + far + 1)
        let half = pow((pow(rim, 2.2) + pow(outside, 2.2)) / 2, 1 / 2.2)
        let level = min(half, max((body + outside) / 2, (rim + outside) / 2))
        for i in stride(from: at + far - 1, through: at - far, by: -1) where values[i] >= level && values[i + 1] < level {
            return start + (Double(i) + (values[i] - level) / (values[i] - values[i + 1])) * step
        }
        return nil
    }

    /// Length of the smear: how far the light takes to fall at the front and back of the ball.
    private static func blur(_ image: Luma, _ ball: Outline, _ heading: Point) -> Double {
        var lengths: [Double] = []
        for end in [1.0, -1.0] {
            for degrees in [-20.0, -10, 0, 10, 20] {
                let a = degrees * .pi / 180
                let dir = (x: end * (cos(a) * heading.x - sin(a) * heading.y), y: end * (cos(a) * heading.y + sin(a) * heading.x))
                let profile = stride(from: 0.3, through: 1.7, by: 0.5 / ball.radius).compactMap {
                    image.value(ball.x + $0 * ball.radius * dir.x, ball.y + $0 * ball.radius * dir.y).map(Luma.light)
                }
                guard profile.count > 12 else { continue }
                let outer = profile.suffix(profile.count / 5).sorted(), low = outer[outer.count / 2]
                let rim = Int(0.7 * ball.radius / 0.5)
                var length = 0.3 * ball.radius
                // The ball darkens towards its rim, so compare with the light just inside the smear, which
                // takes a few rounds to find.
                for _ in 0..<4 {
                    let inside = max(1, min(rim, Int(Double(rim) - length - 1)))
                    guard inside + 1 < profile.count else { break }
                    let high = (profile[inside - 1] + profile[inside] + profile[inside + 1]) / 3
                    // Between a quarter and three quarters of the way, which is half of the smear.
                    guard high - low > 0.03, let last = profile.lastIndex(where: { $0 > low + 0.75 * (high - low) }),
                          let end = profile[last...].firstIndex(where: { $0 < low + 0.25 * (high - low) }) else { length = -1; break }
                    length = Double(end - last)
                }
                if length > 0 { lengths.append(length / cos(a)) }
            }
        }
        lengths.sort()
        return lengths.isEmpty ? 0 : lengths[lengths.count / 2]
    }

    /// Compares each spot with the ball around it, so shade on the underside is not mistaken for a dot and
    /// dots that fast spin has smeared to grey still show.
    static func dots(_ image: Luma, x: Double, y: Double, radius: Double, blurLength: Double, heading: Point) -> [Point] {
        let reach = radius + 1
        let x0 = max(0, Int((x - reach).rounded(.down))), x1 = min(image.width - 1, Int((x + reach).rounded(.up)))
        let y0 = max(0, Int((y - reach).rounded(.down))), y1 = min(image.height - 1, Int((y + reach).rounded(.up)))
        let w = x1 - x0 + 1, h = y1 - y0 + 1
        guard w > 4, h > 4 else { return [] }

        // The leading and trailing edges blend into the backdrop and would pass for dots.
        let rimAcross = 0.97 * radius, rimAlong = max(0.5 * radius, rimAcross - 0.1 * blurLength)
        // Running totals of luma and of pixels on the ball, for quick averages over any rectangle.
        var total = [Int](repeating: 0, count: (w + 1) * (h + 1))
        var area = total
        var onBall = [Bool](repeating: false, count: w * h)
        for py in 0..<h {
            for px in 0..<w {
                let dx = Double(x0 + px) - x, dy = Double(y0 + py) - y
                let u = (dx * heading.x + dy * heading.y) / rimAlong, v = (dy * heading.x - dx * heading.y) / rimAcross
                let inside = u * u + v * v <= 1
                onBall[py * w + px] = inside
                let i = (py + 1) * (w + 1) + px + 1
                total[i] = (inside ? image.at(x0 + px, y0 + py) : 0) + total[i - 1] + total[i - w - 1] - total[i - w - 2]
                area[i] = (inside ? 1 : 0) + area[i - 1] + area[i - w - 1] - area[i - w - 2]
            }
        }
        func mean(_ px: Int, _ py: Int, _ r: Int) -> Double {
            let l = max(0, px - r), rr = min(w, px + r + 1), t = max(0, py - r), b = min(h, py + r + 1)
            func sum(_ s: [Int]) -> Int { return s[b * (w + 1) + rr] - s[b * (w + 1) + l] - s[t * (w + 1) + rr] + s[t * (w + 1) + l] }
            return Double(sum(total)) / Double(max(1, sum(area)))
        }
        let inner = max(1, Int(0.08 * radius)), outer = max(3, Int((0.35 * radius).rounded()))
        var contrast = [Double](repeating: 0, count: w * h)
        var window = [UInt8](repeating: 0, count: w * h)
        for py in 0..<h {
            for px in 0..<w where onBall[py * w + px] {
                let around = mean(px, py, outer)
                contrast[py * w + px] = (around - mean(px, py, inner)) / max(20, around)
                if contrast[py * w + px] >= 0.10 { window[py * w + px] = 1 }
            }
        }
        // A dot spans up to 0.22 radii, and looks bigger by the size of the inner square.
        let widest = 0.22 * radius + Double(inner)
        let largest = .pi * widest * (widest + blurLength / 2), smallest = max(4, .pi * radius * radius * 0.004)
        var dots: [Point] = []
        // Weighted by darkness, which finds the middle of a smeared dot.
        func add(_ pixels: [Int]) {
            var sx = 0.0, sy = 0.0, weight = 0.0
            for p in pixels {
                sx += contrast[p] * Double(p % w)
                sy += contrast[p] * Double(p / w)
                weight += contrast[p]
            }
            dots.append((Double(x0) + sx / weight, Double(y0) + sy / weight))
        }
        var cores = [UInt8](repeating: 0, count: w * h)
        BallTracker.components(&window, w, h) { pixels in
            guard Double(pixels.count) >= smallest else { return }
            // Two dots side by side run into one another; each still has a dark core of its own.
            let darkest = pixels.map { contrast[$0] }.max()!
            for p in pixels where contrast[p] >= 0.75 * darkest { cores[p] = 1 }
            var parts: [[Int]] = []
            BallTracker.components(&cores, w, h, within: pixels) { if $0.count >= 4 { parts.append($0) } }
            if parts.count > 1 { parts.forEach(add) } else if Double(pixels.count) <= largest { add(pixels) }
        }
        return dots
    }
}
