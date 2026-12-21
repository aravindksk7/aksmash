import Foundation

/// Which side of the phone is up in the picture, named as AVCaptureVideoOrientation names them.
public enum PictureOrientation {
    case landscapeRight, landscapeLeft, portrait, portraitUpsideDown
}

/// Turns gravity as CoreMotion measures it (x to the phone's right side, y to its top, z out of the screen)
/// into the picture's axes: right, up, and towards the viewer. Mirrors `CameraModel` in src/core/types.ts.
public func gravityInPicture(_ g: (Double, Double, Double), _ orientation: PictureOrientation) -> [Double] {
    switch orientation {
    case .landscapeRight: return [-g.1, g.0, g.2]
    case .landscapeLeft: return [g.1, -g.0, g.2]
    case .portrait: return [g.0, g.1, g.2]
    case .portraitUpsideDown: return [-g.0, -g.1, g.2]
    }
}

/// The lens in pixels of the picture. Mirrors `CameraIntrinsics` in src/core/types.ts.
public struct LensIntrinsics {
    public let fx: Double
    public let fy: Double
    public let cx: Double
    public let cy: Double
    /// "calibrated" when the camera reported it, "fov" when worked out from the field of view.
    public let source: String

    public var dictionary: [String: Any] {
        return ["fx": fx, "fy": fy, "cx": cx, "cy": cy, "source": source]
    }

    /// The matrix the camera sent with a frame, if it fits this picture. Apple does not say how it relates to a
    /// picture that was turned or scaled, so one that disagrees with the field of view is not used.
    public static func trusted(_ matrix: (Double, Double, Double, Double)?, width: Int, height: Int, fovFocal: Double) -> LensIntrinsics {
        let w = Double(width), h = Double(height)
        if let (fx, fy, cx, cy) = matrix,
           abs(fx / fovFocal - 1) < 0.15, abs(fy / fovFocal - 1) < 0.15,
           abs(cx - w / 2) < 0.1 * w, abs(cy - h / 2) < 0.1 * h {
            return LensIntrinsics(fx: fx, fy: fy, cx: cx, cy: cy, source: "calibrated")
        }
        return LensIntrinsics(fx: fovFocal, fy: fovFocal, cx: w / 2, cy: h / 2, source: "fov")
    }
}
