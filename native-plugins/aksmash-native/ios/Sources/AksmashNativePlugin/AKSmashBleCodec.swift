import Foundation

public enum AKSmashSpinType: UInt8 {
    case topspin = 0
    case backspin = 1
    case sidespin = 2
    case mixed = 3
    case noSpin = 4

    public var label: String {
        switch self {
        case .topspin: return "topspin"
        case .backspin: return "backspin"
        case .sidespin: return "sidespin"
        case .mixed: return "mixed"
        case .noSpin: return "no-spin"
        }
    }

    public static func from(label: String) -> AKSmashSpinType {
        switch label {
        case "topspin": return .topspin
        case "backspin": return .backspin
        case "sidespin": return .sidespin
        case "mixed": return .mixed
        default: return .noSpin
        }
    }
}

public enum AKSmashRemoteCommand: UInt8 {
    case startCapture = 0x10
    case stopCapture = 0x11
    case resetSession = 0x12
    case ping = 0x13

    public var label: String {
        switch self {
        case .startCapture: return "START_CAPTURE"
        case .stopCapture: return "STOP_CAPTURE"
        case .resetSession: return "RESET_SESSION"
        case .ping: return "PING"
        }
    }
}

public struct AKSmashShotPayload {
    public let id: String
    public let timestampMs: Double
    public let speedKmh: Double
    public let speedMph: Double
    public let spinRps: Double
    public let spinAxisDeg: Double
    public let spinType: AKSmashSpinType
    public let powerScore: Double
    public let spinEffect: Double
    public let energyMj: Double
    public let launchAngleDeg: Double
    public let netClearanceCm: Double
    public let confidence: Double
    public let fps: Int
    public let source: String

    public func toDictionary() -> [String: Any] {
        return [
            "id": id,
            "timestampMs": timestampMs,
            "speedKmh": speedKmh,
            "speedMph": speedMph,
            "spinRps": spinRps,
            "spinAxisDeg": spinAxisDeg,
            "spinType": spinType.label,
            "powerScore": powerScore,
            "spinEffect": spinEffect,
            "energyMj": energyMj,
            "launchAngleDeg": launchAngleDeg,
            "netClearanceCm": netClearanceCm,
            "confidence": confidence,
            "fps": fps,
            "source": source,
        ]
    }
}

/// Byte-for-byte mirror of src/core/bleCodec.ts (20-byte Big-Endian + CRC-8-CCITT 0x07).
public enum AKSmashBleCodec {
    public static let serviceUUID = "A4530001-5A4B-4D53-4821-000000000001"
    public static let shotCharUUID = "A4530002-5A4B-4D53-4821-000000000001"
    public static let statusCharUUID = "A4530003-5A4B-4D53-4821-000000000001"
    public static let commandCharUUID = "A4530004-5A4B-4D53-4821-000000000001"

    public static let packetVersion: UInt8 = 0x01
    public static let packetLength: Int = 20

    public static func crc8(_ bytes: [UInt8]) -> UInt8 {
        var crc: UInt8 = 0x00
        for byte in bytes {
            crc ^= byte
            for _ in 0..<8 {
                if (crc & 0x80) != 0 {
                    crc = (crc << 1) ^ 0x07
                } else {
                    crc = crc << 1
                }
            }
        }
        return crc
    }

    public static func encodeShot(_ shot: AKSmashShotPayload) -> Data {
        var bytes = [UInt8](repeating: 0, count: packetLength)
        bytes[0] = packetVersion
        bytes[1] = shot.spinType.rawValue & 0x07

        writeUInt16BE(&bytes, offset: 2, value: clampU16(shot.speedKmh * 100.0))
        writeUInt16BE(&bytes, offset: 4, value: clampU16(shot.spinRps * 100.0))
        writeInt16BE(&bytes, offset: 6, value: clampI16(shot.spinAxisDeg * 10.0, min: -1800, max: 1800))
        writeUInt16BE(&bytes, offset: 8, value: clampU16(shot.powerScore * 10.0))
        writeUInt16BE(&bytes, offset: 10, value: clampU16(shot.spinEffect * 10.0))
        writeInt16BE(&bytes, offset: 12, value: clampI16(shot.launchAngleDeg * 10.0, min: -900, max: 900))
        writeInt16BE(&bytes, offset: 14, value: clampI16(shot.netClearanceCm * 10.0, min: -32768, max: 32767))
        bytes[16] = UInt8(max(0, min(100, Int((shot.confidence * 100.0).rounded()))))
        writeUInt16BE(&bytes, offset: 17, value: UInt16(max(30, min(480, shot.fps))))
        bytes[19] = crc8(Array(bytes[0..<19]))

        return Data(bytes)
    }

    public static func decodeShot(_ data: Data) -> AKSmashShotPayload? {
        let bytes = [UInt8](data)
        guard bytes.count == packetLength else { return nil }
        guard bytes[0] == packetVersion else { return nil }
        guard bytes[19] == crc8(Array(bytes[0..<19])) else { return nil }

        let spinType = AKSmashSpinType(rawValue: bytes[1] & 0x07) ?? .noSpin
        let speedKmh = (Double(readUInt16BE(bytes, offset: 2)) / 100.0 * 10).rounded() / 10
        let spinRps = (Double(readUInt16BE(bytes, offset: 4)) / 100.0 * 10).rounded() / 10
        let spinAxisDeg = (Double(readInt16BE(bytes, offset: 6)) / 10.0 * 10).rounded() / 10
        let powerScore = (Double(readUInt16BE(bytes, offset: 8)) / 10.0 * 10).rounded() / 10
        let spinEffect = (Double(readUInt16BE(bytes, offset: 10)) / 10.0 * 10).rounded() / 10
        let launchAngleDeg = (Double(readInt16BE(bytes, offset: 12)) / 10.0 * 10).rounded() / 10
        let netClearanceCm = (Double(readInt16BE(bytes, offset: 14)) / 10.0 * 10).rounded() / 10
        let confidence = (Double(bytes[16]) / 100.0 * 100).rounded() / 100
        let fps = Int(readUInt16BE(bytes, offset: 17))

        let speedMs = speedKmh / 3.6
        let omega = 2.0 * Double.pi * spinRps
        let mass = 0.0027
        let r = 0.02
        let energyMj = ((0.5 * mass * speedMs * speedMs + 0.5 * ((2.0 / 3.0) * mass * r * r) * omega * omega) * 1000.0 * 10).rounded() / 10

        return AKSmashShotPayload(
            id: "ble-\(UUID().uuidString.prefix(8))",
            timestampMs: Date().timeIntervalSince1970 * 1000.0,
            speedKmh: speedKmh,
            speedMph: (speedKmh * 0.621371192 * 10).rounded() / 10,
            spinRps: spinRps,
            spinAxisDeg: spinAxisDeg,
            spinType: spinType,
            powerScore: powerScore,
            spinEffect: spinEffect,
            energyMj: energyMj,
            launchAngleDeg: launchAngleDeg,
            netClearanceCm: netClearanceCm,
            confidence: confidence,
            fps: fps,
            source: "native-ble"
        )
    }

    public static func decodeCommand(_ data: Data) -> AKSmashRemoteCommand? {
        let bytes = [UInt8](data)
        guard bytes.count >= 2 else { return nil }
        guard bytes[1] == crc8([bytes[0]]) else { return nil }
        return AKSmashRemoteCommand(rawValue: bytes[0])
    }

    public static func dataFromHex(_ hex: String) -> Data? {
        let clean = hex.filter { $0.isHexDigit }
        guard clean.count % 2 == 0 else { return nil }
        var bytes = [UInt8]()
        bytes.reserveCapacity(clean.count / 2)
        var idx = clean.startIndex
        while idx < clean.endIndex {
            let next = clean.index(idx, offsetBy: 2)
            guard let b = UInt8(clean[idx..<next], radix: 16) else { return nil }
            bytes.append(b)
            idx = next
        }
        return Data(bytes)
    }

    private static func clampU16(_ v: Double) -> UInt16 {
        return UInt16(max(0, min(65535, Int(v.rounded()))))
    }

    private static func clampI16(_ v: Double, min lo: Int, max hi: Int) -> Int16 {
        return Int16(max(lo, min(hi, Int(v.rounded()))))
    }

    private static func writeUInt16BE(_ bytes: inout [UInt8], offset: Int, value: UInt16) {
        bytes[offset] = UInt8((value >> 8) & 0xff)
        bytes[offset + 1] = UInt8(value & 0xff)
    }

    private static func writeInt16BE(_ bytes: inout [UInt8], offset: Int, value: Int16) {
        writeUInt16BE(&bytes, offset: offset, value: UInt16(bitPattern: value))
    }

    private static func readUInt16BE(_ bytes: [UInt8], offset: Int) -> UInt16 {
        return (UInt16(bytes[offset]) << 8) | UInt16(bytes[offset + 1])
    }

    private static func readInt16BE(_ bytes: [UInt8], offset: Int) -> Int16 {
        return Int16(bitPattern: readUInt16BE(bytes, offset: offset))
    }
}
