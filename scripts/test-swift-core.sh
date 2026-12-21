#!/usr/bin/env bash
# Compiles and tests the platform-independent Swift capture core, and refreshes
# tests/fixtures/swift-strokes.json, which the TypeScript suite analyzes end to end.
# Uses the local swiftc when there is one (macOS CI), otherwise a throwaway Linux container.
set -euo pipefail
cd "$(dirname "$0")/.."

plugin=native-plugins/aksmash-native
core=$plugin/ios/Sources/AksmashNativePlugin
build="mkdir -p /tmp/aksmash && swiftc -O -swift-version 5 $core/BallTracker.swift $core/BallMeasure.swift $core/CameraModel.swift $core/FlickerMeter.swift \
  $plugin/core-tests/main.swift -o /tmp/aksmash/core-tests && /tmp/aksmash/core-tests tests/fixtures/swift-strokes.json"

if command -v swiftc >/dev/null; then
  bash -c "$build"
else
  # Docker Desktop's VM keeps the memory it used; hand it back however the run ends.
  release_memory() {
    if [ "$(docker info --format '{{.OperatingSystem}}')" = "Docker Desktop" ]; then
      MSYS_NO_PATHCONV=1 docker run --rm --privileged --pid=host alpine:3.20.3 \
        nsenter -t 1 -m -- sh -c "sync && echo 3 > /proc/sys/vm/drop_caches" || true
    fi
  }
  trap release_memory EXIT
  MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W 2>/dev/null || pwd):/work" -w /work swift:5.10 bash -c "$build"
fi
