#!/bin/bash
# Exercise CLI routing without starting a real device or writing into the repo.
set -euo pipefail
cd "$(dirname "$0")"
TMPDIR=$(mktemp -d)
export TMPDIR
trap 'rm -rf "$TMPDIR"' EXIT
export ADB=$TMPDIR/adb PATH=$TMPDIR:$PATH
cat > "$ADB" <<'EOF'
#!/bin/bash
[[ $1 == -s && $2 == emulator-5578 ]] || exit 9
case "${*:3}" in
  'shell dumpsys gfxinfo com.harutokyo.foldy.debug') printf 'private\nTotal frames rendered: 42\n' ;;
  'shell pidof com.harutokyo.foldy.debug') echo 42 ;;
  'shell perfetto --query') echo android.surfaceflinger.frametimeline ;;
  'shell -T perfetto --txt -c - -o -') grep 'duration_ms: 3000' ;;
  *) exit 10 ;;
esac
EOF
cat > "$TMPDIR/xcrun" <<'EOF'
#!/bin/bash
case "$*" in
  'xctrace list devices') echo 'QaPhone (27.2) (00000000-0000000000000000)' ;;
  'xctrace record --device QaPhone --template Animation Hitches --attach 42 --time-limit 5s --output '*app.trace) ;;
  'xctrace record --device 00000000-0000000000000000 --template Animation Hitches --attach 42 --time-limit 5s --output '*app.trace) ;;
  'xctrace record --device 00000000-0000000000000000 --template Time Profiler --attach 42 --time-limit 5s --output '*app.trace) ;;
  'xctrace export --input '*app.trace' --toc') echo '<trace-toc/>' ;;
  *) exit 10 ;;
esac
EOF
chmod +x "$ADB" "$TMPDIR/xcrun"
bash frames.sh ios 00000000-0000000000000000 42 5
FOLDY_IOS_DEVICE_NAME=QaPhone bash frames.sh ios 00000000-0000000000000000 42 5
if FOLDY_IOS_DEVICE_NAME=QaPhone bash frames.sh ios 11111111-1111111111111111 42 5 2>/dev/null; then exit 1; fi
bash frames.sh ios-cpu 00000000-0000000000000000 42 5
bash frames.sh android emulator-5578 com.harutokyo.foldy.debug 3
for file in "$TMPDIR"/foldy-frames.*/{before,after}.txt; do
  [[ $(cat "$file") == "Total frames rendered: 42" ]]
done
for bad in 'ios unknown 42' 'android emulator-5578 other' 'android emulator-5578 com.harutokyo.foldy 61'; do
  error=0
  bash frames.sh $bad 2>/dev/null || error=$?
  [[ $error == 2 ]]
done
