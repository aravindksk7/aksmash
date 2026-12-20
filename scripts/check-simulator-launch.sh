#!/usr/bin/env bash
# Installs an app on an iPhone simulator with the newest iOS and fails if it does not stay open.
# Leaves a screenshot and any crash report in simulator-launch/. macOS only.
set -euo pipefail
app=$1
bundle=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Info.plist")
mkdir -p simulator-launch

device=$(xcrun simctl list devices available --json | python3 -c '
import json, re, sys
runtimes = json.load(sys.stdin)["devices"]
found = [([int(n) for n in re.findall(r"\d+", name.split(".")[-1])], d["udid"], d["name"], name)
         for name, devices in runtimes.items() if "iOS" in name
         for d in devices if d["name"].startswith("iPhone")]
best = max(found)
print(best[2], best[3], file=sys.stderr)
print(best[1])')

trap 'xcrun simctl shutdown "$device" || true' EXIT
xcrun simctl bootstatus "$device" -b
xcrun simctl install "$device" "$app"
pid=$(xcrun simctl launch "$device" "$bundle" | awk '{print $NF}')
sleep 20
xcrun simctl io "$device" screenshot simulator-launch/screen.png

if kill -0 "$pid" 2>/dev/null; then
  echo "PASS: $bundle is still running"
else
  echo "FAIL: $bundle closed after launch"
  cp ~/Library/Logs/DiagnosticReports/App*.ips simulator-launch/ 2>/dev/null || true
  exit 1
fi
