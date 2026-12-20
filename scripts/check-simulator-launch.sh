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
         for d in devices if re.match(r"iPhone \d+", d["name"])]
best = max(found)
print(best[2], best[3], file=sys.stderr)
print(best[1])')

trap 'xcrun simctl shutdown "$device" || true' EXIT
xcrun simctl bootstatus "$device" -b | tail -3
xcrun simctl install "$device" "$app"
pid=$(xcrun simctl launch "$device" "$bundle" | awk '{print $NF}')
sleep 20
alive=yes
kill -0 "$pid" 2>/dev/null || alive=no
xcrun simctl io "$device" screenshot "simulator-launch/open-$alive.png" || true

if [ "$alive" = yes ]; then
  echo "PASS: $bundle is still running"
else
  echo "FAIL: $bundle closed after launch"
  report=$(ls -t ~/Library/Logs/DiagnosticReports/App*.ips 2>/dev/null | head -1 || true)
  if [ -n "$report" ]; then
    cp "$report" simulator-launch/
    grep -m3 -iE "UIScene|termination|asi" "$report" | cut -c1-400 || true
  fi
  exit 1
fi
