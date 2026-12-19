import Foundation
import CoreVideo
import simd

public struct AKSmashCalibration {
    public var pixelsPerMeter: Double
    public var tableYpx: Double
    public var netXpx: Double
    public var netTopYpx: Double
    public var tiltAngleRad: Double
    public var ballRadiusPx: Double
    public var isValid: Bool

    public static let defaultProfile = AKSmashCalibration(
        pixelsPerMeter: 580.0,
        tableYpx: 840.0,
        netXpx: 960.0,
        netTopYpx: 752.0,
        tiltAngleRad: 0.0,
        ballRadiusPx: 11.6,
        isValid: true
    )

    public func pixelToMeters(x: Double, y: Double) -> (xM: Double, yM: Double) {
        guard isValid, pixelsPerMeter > 0 else { return (0, 0) }
        let dx = x - netXpx
        let dy = y - tableYpx
        let c = cos(-tiltAngleRad)
        let s = sin(-tiltAngleRad)
        let rx = dx * c - dy * s
        let ry = dx * s + dy * c
        return (rx / pixelsPerMeter, -ry / pixelsPerMeter)
    }
}

private struct FrameBallSample {
    let timestampSec: Double
    let xPx: Double
    let yPx: Double
    let radiusPx: Double
    let dots: [SIMD3<Double>]
}

/// Real-time 240fps zero-copy luma-plane ball & Spinsight dot tracker.
public final class BallSpinEngine {
    public var calibration: AKSmashCalibration = .defaultProfile
    public var ballMarkingsMode: String = "spinsight-dotted"
    public var targetFps: Int = 240

    private let massKg = 0.0027
    private let radiusM = 0.02
    private let netHeightM = 0.1525

    private var activeSamples: [FrameBallSample] = []
    private var missedFrames = 0
    private var lastShotEmitTimeSec: Double = 0
    private let cooldownSec: Double = 0.45

    public var currentTrackingState: String {
        if !activeSamples.isEmpty { return "tracking" }
        return "searching"
    }

    public init() {}

    public func reset() {
        activeSamples.removeAll()
        missedFrames = 0
    }

    public func processPixelBuffer(_ pixelBuffer: CVPixelBuffer, timestampSec: Double) -> AKSmashShotPayload? {
        CVPixelBufferLockBaseAddress(pixelBuffer, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, .readOnly) }

        guard let basePtr = CVPixelBufferGetBaseAddressOfPlane(pixelBuffer, 0) else { return nil }
        let width = CVPixelBufferGetWidthOfPlane(pixelBuffer, 0)
        let height = CVPixelBufferGetHeightOfPlane(pixelBuffer, 0)
        let bytesPerRow = CVPixelBufferGetBytesPerRowOfPlane(pixelBuffer, 0)
        let luma = basePtr.assumingMemoryBound(to: UInt8.self)

        // Coarse stride-4 scan for bright white ball cluster above table surface
        let stride = 4
        let yStart = max(0, Int(Double(height) * 0.12))
        let yEnd = min(height, Int(calibration.tableYpx + 40))

        var minX = width
        var maxX = 0
        var minY = height
        var maxY = 0
        var brightCount = 0

        for y in Swift.stride(from: yStart, to: yEnd, by: stride) {
            let row = luma.advanced(by: y * bytesPerRow)
            for x in Swift.stride(from: 0, to: width, by: stride) {
                if row[x] >= 205 {
                    brightCount += 1
                    if x < minX { minX = x }
                    if x > maxX { maxX = x }
                    if y < minY { minY = y }
                    if y > maxY { maxY = y }
                }
            }
        }

        let detected = brightCount >= 6 && (maxX - minX) >= 8 && (maxX - minX) <= Int(Double(width) * 0.25)

        if detected {
            let cx = Double(minX + maxX) * 0.5
            let cy = Double(minY + maxY) * 0.5
            let radiusPx = max(6.0, Double((maxX - minX) + (maxY - minY)) * 0.25)

            let dots = ballMarkingsMode == "spinsight-dotted"
                ? extractHemisphereDots(luma: luma, bytesPerRow: bytesPerRow, width: width, height: height, cx: cx, cy: cy, radius: radiusPx)
                : []

            activeSamples.append(FrameBallSample(
                timestampSec: timestampSec,
                xPx: cx,
                yPx: cy,
                radiusPx: radiusPx,
                dots: dots
            ))
            missedFrames = 0

            if activeSamples.count >= 48 {
                return finalizeStroke(nowSec: timestampSec)
            }
        } else if !activeSamples.isEmpty {
            missedFrames += 1
            if missedFrames >= 5 {
                return finalizeStroke(nowSec: timestampSec)
            }
        }

        return nil
    }

    private func extractHemisphereDots(
        luma: UnsafePointer<UInt8>,
        bytesPerRow: Int,
        width: Int,
        height: Int,
        cx: Double,
        cy: Double,
        radius: Double
    ) -> [SIMD3<Double>] {
        let minX = max(0, Int(floor(cx - radius)))
        let maxX = min(width - 1, Int(ceil(cx + radius)))
        let minY = max(0, Int(floor(cy - radius)))
        let maxY = min(height - 1, Int(ceil(cy + radius)))
        let sw = maxX - minX + 1
        let sh = maxY - minY + 1
        guard sw > 4, sh > 4 else { return [] }

        var mask = [Bool](repeating: false, count: sw * sh)
        var visited = [Bool](repeating: false, count: sw * sh)
        let innerR2 = (radius * 0.86) * (radius * 0.86)

        for sy in 0..<sh {
            let y = minY + sy
            let row = luma.advanced(by: y * bytesPerRow)
            for sx in 0..<sw {
                let x = minX + sx
                let dx = Double(x) - cx
                let dy = Double(y) - cy
                if dx * dx + dy * dy <= innerR2 && row[x] <= 95 {
                    mask[sy * sw + sx] = true
                }
            }
        }

        var dots3D: [SIMD3<Double>] = []
        var stack: [Int] = []

        for sy in 0..<sh {
            for sx in 0..<sw {
                let p = sy * sw + sx
                if !mask[p] || visited[p] { continue }
                visited[p] = true
                stack.append(p)
                var sxSum = 0.0
                var sySum = 0.0
                var count = 0

                while let cur = stack.popLast() {
                    let ly = cur / sw
                    let lx = cur - ly * sw
                    sxSum += Double(minX + lx)
                    sySum += Double(minY + ly)
                    count += 1

                    let neighbors = [(lx - 1, ly), (lx + 1, ly), (lx, ly - 1), (lx, ly + 1)]
                    for (nx, ny) in neighbors where nx >= 0 && nx < sw && ny >= 0 && ny < sh {
                        let np = ny * sw + nx
                        if mask[np] && !visited[np] {
                            visited[np] = true
                            stack.append(np)
                        }
                    }
                }

                if count >= 3 {
                    let u = (sxSum / Double(count) - cx) / radius
                    let v = -(sySum / Double(count) - cy) / radius
                    let r2 = u * u + v * v
                    if r2 <= 0.96 {
                        dots3D.append(SIMD3<Double>(u, v, sqrt(max(0.0, 1.0 - r2))))
                    }
                }
            }
        }
        return dots3D
    }

    private func finalizeStroke(nowSec: Double) -> AKSmashShotPayload? {
        let samples = activeSamples
        activeSamples.removeAll()
        missedFrames = 0

        guard samples.count >= 6 else { return nil }
        guard (nowSec - lastShotEmitTimeSec) >= cooldownSec else { return nil }

        var vxList: [Double] = []
        var vyList: [Double] = []
        var netHeights: [Double] = []

        for i in 0..<samples.count {
            let p = calibration.pixelToMeters(x: samples[i].xPx, y: samples[i].yPx)
            if abs(p.xM) < 0.35 {
                netHeights.append(p.yM - netHeightM)
            }
            if i > 0 {
                let dt = samples[i].timestampSec - samples[i - 1].timestampSec
                if dt > 1e-4 {
                    let prev = calibration.pixelToMeters(x: samples[i - 1].xPx, y: samples[i - 1].yPx)
                    vxList.append((p.xM - prev.xM) / dt)
                    vyList.append((p.yM - prev.yM) / dt)
                }
            }
        }

        let vx = median(vxList)
        let vy = median(vyList)
        let speedMs = hypot(vx, vy)
        guard speedMs >= 2.0 && speedMs <= 45.0 else { return nil }

        let speedKmh = (speedMs * 3.6 * 10).rounded() / 10
        let speedMph = (speedKmh * 0.621371192 * 10).rounded() / 10
        let launchAngleDeg = (atan2(vy, max(abs(vx), 1e-6)) * 180.0 / Double.pi * 10).rounded() / 10
        let netClearanceCm = (median(netHeights) * 100.0 * 10).rounded() / 10

        let (spinRps, spinAxisDeg, spinType, confidence) = estimateSpin(samples: samples)
        let omega = 2.0 * Double.pi * spinRps
        let et = 0.5 * massKg * speedMs * speedMs
        let er = 0.5 * ((2.0 / 3.0) * massKg * radiusM * radiusM) * omega * omega
        let energyMj = ((et + er) * 1000.0 * 10).rounded() / 10

        let spinRatio = speedMs > 0.5 ? (omega * radiusM) / speedMs : 0
        let spinEffect = (min(120.0, max(0.0, 0.65 * (spinRps / 140.0) * 100.0 + 0.35 * min(120.0, spinRatio * 100.0))) * 10).rounded() / 10
        let powerScore = (min(120.0, max(0.0, 0.58 * (speedKmh / 110.0) * 100.0 + 0.42 * (spinRps / 130.0) * 100.0)) * 10).rounded() / 10

        lastShotEmitTimeSec = nowSec

        return AKSmashShotPayload(
            id: "cam-\(UUID().uuidString.prefix(8))",
            timestampMs: nowSec * 1000.0,
            speedKmh: speedKmh,
            speedMph: speedMph,
            spinRps: (spinRps * 10).rounded() / 10,
            spinAxisDeg: (spinAxisDeg * 10).rounded() / 10,
            spinType: spinType,
            powerScore: powerScore,
            spinEffect: spinEffect,
            energyMj: energyMj,
            launchAngleDeg: launchAngleDeg,
            netClearanceCm: netClearanceCm,
            confidence: (confidence * 100).rounded() / 100,
            fps: targetFps,
            source: "native-camera"
        )
    }

    private func estimateSpin(samples: [FrameBallSample]) -> (Double, Double, AKSmashSpinType, Double) {
        var omegas: [SIMD3<Double>] = []

        for i in 1..<samples.count {
            let a = samples[i - 1]
            let b = samples[i]
            let dt = b.timestampSec - a.timestampSec
            guard dt > 1e-4, a.dots.count >= 2, b.dots.count >= 2 else { continue }

            var frameOmegaSum = SIMD3<Double>(0, 0, 0)
            var pairs = 0

            for da in a.dots {
                var bestDist = 1.1
                var bestDb: SIMD3<Double>?
                for db in b.dots {
                    let dist = simd_length(da - db)
                    if dist < bestDist {
                        bestDist = dist
                        bestDb = db
                    }
                }
                if let db = bestDb {
                    let axis = simd_cross(da, db)
                    let axisLen = simd_length(axis)
                    let cosAng = max(-1.0, min(1.0, simd_dot(da, db)))
                    let ang = acos(cosAng)
                    if axisLen > 1e-4 && ang > 1e-3 && ang < 1.6 {
                        frameOmegaSum += (axis / axisLen) * (ang / dt)
                        pairs += 1
                    }
                }
            }

            if pairs >= 2 {
                omegas.append(frameOmegaSum / Double(pairs))
            }
        }

        guard !omegas.isEmpty else {
            return (0, 0, .noSpin, 0.35)
        }

        let wx = median(omegas.map { $0.x })
        let wy = median(omegas.map { $0.y })
        let wz = median(omegas.map { $0.z })
        let w = SIMD3<Double>(wx, wy, wz)
        let mag = simd_length(w)
        let rps = mag / (2.0 * Double.pi)

        if rps < 8.0 {
            return (rps, 0, .noSpin, 0.72)
        }

        let axis = w / max(mag, 1e-6)
        let flightDir = (samples.last!.xPx - samples.first!.xPx) >= 0 ? 1.0 : -1.0
        let axisDeg = atan2(axis.y, -axis.z * flightDir) * 180.0 / Double.pi
        let absDeg = abs(axisDeg)

        let spinType: AKSmashSpinType
        if absDeg <= 35 { spinType = .topspin }
        else if absDeg >= 145 { spinType = .backspin }
        else if absDeg >= 55 && absDeg <= 125 { spinType = .sidespin }
        else { spinType = .mixed }

        let conf = min(0.98, max(0.45, Double(omegas.count) / Double(max(1, samples.count - 1))))
        return (rps, axisDeg, spinType, conf)
    }

    private func median(_ values: [Double]) -> Double {
        guard !values.isEmpty else { return 0 }
        let sorted = values.sorted()
        let mid = sorted.count / 2
        return sorted.count % 2 == 0 ? (sorted[mid - 1] + sorted[mid]) * 0.5 : sorted[mid]
    }
}
