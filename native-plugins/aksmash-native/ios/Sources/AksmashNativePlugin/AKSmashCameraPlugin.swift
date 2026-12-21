import Foundation
import AVFoundation
import CoreMotion
import Capacitor
import CoreImage
import UIKit
import simd

/// Streams camera frames into `BallTracker` and hands finished strokes to the web app, which turns
/// them into speed and spin. Session, tracker and settings are only touched on `visionQueue`; finished
/// strokes are handed, as values, to `strokeQueue` for sending.
@objc(AKSmashCameraPlugin)
public class AKSmashCameraPlugin: CAPPlugin, CAPBridgedPlugin, AVCaptureVideoDataOutputSampleBufferDelegate {
    public let identifier = "AKSmashCameraPlugin"
    public let jsName = "AKSmashCamera"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getCapabilities", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startCapture", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopCapture", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setUpWithBall", returnType: CAPPluginReturnPromise),
    ]

    private let captureSession = AVCaptureSession()
    private let videoOutput = AVCaptureVideoDataOutput()
    private let visionQueue = DispatchQueue(label: "com.aksmash.vision", qos: .userInteractive)
    private let previewQueue = DispatchQueue(label: "com.aksmash.preview", qos: .utility)
    private let strokeQueue = DispatchQueue(label: "com.aksmash.strokes", qos: .userInitiated)
    private let imageContext = CIContext()
    private let tracker = BallTracker()
    private let motion = CMMotionManager()

    private var activeDevice: AVCaptureDevice?
    private var shutterDenominator = 2000
    private var actualFps: Double = 240
    private var wantsCapture = false
    private var isTracking = false
    private var lastTrackingState = ""
    /// Adds to a frame's presentation time in ms to get epoch time.
    private var epochOffsetMs: Double = 0
    private var lastPreviewMs: Double = 0
    private var previewInFlight = false
    private var statsStartMs: Double = 0
    private var statsFrames = 0
    /// Whether the lamps flicker: checked over a tenth of a second, once in every report.
    private var flicker = FlickerMeter()
    private var flickerDetected = false
    private var flickerChecked = false
    /// Where the lens is held, or nil to let it focus by itself.
    private var lensPosition: Float?
    /// A ball setup in progress: the sightings so far and how many more frames to look at.
    private var ballSearch: (call: CAPPluginCall, sightings: [BallSample], framesLeft: Int)?

    // MARK: - Lifecycle

    override public func load() {
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(sessionInterrupted), name: .AVCaptureSessionWasInterrupted, object: captureSession)
        center.addObserver(self, selector: #selector(sessionResumed), name: .AVCaptureSessionInterruptionEnded, object: captureSession)
        center.addObserver(self, selector: #selector(sessionFailed), name: .AVCaptureSessionRuntimeError, object: captureSession)
        center.addObserver(self, selector: #selector(orientationChanged), name: UIDevice.orientationDidChangeNotification, object: nil)
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    @objc private func sessionInterrupted(_ note: Notification) {
        notifyListeners("captureState", data: [
            "state": "interrupted",
            "message": "The camera was interrupted by another app or a call. It resumes on its own.",
        ])
    }

    @objc private func sessionResumed(_ note: Notification) {
        visionQueue.async {
            self.tracker.reset()
            self.notifyListeners("captureState", data: ["state": "running"])
        }
    }

    @objc private func sessionFailed(_ note: Notification) {
        let error = note.userInfo?[AVCaptureSessionErrorKey] as? AVError
        visionQueue.async {
            guard self.wantsCapture else { return }
            if error?.code == .mediaServicesWereReset {
                self.tracker.reset()
                self.captureSession.startRunning()
                if self.captureSession.isRunning {
                    self.notifyListeners("captureState", data: ["state": "running"])
                    return
                }
            }
            self.shutDown()
            self.notifyListeners("captureState", data: [
                "state": "error",
                "message": "The camera stopped: \(error?.localizedDescription ?? "unknown error"). Start capture again.",
            ])
        }
    }

    @objc private func orientationChanged() {
        // The interface rotates just after the device reports its new orientation.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            guard let self = self else { return }
            let orientation = self.videoOrientation()
            self.visionQueue.async {
                if self.applyOrientation(orientation) { self.tracker.reset() }
            }
        }
    }

    // MARK: - Plugin methods

    @objc func getCapabilities(_ call: CAPPluginCall) {
        let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back)
        var maxFps = 60.0
        var resolutions: [String] = []

        for format in device?.formats ?? [] {
            let dims = CMVideoFormatDescriptionGetDimensions(format.formatDescription)
            for range in format.videoSupportedFrameRateRanges {
                maxFps = max(maxFps, range.maxFrameRate)
                let label = "\(dims.width)x\(dims.height) @ \(Int(range.maxFrameRate))fps"
                if range.maxFrameRate >= 120 && !resolutions.contains(label) { resolutions.append(label) }
            }
        }

        call.resolve([
            "maxFps": Int(maxFps),
            "supportedResolutions": resolutions.isEmpty ? ["1920x1080 @ 60fps"] : resolutions,
            "deviceModel": UIDevice.current.model,
            "hasManualShutter": true,
            "isNative": true,
        ])
    }

    @objc func startCapture(_ call: CAPPluginCall) {
        let requestedFps = Double(call.getInt("fps") ?? 240)
        let tracking = call.getBool("tracking") ?? true

        AVCaptureDevice.requestAccess(for: .video) { granted in
            guard granted else {
                call.reject("Camera permission denied. Enable Camera access for AKSmash in Settings.")
                return
            }
            DispatchQueue.main.async {
                let orientation = self.videoOrientation()
                self.visionQueue.async {
                    do {
                        self.readSettings(call)
                        try self.configureSession(requestedFps: requestedFps)
                        self.applyFocus()
                        self.applyOrientation(orientation)
                        self.tracker.reset()
                        self.captureSession.startRunning()
                        guard self.captureSession.isRunning else {
                            throw CameraError("The camera did not start. Close other apps using it and try again.")
                        }
                        let hostNowMs = CMTimeGetSeconds(CMClockGetTime(CMClockGetHostTimeClock())) * 1000
                        self.epochOffsetMs = Date().timeIntervalSince1970 * 1000 - hostNowMs
                        self.wantsCapture = true
                        self.motion.startDeviceMotionUpdates()
                        self.isTracking = tracking
                        self.lastPreviewMs = 0
                        self.statsStartMs = 0
                        self.flicker.reset()
                        self.flickerDetected = false
                        self.flickerChecked = false
                        self.lastTrackingState = ""
                        call.resolve(["started": true, "actualFps": Int(self.actualFps)])
                    } catch {
                        self.shutDown()
                        call.reject(error.localizedDescription)
                    }
                }
            }
        }
    }

    @objc func stopCapture(_ call: CAPPluginCall) {
        visionQueue.async {
            self.shutDown()
            call.resolve(["stopped": true])
        }
    }

    @objc func updateSettings(_ call: CAPPluginCall) {
        visionQueue.async {
            let heldLens = self.lensPosition
            self.readSettings(call)
            if let device = self.activeDevice { self.applyManualExposure(device: device) }
            if self.lensPosition != heldLens && self.ballSearch == nil { self.applyFocus() }
            call.resolve()
        }
    }

    /// Focuses on a ball resting in the middle of the picture, holds that focus and measures the ball.
    @objc func setUpWithBall(_ call: CAPPluginCall) {
        visionQueue.async {
            guard self.wantsCapture, let device = self.activeDevice else {
                call.reject("Open the camera first.")
                return
            }
            guard self.ballSearch == nil else {
                call.reject("Setup is already running.")
                return
            }
            self.ballSearch = (call, [], 0)
            do {
                try device.lockForConfiguration()
                if device.isFocusPointOfInterestSupported { device.focusPointOfInterest = CGPoint(x: 0.5, y: 0.5) }
                if device.isFocusModeSupported(.autoFocus) { device.focusMode = .autoFocus }
                device.unlockForConfiguration()
            } catch {
                self.ballSearch = nil
                call.reject("The camera could not focus: \(error.localizedDescription)")
                return
            }
            self.holdFocusWhenReady(device, attemptsLeft: 30)
        }
    }

    private func holdFocusWhenReady(_ device: AVCaptureDevice, attemptsLeft: Int) {
        visionQueue.asyncAfter(deadline: .now() + (attemptsLeft == 30 ? 0.5 : 0.1)) {
            guard self.ballSearch != nil else { return }
            if device.isAdjustingFocus && attemptsLeft > 0 {
                self.holdFocusWhenReady(device, attemptsLeft: attemptsLeft - 1)
                return
            }
            self.lensPosition = device.lensPosition
            self.applyFocus()
            self.ballSearch?.framesLeft = 120
        }
    }

    private func applyFocus() {
        guard let device = activeDevice, (try? device.lockForConfiguration()) != nil else { return }
        if let lens = lensPosition, device.isLockingFocusWithCustomLensPositionSupported {
            device.setFocusModeLocked(lensPosition: min(1, max(0, lens)), completionHandler: nil)
        } else if device.isFocusModeSupported(.continuousAutoFocus) {
            device.focusMode = .continuousAutoFocus
        }
        device.unlockForConfiguration()
    }

    private func searchForBall(_ pixelBuffer: CVPixelBuffer, from sampleBuffer: CMSampleBuffer) {
        guard var search = ballSearch, search.framesLeft > 0 else { return }
        search.framesLeft -= 1
        // Every few frames, so that the sightings span enough time to show the ball is lying still.
        if search.framesLeft % 6 == 0 {
            CVPixelBufferLockBaseAddress(pixelBuffer, .readOnly)
            defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, .readOnly) }
            if let base = CVPixelBufferGetBaseAddressOfPlane(pixelBuffer, 0),
               let ball = BallTracker.findRestingBall(
                luma: base.assumingMemoryBound(to: UInt8.self),
                width: CVPixelBufferGetWidthOfPlane(pixelBuffer, 0),
                height: CVPixelBufferGetHeightOfPlane(pixelBuffer, 0),
                bytesPerRow: CVPixelBufferGetBytesPerRowOfPlane(pixelBuffer, 0)) {
                if let last = search.sightings.last, hypot(ball.xPx - last.xPx, ball.yPx - last.yPx) > 3 { search.sightings = [] }
                search.sightings.append(ball)
            }
        }
        ballSearch = search

        if search.sightings.count >= 5 {
            let n = Double(search.sightings.count)
            guard let gravity = motion.deviceMotion?.gravity else {
                failBallSearch("The phone's tilt could not be read. Try again.")
                return
            }
            let down = min(1, max(-1, -gravity.z))
            // With the ball's 20 mm radius, the lens tells how far away the ball is.
            let lens = lensIntrinsics(sampleBuffer, width: CVPixelBufferGetWidthOfPlane(pixelBuffer, 0),
                                      height: CVPixelBufferGetHeightOfPlane(pixelBuffer, 0))
            ballSearch = nil
            tracker.reset()
            var reading: [String: Any] = [
                "xPx": search.sightings.reduce(0) { $0 + $1.xPx } / n,
                "yPx": search.sightings.reduce(0) { $0 + $1.yPx } / n,
                "radiusPx": search.sightings.reduce(0) { $0 + $1.minorRadiusPx } / n,
                "dotsSeen": search.sightings.map { $0.dots.count }.max() ?? 0,
                "frameWidth": CVPixelBufferGetWidthOfPlane(pixelBuffer, 0),
                "frameHeight": CVPixelBufferGetHeightOfPlane(pixelBuffer, 0),
                "lensPosition": Double(lensPosition ?? 0.5),
                "focalLengthPx": lens?.fx ?? 0,
                // Gravity along the lens tells how far the camera looks down.
                "pitchRad": asin(down),
            ]
            if let lens = lens { reading["lensSource"] = lens.source }
            search.call.resolve(reading)
        } else if search.framesLeft == 0 {
            failBallSearch("No ball found in the circle. Rest it still on the table, clear of the white lines. If it looks small, move the phone closer; if it looks dark, add light.")
        }
    }

    /// The lens for a frame, or nil when the camera tells nothing about it.
    private func lensIntrinsics(_ sampleBuffer: CMSampleBuffer, width: Int, height: Int) -> LensIntrinsics? {
        guard let device = activeDevice else { return nil }
        // Distortion correction crops the picture, so it sees less.
        let format = device.activeFormat
        let degrees = device.isGeometricDistortionCorrectionEnabled
            ? format.geometricDistortionCorrectedVideoFieldOfView : format.videoFieldOfView
        guard degrees > 0 else { return nil }
        // The field of view spans the picture's long side, whichever way the phone is held.
        let fovFocal = Double(max(width, height)) / 2 / tan(Double(degrees) * .pi / 360)

        var matrix: (Double, Double, Double, Double)?
        if let data = CMGetAttachment(sampleBuffer, key: kCMSampleBufferAttachmentKey_CameraIntrinsicMatrix, attachmentModeOut: nil) as? Data,
           data.count >= MemoryLayout<matrix_float3x3>.size {
            let m = data.withUnsafeBytes { $0.loadUnaligned(as: matrix_float3x3.self) }
            matrix = (Double(m.columns.0.x), Double(m.columns.1.y), Double(m.columns.2.x), Double(m.columns.2.y))
        }
        return LensIntrinsics.trusted(matrix, width: width, height: height, fovFocal: fovFocal)
    }

    /// Which way is down in the picture, or nil while the phone's tilt is unknown.
    private func pictureGravity() -> [Double]? {
        guard let g = motion.deviceMotion?.gravity else { return nil }
        let orientation: PictureOrientation
        switch videoOutput.connection(with: .video)?.videoOrientation {
        case .landscapeLeft: orientation = .landscapeLeft
        case .portrait: orientation = .portrait
        case .portraitUpsideDown: orientation = .portraitUpsideDown
        default: orientation = .landscapeRight
        }
        return gravityInPicture((g.x, g.y, g.z), orientation)
    }

    private func failBallSearch(_ message: String) {
        guard let search = ballSearch else { return }
        ballSearch = nil
        lensPosition = nil
        applyFocus()
        search.call.reject(message)
    }

    // MARK: - Session

    private struct CameraError: LocalizedError {
        let errorDescription: String?
        init(_ message: String) { errorDescription = message }
    }

    private func shutDown() {
        wantsCapture = false
        isTracking = false
        failBallSearch("The camera was stopped.")
        motion.stopDeviceMotionUpdates()
        if captureSession.isRunning { captureSession.stopRunning() }
        tracker.reset()
    }

    private func readSettings(_ call: CAPPluginCall) {
        shutterDenominator = max(120, call.getInt("shutterDenominator") ?? shutterDenominator)
        if ballSearch == nil { lensPosition = call.getDouble("lensPosition").map { Float($0) } }
        if let mode = call.getString("ballMarkingsMode") { tracker.tracksDots = mode != "standard-plain" }
        guard let cal = call.getObject("calibration"),
              let pixelsPerMeter = cal["pixelsPerMeter"] as? Double,
              let tableYpx = cal["tableYpx"] as? Double,
              let tiltAngleRad = cal["tiltAngleRad"] as? Double,
              let ballRadiusPx = cal["ballRadiusPx"] as? Double,
              let frameWidth = cal["frameWidth"] as? Double,
              let isValid = cal["isValid"] as? Bool else { return }
        tracker.calibration = TrackerCalibration(
            pixelsPerMeter: pixelsPerMeter, tableYpx: tableYpx, tiltAngleRad: tiltAngleRad,
            ballRadiusPx: ballRadiusPx, frameWidth: frameWidth, isValid: isValid)
    }

    private func configureSession(requestedFps: Double) throws {
        captureSession.beginConfiguration()
        defer { captureSession.commitConfiguration() }

        captureSession.inputs.forEach { captureSession.removeInput($0) }
        captureSession.outputs.forEach { captureSession.removeOutput($0) }

        guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back) else {
            throw CameraError("No back wide camera available.")
        }
        activeDevice = device

        let input = try AVCaptureDeviceInput(device: device)
        guard captureSession.canAddInput(input) else { throw CameraError("The camera is not available.") }
        captureSession.addInput(input)

        // Highest frame rate first, then resolution. 16:9 only, to match the calibration canvas.
        var best: (format: AVCaptureDevice.Format, fps: Double, width: Int32)?
        for format in device.formats {
            let dims = CMVideoFormatDescriptionGetDimensions(format.formatDescription)
            guard dims.width <= 1920, dims.width * 9 == dims.height * 16 else { continue }
            for range in format.videoSupportedFrameRateRanges {
                let fps = min(range.maxFrameRate, requestedFps)
                if best == nil || fps > best!.fps || (fps == best!.fps && dims.width > best!.width) {
                    best = (format, fps, dims.width)
                }
            }
        }
        guard let chosen = best else { throw CameraError("This camera has no supported video format.") }

        try device.lockForConfiguration()
        device.activeFormat = chosen.format
        let duration = CMTime(value: 1, timescale: CMTimeScale(chosen.fps))
        device.activeVideoMinFrameDuration = duration
        device.activeVideoMaxFrameDuration = duration
        device.unlockForConfiguration()
        actualFps = chosen.fps

        applyManualExposure(device: device)

        videoOutput.videoSettings = [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarFullRange
        ]
        videoOutput.alwaysDiscardsLateVideoFrames = true
        videoOutput.setSampleBufferDelegate(self, queue: visionQueue)
        guard captureSession.canAddOutput(videoOutput) else { throw CameraError("Video frames are not available.") }
        captureSession.addOutput(videoOutput)
        if let connection = videoOutput.connection(with: .video) {
            // Stabilization moves the picture about, and the camera then does not describe its lens.
            if connection.isVideoStabilizationSupported { connection.preferredVideoStabilizationMode = .off }
            if connection.isCameraIntrinsicMatrixDeliverySupported { connection.isCameraIntrinsicMatrixDeliveryEnabled = true }
        }
    }

    private func applyManualExposure(device: AVCaptureDevice) {
        do {
            try device.lockForConfiguration()
            let target = CMTime(value: 1, timescale: CMTimeScale(shutterDenominator))
            let duration = CMTimeMaximum(target, device.activeFormat.minExposureDuration)
            let iso = min(device.activeFormat.maxISO, max(device.activeFormat.minISO, device.iso))
            device.setExposureModeCustom(duration: duration, iso: iso, completionHandler: nil)
            device.unlockForConfiguration()
        } catch {
            // Leave auto exposure if the device denies the lock.
        }
    }

    /// The shutter stays fixed to freeze the ball, so brightness has to come from the ISO.
    /// Returns whether the picture is still too dark at the highest ISO.
    private func meterISO(device: AVCaptureDevice) -> Bool {
        let format = device.activeFormat
        let offset = device.exposureTargetOffset  // in stops; negative is under-exposed
        let wanted = min(format.maxISO, max(format.minISO, device.iso * pow(2, -offset)))
        if abs(log2(wanted / device.iso)) > 0.25, !tracker.isTracking, (try? device.lockForConfiguration()) != nil {
            device.setExposureModeCustom(duration: AVCaptureDevice.currentExposureDuration, iso: wanted, completionHandler: nil)
            device.unlockForConfiguration()
            tracker.exposureChanged()
        }
        return device.iso >= format.maxISO * 0.95 && offset < -1.5
    }

    /// Once a second: adjusts brightness and reports what the camera really delivers.
    private func reportStats(timeMs: Double) {
        statsFrames += 1
        if statsStartMs == 0 {
            statsStartMs = timeMs
            statsFrames = 0
        }
        let elapsed = timeMs - statsStartMs
        guard elapsed >= 1000, let device = activeDevice else { return }
        let tooDark = meterISO(device: device)
        notifyListeners("captureStats", data: [
            "measuredFps": Int((Double(statsFrames) * 1000 / elapsed).rounded()),
            "iso": Int(device.iso),
            "tooDark": tooDark,
            "flickerDetected": flickerDetected,
        ])
        statsStartMs = timeMs
        statsFrames = 0
        flickerChecked = false
    }

    /// Measures the lamps once between reports, while no ball is in the picture.
    private func checkFlicker(_ pixelBuffer: CVPixelBuffer) {
        guard !flickerChecked else { return }
        if tracker.isTracking {
            flicker.reset()
            return
        }
        CVPixelBufferLockBaseAddress(pixelBuffer, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddressOfPlane(pixelBuffer, 0) else { return }
        let luma = base.assumingMemoryBound(to: UInt8.self)
        let width = CVPixelBufferGetWidthOfPlane(pixelBuffer, 0)
        let height = CVPixelBufferGetHeightOfPlane(pixelBuffer, 0)
        let bytesPerRow = CVPixelBufferGetBytesPerRowOfPlane(pixelBuffer, 0)
        // The sensor reads the picture line by line, so a band of few rows is one moment in time.
        let bands = (0..<FlickerMeter.bandCount).map { band -> Double in
            let y = (2 * band + 1) * height / (2 * FlickerMeter.bandCount)
            var sum = 0, count = 0
            for row in [y - 2, y, y + 2] {
                for x in stride(from: 0, to: width, by: 16) {
                    sum += Int(luma[row * bytesPerRow + x])
                    count += 1
                }
            }
            return Double(sum) / Double(count)
        }
        if let verdict = flicker.add(bands, fps: actualFps) {
            flickerDetected = verdict
            flickerChecked = true
        }
    }

    /// Must run on the main thread.
    private func videoOrientation() -> AVCaptureVideoOrientation {
        switch bridge?.viewController?.view.window?.windowScene?.interfaceOrientation {
        case .landscapeLeft: return .landscapeLeft
        case .portrait: return .portrait
        case .portraitUpsideDown: return .portraitUpsideDown
        default: return .landscapeRight
        }
    }

    /// Keeps "up" in the pixel buffer the same as "up" on screen. Returns whether it changed.
    @discardableResult
    private func applyOrientation(_ orientation: AVCaptureVideoOrientation) -> Bool {
        guard let connection = videoOutput.connection(with: .video),
              connection.isVideoOrientationSupported,
              connection.videoOrientation != orientation else { return false }
        connection.videoOrientation = orientation
        return true
    }

    // MARK: - Frames

    public func captureOutput(
        _ output: AVCaptureOutput,
        didOutput sampleBuffer: CMSampleBuffer,
        from connection: AVCaptureConnection
    ) {
        guard wantsCapture, let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        let timeMs = CMTimeGetSeconds(CMSampleBufferGetPresentationTimeStamp(sampleBuffer)) * 1000

        if isTracking { track(pixelBuffer, timeMs: timeMs, from: sampleBuffer) }
        searchForBall(pixelBuffer, from: sampleBuffer)
        checkFlicker(pixelBuffer)
        reportStats(timeMs: timeMs)

        // Frequent pictures while placing markers, occasional ones while capturing.
        if timeMs - lastPreviewMs >= (isTracking ? 1000 : 300) && !previewInFlight {
            lastPreviewMs = timeMs
            previewInFlight = true
            sendPreview(pixelBuffer)
        }
    }

    private func track(_ pixelBuffer: CVPixelBuffer, timeMs: Double, from sampleBuffer: CMSampleBuffer) {
        CVPixelBufferLockBaseAddress(pixelBuffer, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddressOfPlane(pixelBuffer, 0) else { return }
        let width = CVPixelBufferGetWidthOfPlane(pixelBuffer, 0)
        let height = CVPixelBufferGetHeightOfPlane(pixelBuffer, 0)

        let stroke = tracker.process(
            luma: base.assumingMemoryBound(to: UInt8.self),
            width: width,
            height: height,
            bytesPerRow: CVPixelBufferGetBytesPerRowOfPlane(pixelBuffer, 0),
            timestampMs: timeMs + epochOffsetMs,
            chroma: CVPixelBufferGetBaseAddressOfPlane(pixelBuffer, 1)?.assumingMemoryBound(to: UInt8.self),
            chromaBytesPerRow: CVPixelBufferGetBytesPerRowOfPlane(pixelBuffer, 1))
        if let stroke = stroke {
            // A whole flight is hundreds of samples; converting them for the web view can take longer than
            // the 4 ms between frames, so it happens off the camera queue, in order.
            let fps = Int(actualFps)
            let lens = lensIntrinsics(sampleBuffer, width: width, height: height)
            let gravity = pictureGravity()
            strokeQueue.async {
                var data: [String: Any] = [
                    "samples": stroke.map { $0.dictionary },
                    "frameWidth": width,
                    "frameHeight": height,
                    "fps": fps,
                ]
                if let lens = lens { data["intrinsics"] = lens.dictionary }
                if let gravity = gravity { data["gravity"] = gravity }
                self.notifyListeners("strokeDetected", data: data)
            }
        }

        let state = tracker.isTracking ? "tracking" : "searching"
        if state != lastTrackingState {
            lastTrackingState = state
            notifyListeners("sensorStatus", data: ["trackingState": state])
        }
    }

    private func sendPreview(_ pixelBuffer: CVPixelBuffer) {
        previewQueue.async {
            let image = CIImage(cvPixelBuffer: pixelBuffer)
            let scale = 960 / max(image.extent.width, image.extent.height)
            let small = image.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
            let jpeg = self.imageContext.jpegRepresentation(of: small, colorSpace: CGColorSpaceCreateDeviceRGB())
            self.visionQueue.async {
                self.previewInFlight = false
                if let jpeg = jpeg, self.wantsCapture {
                    self.notifyListeners("previewFrame", data: ["jpegBase64": jpeg.base64EncodedString()])
                }
            }
        }
    }
}
