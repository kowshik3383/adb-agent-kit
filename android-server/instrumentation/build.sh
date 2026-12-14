#!/usr/bin/env bash
# Build a disposable, self-instrumenting test APK with an ephemeral signing key.
set -euo pipefail
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
: "${sdk:?Set ANDROID_HOME or ANDROID_SDK_ROOT}"
if [[ -n ${JAVA_HOME_17_X64:-} ]]; then
  export PATH="$JAVA_HOME_17_X64/bin:$PATH"
fi
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
mkdir -p "$out/classes" "$out/dex"
platform="$sdk/platforms/android-34/android.jar"
tools="$sdk/build-tools/34.0.0"
javac --release 8 -classpath "$platform" -d "$out/classes" \
  "$here/../src/com/adbk/ServerCore.java" "$here/InstrumentationServer.java"
jar cf "$out/classes.jar" -C "$out/classes" .
"$tools/d8" --lib "$platform" --min-api 26 --output "$out/dex" "$out/classes.jar"
"$tools/aapt2" link --manifest "$here/AndroidManifest.xml" -I "$platform" \
  --min-sdk-version 26 --target-sdk-version 34 -o "$out/unsigned.apk"
(cd "$out/dex" && jar uf "$out/unsigned.apk" classes.dex)
"$tools/zipalign" -f 4 "$out/unsigned.apk" "$out/aligned.apk"
keytool -genkeypair -noprompt -keystore "$out/test.keystore" -alias instrument -keyalg RSA \
  -keysize 2048 -validity 7 -storepass adbk-test -keypass adbk-test -dname CN=ADBK-Instrument
"$tools/apksigner" sign --ks "$out/test.keystore" --ks-pass pass:adbk-test \
  --key-pass pass:adbk-test --out "$out/server.apk" "$out/aligned.apk"
"$tools/apksigner" verify "$out/server.apk"
mkdir -p "$(dirname "$1")"
cp "$out/server.apk" "$1"
