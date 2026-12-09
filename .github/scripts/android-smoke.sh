#!/usr/bin/env bash
# Installs the debug APK on a running emulator, launches the launcher activity and checks that the
# process is alive and did not crash. Evidence (screenshot, logcat, dumpsys) goes to $OUT_DIR.
# Usage: android-smoke.sh <apk> <out-dir>
set -euo pipefail

APK="$1"
OUT_DIR="$2"
PKG="ai.aetheros.companion"
ACTIVITY="${PKG}/.MainActivity"
mkdir -p "$OUT_DIR"

adb wait-for-device
# Wait for the package manager to be ready after boot.
for _ in $(seq 1 60); do
  if adb shell pm path android >/dev/null 2>&1; then break; fi
  sleep 2
done
adb shell input keyevent 82 || true # dismiss keyguard
adb logcat -c || true

echo "installing $APK"
adb install -r -t "$APK" | tee "$OUT_DIR/install.txt"
adb shell pm list packages "$PKG" | grep -q "$PKG"

echo "launching $ACTIVITY"
adb shell am start -W -n "$ACTIVITY" | tee "$OUT_DIR/am-start.txt"
grep -q "Status: ok" "$OUT_DIR/am-start.txt"

sleep 8
adb exec-out screencap -p > "$OUT_DIR/android-launch.png"
adb shell dumpsys activity activities | grep -E "mResumedActivity|topResumedActivity|ResumedActivity" \
  | tee "$OUT_DIR/resumed.txt" || true
adb logcat -d > "$OUT_DIR/logcat.txt" || true

PID="$(adb shell pidof "$PKG" | tr -d '\r' || true)"
if [ -z "$PID" ]; then
  echo "::error::$PKG is not running after launch"
  exit 1
fi
if grep -E "FATAL EXCEPTION|ANR in ${PKG}" -A 20 "$OUT_DIR/logcat.txt" | grep -q "$PKG"; then
  echo "::error::$PKG crashed or hit an ANR; see logcat.txt"
  exit 1
fi
if ! grep -q "$PKG" "$OUT_DIR/resumed.txt"; then
  echo "::error::$PKG is running but its activity is not resumed (foreground)"
  exit 1
fi
echo "android smoke ok: pid=$PID"
{
  echo "## Android emulator smoke test"
  echo ""
  echo "- Installed and launched \`$ACTIVITY\` (pid $PID), activity resumed, no crash/ANR in logcat."
} >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
