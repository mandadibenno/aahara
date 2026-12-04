#!/usr/bin/env bash
# Installs the APK in ./apk, opens Ojas and the watch-sync screen, and fails on a crash.
set -u
PKG=com.aahara.sync
APK=$(ls apk/*.apk | head -1)
adb install -r "$APK" || exit 1
adb logcat -c
check() {
  local name=$1
  sleep 12
  adb logcat -d > "logcat-$name.txt"
  if grep -qE "FATAL EXCEPTION|AndroidRuntime: Process: $PKG" "logcat-$name.txt"; then
    echo "::error::$name crashed"
    grep -A40 "FATAL EXCEPTION" "logcat-$name.txt" | head -60
    return 1
  fi
  if ! adb shell pidof "$PKG" >/dev/null; then echo "::warning::$name: process not running after launch"; fi
  echo "$name: no crash"
}
fail=0
adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1
check launcher || fail=1
adb shell am force-stop "$PKG"; adb logcat -c
adb shell am start -W -a android.intent.action.VIEW -d "aahara://sync" "$PKG"
check sync || fail=1
exit $fail
