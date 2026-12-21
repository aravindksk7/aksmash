import Foundation

/// Tells whether the lamps flicker with the mains, which makes the ball brighter in some frames than others.
/// Works on the brightness of horizontal bands of the picture over 24 frames: a tenth of a second at 240 fps,
/// which holds a whole number of swings of both 50 Hz lamps (100 a second) and 60 Hz lamps (120 a second).
public struct FlickerMeter {
    public static let bandCount = 16
    private static let frameCount = 24
    /// Peak-to-peak swing, as a share of the brightness, that is worth a warning.
    private static let limit = 0.12
    private var frames: [[Double]] = []

    public init() {}

    public mutating func reset() {
        frames.removeAll()
    }

    /// Takes one frame's band brightnesses. Returns a verdict on every 24th consecutive frame, else nil.
    public mutating func add(_ bands: [Double], fps: Double) -> Bool? {
        // At other rates these lamps look steady or swing at some other speed.
        guard abs(fps - 240) < 1 else { return nil }
        frames.append(bands)
        guard frames.count == FlickerMeter.frameCount else { return nil }
        defer { frames.removeAll() }
        return bands.indices.contains { band in
            let values = frames.map { $0[band] }
            let mean = values.reduce(0, +) / Double(values.count)
            return mean > 1 && max(swing(values, cycles: 10), swing(values, cycles: 12)) > FlickerMeter.limit * mean
        }
    }

    /// Peak-to-peak size of the wave that repeats `cycles` times over the values.
    private func swing(_ values: [Double], cycles: Int) -> Double {
        let n = values.count
        var re = 0.0, im = 0.0
        for (i, v) in values.enumerated() {
            let angle = 2 * Double.pi * Double(cycles * i) / Double(n)
            re += v * cos(angle)
            im += v * sin(angle)
        }
        // At two frames a cycle there is no second, mirrored half of the wave to count.
        let share = cycles * 2 == n ? 2.0 : 4.0
        return share * (re * re + im * im).squareRoot() / Double(n)
    }
}
