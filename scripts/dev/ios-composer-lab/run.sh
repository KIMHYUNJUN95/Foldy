#!/bin/bash
# Local-only prototype. No Foldy app, signing team or account required.
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
app="$tmp/Lab.app"
mkdir "$app"
id=local.foldy.KeyboardLab
cat > "$app/Info.plist" <<PLIST
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>$id</string>
<key>CFBundleExecutable</key><string>Lab</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>UIApplicationSceneManifest</key><dict><key>UIApplicationSupportsMultipleScenes</key><false/></dict>
<key>UILaunchScreen</key><dict/>
</dict></plist>
PLIST
sim=$(xcrun simctl create FoldyComposerLab com.apple.CoreSimulator.SimDeviceType.iPhone-17 com.apple.CoreSimulator.SimRuntime.iOS-27-0)
cleanup() {
  xcrun simctl shutdown "$sim" || true
  xcrun simctl delete "$sim"
  rm -rf "$tmp"
}
trap cleanup EXIT
xcrun simctl boot "$sim"
xcrun --sdk iphonesimulator swiftc -target "$(uname -m)-apple-ios17.0-simulator" main.swift -o "$app/Lab"
codesign -s - "$app"
xcrun simctl bootstatus "$sim" -b > "$tmp/status"
xcrun simctl install "$sim" "$app"
xcrun simctl launch "$sim" "$id"
data=$(xcrun simctl get_app_container "$sim" "$id" data)
for i in {1..40}; do
  if [[ -f "$data/tmp/report" ]]; then
    cat "$data/tmp/report"
    grep -q '^PASS' "$data/tmp/report"
    exit
  fi
  sleep .5
done
echo "No report. Check software keyboard availability." >&2
exit 1
