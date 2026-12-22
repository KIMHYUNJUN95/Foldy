#!/bin/bash
# Only run on a dedicated QA device, with synthetic content.
set -euo pipefail
umask 077
usage() {
  echo "Usage: bash frames.sh ios|ios-cpu UDID PID [seconds] | android SERIAL com.harutokyo.foldy[.debug] [seconds]" >&2
  exit 2
}
[[ $# -ge 3 && $# -le 4 ]] || usage
platform=$1 device=$2 target=$3 seconds=${4:-15}
[[ $device =~ ^[[:alnum:]][[:alnum:]_.:-]+$ && $seconds =~ ^([1-9]|[1-5][0-9]|60)$ ]] || usage
case $platform in
  ios|ios-cpu)
    [[ $target =~ ^[1-9][0-9]*$ && $device =~ ^[[:xdigit:]-]{24,40}$ ]] || usage
    # Some Xcode versions find the PID only by device name. Require an exact, unique UDID match.
    if [[ -n ${FOLDY_IOS_DEVICE_NAME:-} ]]; then
      name=$FOLDY_IOS_DEVICE_NAME
      [[ $name =~ ^[[:alnum:]][[:alnum:]_.-]*$ ]] || usage
      devices=$(xcrun xctrace list devices)
      printf '%s\n' "$devices" | awk -v prefix="$name (" -v id="($device)" '
        index($0, prefix) == 1 { count++; if ($NF == id) found++ }
        END { exit !(count == 1 && found == 1) }
      ' || { echo "Device name does not uniquely identify the requested UDID" >&2; exit 1; }
      device=$name
    fi
    ;;
  android)
    [[ $target == com.harutokyo.foldy || $target == com.harutokyo.foldy.debug ]] || usage
    adb_bin=${ADB:-adb}
    adb_target() { "$adb_bin" -s "$device" "$@"; }
    adb_target shell pidof "$target" >/dev/null || { echo "Open $target on the test device first" >&2; exit 1; }
    adb_target shell perfetto --query | grep 'android.surfaceflinger.frametimeline' >/dev/null ||
      { echo "FrameTimeline unavailable" >&2; exit 1; }
    ;;
  *) usage ;;
esac
out=$(mktemp -d "${TMPDIR:-/tmp}/foldy-frames.XXXXXXXX")
echo "Recording $seconds seconds to $out"
if [[ $platform == ios || $platform == ios-cpu ]]; then
  template='Animation Hitches'
  if [[ $platform == ios-cpu ]]; then template='Time Profiler'; fi
  xcrun xctrace record --device "$device" --template "$template" --attach "$target" \
    --time-limit "${seconds}s" --output "$out/app.trace"
  xcrun xctrace export --input "$out/app.trace" --toc > "$out/toc.xml"
else
  # Keep only counters, never the full window/process dump. Do not reset shared counters.
  snapshot() {
    adb_target shell dumpsys gfxinfo "$target" | tr -d '\r' |
      grep -E '^(Stats since:|Total frames rendered:|Janky frames:|[0-9]+th percentile:|Number Frame deadline missed:)' > "$out/$1.txt" ||
      echo "No gfxinfo counters available" >&2
  }
  snapshot before
  # FrameTimeline is device-wide. Avoid screenshots, logcat, stacks and user input.
  adb_target shell -T perfetto --txt -c - -o - > "$out/app.perfetto-trace" <<CONFIG
buffers { size_kb: 16384 fill_policy: RING_BUFFER }
data_sources { config { name: "android.surfaceflinger.frametimeline" } }
data_sources { config { name: "linux.process_stats" process_stats_config { scan_all_processes_on_start: true } } }
duration_ms: ${seconds}000
CONFIG
  test -s "$out/app.perfetto-trace"
  snapshot after
fi
