Pod::Spec.new do |s|
  s.name = 'AksmashNative'
  s.version = '1.0.0'
  s.summary = 'AKSmash native iOS 240fps camera vision and CoreBluetooth plugin'
  s.license = 'MIT'
  s.homepage = 'https://www.youtube.com/@AKSmash'
  s.author = 'AKSmash'
  s.source = { :path => '.' }
  s.source_files = 'ios/Sources/AksmashNativePlugin/**/*.swift'
  s.ios.deployment_target = '15.0'
  s.dependency 'Capacitor'
  s.swift_version = '5.9'
  # Unoptimized Swift cannot keep up with 240 frames per second, even in a Debug build of the app.
  s.pod_target_xcconfig = { 'SWIFT_OPTIMIZATION_LEVEL' => '-O' }
  s.frameworks = 'AVFoundation', 'CoreBluetooth', 'CoreMotion', 'CoreVideo', 'CoreMedia', 'Accelerate'
end
