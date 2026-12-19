import Foundation
import AVFoundation
import Capacitor
import UIKit

@objc(AKSmashCameraPlugin)
public class AKSmashCameraPlugin: CAPPlugin, CAPBridgedPlugin, AVCaptureVideoDataOutputSampleBufferDelegate {
    public let identifier = "AKSmashCameraPlugin"
    public let jsName = "AKSmashCamera"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getCapabilities", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startCapture", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopCapture", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setCalibration", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setShutterSpeed", returnType: CAPPluginReturnPromise),
    ]

    private let captureSession = AVCaptureSession()
    private let videoOutput = AVCaptureVideoDataOutput()
    private let visionQueue = DispatchQueue(label: "com.aksmash.vision", qos: .userInteractive)
    private let engine = BallSpinEngine()

    private var previewLayer: AVCaptureVideoPreviewLayer?
    private var activeDevice: AVCaptureDevice?
    private var shutterDenominator: Int = 2000
    private var actualFps: Double = 240
    private var isCapturing: Bool = false
    private var statusCounter: Int = 0

    @objc func getCapabilities(_ call: CAPPluginCall) {
        let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back)
        var maxFps = 60.0
        var resolutions: [String] = []

        if let dev = device {
            for format in dev.formats {
                let dims = CMVideoFormatDescriptionGetDimensions(format.formatDescription)
                for range in format.videoSupportedFrameRateRanges {
                    if range.maxFrameRate > maxFps {
                        maxFps = range.maxFrameRate
                    }
                    if range.maxFrameRate >= 120 {
                        let label = "\(dims.width)x\(dims.height) @ \(Int(range.maxFrameRate))fps"
                        if !resolutions.contains(label) {
                            resolutions.append(label)
                        }
                    }
                }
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
        shutterDenominator = max(120, call.getInt("shutterDenominator") ?? 2000)
        engine.ballMarkingsMode = call.getString("ballMarkingsMode") ?? "spinsight-dotted"

        if let calDict = call.getObject("calibration") {
            applyCalibrationDict(calDict)
        }

        AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
            guard let self = self else { return }
            guard granted else {
                call.reject("Camera permission denied. Enable Camera access for AKSmash in Settings.")
                return
            }

            self.visionQueue.async {
                do {
                    try self.configureSession(requestedFps: requestedFps)
                    self.captureSession.startRunning()
                    self.isCapturing = true
                    self.attachPreviewLayer()
                    call.resolve([
                        "started": true,
                        "actualFps": Int(self.actualFps),
                    ])
                } catch {
                    call.reject("Failed to configure 240fps camera: \(error.localizedDescription)")
                }
            }
        }
    }

    @objc func stopCapture(_ call: CAPPluginCall) {
        visionQueue.async { [weak self] in
            guard let self = self else { return }
            if self.captureSession.isRunning {
                self.captureSession.stopRunning()
            }
            self.isCapturing = false
            self.engine.reset()
            DispatchQueue.main.async {
                self.previewLayer?.removeFromSuperlayer()
                self.previewLayer = nil
            }
            call.resolve(["stopped": true])
        }
    }

    @objc func setCalibration(_ call: CAPPluginCall) {
        if let calDict = call.getObject("calibration") {
            applyCalibrationDict(calDict)
        }
        call.resolve()
    }

    @objc func setShutterSpeed(_ call: CAPPluginCall) {
        shutterDenominator = max(120, call.getInt("shutterDenominator") ?? 2000)
        if let device = activeDevice {
            applyManualExposure(device: device, denominator: shutterDenominator)
        }
        call.resolve()
    }

    private func applyCalibrationDict(_ dict: JSObject) {
        engine.calibration = AKSmashCalibration(
            pixelsPerMeter: dict["pixelsPerMeter"] as? Double ?? 580.0,
            tableYpx: dict["tableYpx"] as? Double ?? 840.0,
            netXpx: dict["netXpx"] as? Double ?? 960.0,
            netTopYpx: dict["netTopYpx"] as? Double ?? 752.0,
            tiltAngleRad: dict["tiltAngleRad"] as? Double ?? 0.0,
            ballRadiusPx: dict["ballRadiusPx"] as? Double ?? 11.6,
            isValid: dict["isValid"] as? Bool ?? true
        )
    }

    private func configureSession(requestedFps: Double) throws {
        captureSession.beginConfiguration()
        defer { captureSession.commitConfiguration() }

        captureSession.inputs.forEach { captureSession.removeInput($0) }
        captureSession.outputs.forEach { captureSession.removeOutput($0) }

        guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back) else {
            throw NSError(domain: "AKSmash", code: 1, userInfo: [NSLocalizedDescriptionKey: "No back wide camera available"])
        }
        activeDevice = device

        let input = try AVCaptureDeviceInput(device: device)
        if captureSession.canAddInput(input) {
            captureSession.addInput(input)
        }

        // Prefer 1080p @ 240fps, then 720p @ 240fps, then highest available FPS
        var bestFormat: AVCaptureDevice.Format?
        var bestScore = -1.0
        var bestFps = 60.0

        for format in device.formats {
            let dims = CMVideoFormatDescriptionGetDimensions(format.formatDescription)
            for range in format.videoSupportedFrameRateRanges {
                let capped = min(range.maxFrameRate, requestedFps)
                let score = capped * 10.0 + (dims.width >= 1920 ? 500.0 : (dims.width >= 1280 ? 200.0 : 0.0))
                if score > bestScore {
                    bestScore = score
                    bestFormat = format
                    bestFps = capped
                }
            }
        }

        try device.lockForConfiguration()
        if let fmt = bestFormat {
            device.activeFormat = fmt
            let duration = CMTime(value: 1, timescale: CMTimeScale(bestFps))
            device.activeVideoMinFrameDuration = duration
            device.activeVideoMaxFrameDuration = duration
            actualFps = bestFps
            engine.targetFps = Int(bestFps)
        }
        device.unlockForConfiguration()

        applyManualExposure(device: device, denominator: shutterDenominator)

        videoOutput.videoSettings = [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarFullRange
        ]
        videoOutput.alwaysDiscardsLateVideoFrames = true
        videoOutput.setSampleBufferDelegate(self, queue: visionQueue)

        if captureSession.canAddOutput(videoOutput) {
            captureSession.addOutput(videoOutput)
        }
    }

    private func applyManualExposure(device: AVCaptureDevice, denominator: Int) {
        do {
            try device.lockForConfiguration()
            let minDur = device.activeFormat.minExposureDuration
            let targetDur = CMTime(value: 1, timescale: CMTimeScale(denominator))
            let clamped = CMTimeCompare(targetDur, minDur) < 0 ? minDur : targetDur
            let targetIso = min(device.activeFormat.maxISO, max(device.activeFormat.minISO, 800))
            device.setExposureModeCustom(duration: clamped, iso: targetIso, completionHandler: nil)
            device.unlockForConfiguration()
        } catch {
            // Leave auto exposure if device denies lock
        }
    }

    private func attachPreviewLayer() {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let webView = self.bridge?.webView else { return }
            self.previewLayer?.removeFromSuperlayer()
            let layer = AVCaptureVideoPreviewLayer(session: self.captureSession)
            layer.videoGravity = .resizeAspectFill
            layer.frame = webView.bounds
            webView.isOpaque = false
            webView.backgroundColor = .clear
            webView.scrollView.backgroundColor = .clear
            webView.superview?.layer.insertSublayer(layer, below: webView.layer)
            self.previewLayer = layer
        }
    }

    public func captureOutput(
        _ output: AVCaptureOutput,
        didOutput sampleBuffer: CMSampleBuffer,
        from connection: AVCaptureConnection
    ) {
        guard isCapturing, let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        let pts = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
        let timestampSec = CMTimeGetSeconds(pts)

        if let shot = engine.processPixelBuffer(pixelBuffer, timestampSec: timestampSec) {
            notifyListeners("shotDetected", data: shot.toDictionary())
        }

        statusCounter += 1
        if statusCounter % 60 == 0 {
            notifyListeners("sensorStatus", data: [
                "capturing": isCapturing,
                "actualFps": Int(actualFps),
                "shutterDenominator": shutterDenominator,
                "trackingState": engine.currentTrackingState,
                "ballMarkingsMode": engine.ballMarkingsMode,
            ])
        }
    }
}
