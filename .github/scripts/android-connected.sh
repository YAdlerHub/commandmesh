#!/usr/bin/env bash
# Connected Android verification against the real core daemon running on the CI host
# (see start-core-daemon.sh). Runs inside reactivecircus/android-emulator-runner.
#   1. Installs the shipped debug APK, launches it and screenshots it (android-smoke.sh).
#   2. Runs CompanionConnectedTest (connectedDebugAndroidTest) with a freshly minted pairing bundle:
#      pins the mesh TLS leaf over https://10.0.2.2:4318, stores the bearer in Android Keystore,
#      verifies state + WSS sync, creates a note and approves an approval-gated task.
#   3. Reinstalls the shipped APK, pairs it through the debug-only launch extra and screenshots
#      the Nodes and Tasks tabs, then checks from the host that the daemon lists paired devices.
# Usage: android-connected.sh <apk> <out-dir>
set -euo pipefail

APK="$1"
OUT_DIR="$(mkdir -p "$2" && cd "$2" && pwd)"
PKG="ai.aetheros.companion"
API="http://127.0.0.1:${AETHEROS_PORT:-4317}"

mint_bundle() {
  curl -fsS -X POST "$API/api/v1/pairing" -H 'Content-Type: application/json' -d '{}'
}

bash .github/scripts/android-smoke.sh "$APK" "$OUT_DIR"

echo "::group::connectedDebugAndroidTest against core on 10.0.2.2"
bundle="$(mint_bundle)"
echo "pairing bundle url: $(printf '%s' "$bundle" | node -p 'JSON.parse(require("fs").readFileSync(0,"utf8")).url')"
b64="$(printf '%s' "$bundle" | base64 -w0)"
status=0
(cd apps/mobile && ./gradlew --no-daemon connectedDebugAndroidTest \
  "-Pandroid.testInstrumentationRunnerArguments.pairBundleB64=$b64") || status=$?
mkdir -p "$OUT_DIR/connected-test"
cp -r apps/mobile/app/build/outputs/androidTest-results "$OUT_DIR/connected-test/" 2>/dev/null || true
cp -r apps/mobile/app/build/reports/androidTests "$OUT_DIR/connected-test/" 2>/dev/null || true
echo "::endgroup::"
if [ "$status" -ne 0 ]; then
  echo "::error::connectedDebugAndroidTest failed against the real core daemon"
  exit "$status"
fi

echo "::group::pair shipped APK and capture screens"
adb install -r -t "$APK" > /dev/null
b64="$(mint_bundle | base64 -w0)"
adb shell am start -W -n "$PKG/.MainActivity" --es pair_bundle_b64 "$b64" --es nav_tab nodes \
  | tee "$OUT_DIR/am-start-paired.txt"
sleep 10
adb exec-out screencap -p > "$OUT_DIR/android-nodes.png"
adb shell am start -W -n "$PKG/.MainActivity" --es nav_tab tasks > /dev/null
sleep 4
adb exec-out screencap -p > "$OUT_DIR/android-tasks.png"
adb logcat -d > "$OUT_DIR/logcat-paired.txt" || true
echo "::endgroup::"

curl -fsS "$API/api/v1/state" > "$OUT_DIR/core-state.json"
devices="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).devices.length' "$OUT_DIR/core-state.json")"
echo "core reports $devices paired device(s)"
if [ "$devices" -lt 1 ]; then
  echo "::error::core daemon lists no paired mobile devices after the connected run"
  exit 1
fi
if grep -E "FATAL EXCEPTION|ANR in ${PKG}" -A 20 "$OUT_DIR/logcat-paired.txt" | grep -q "$PKG"; then
  echo "::error::$PKG crashed or hit an ANR after pairing; see logcat-paired.txt"
  exit 1
fi
{
  echo ""
  echo "- Connected test (pin + Keystore bearer + state/WSS sync + note + approval-gated task) passed against the real core on \`https://10.0.2.2:${AETHEROS_MESH_PORT:-4318}\`."
  echo "- Shipped APK paired via debug launch extra; core lists $devices paired device(s). Screens: android-nodes.png, android-tasks.png."
} >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
