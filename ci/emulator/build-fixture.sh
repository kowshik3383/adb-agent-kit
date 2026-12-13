#!/usr/bin/env bash
set -euo pipefail
# Match the tested javac version when multiple JDKs are installed on Actions.
if [[ -n ${JAVA_HOME_17_X64:-} ]]; then
  export JAVA_HOME="$JAVA_HOME_17_X64"
  export PATH="$JAVA_HOME/bin:$PATH"
fi
javac -version
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
: "${sdk:?Set ANDROID_HOME or ANDROID_SDK_ROOT}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
out="$1"
mkdir -p "$out/classes" "$out/dex"
out="$(cd "$out" && pwd)"
tools="$sdk/build-tools/34.0.0"
platform="$sdk/platforms/android-34/android.jar"
javac --release 8 -classpath "$platform" -d "$out/classes" "$here/MainActivity.java" "$here/JourneyActivity.java"
jar cf "$out/classes.jar" -C "$out/classes" .
"$tools/d8" --lib "$platform" --min-api 26 --output "$out/dex" "$out/classes.jar"
"$tools/aapt2" link --manifest "$here/AndroidManifest.xml" -I "$platform" \
  --min-sdk-version 26 --target-sdk-version 34 -o "$out/fixture-unsigned.apk"
(cd "$out/dex" && jar uf "$out/fixture-unsigned.apk" classes.dex)
"$tools/zipalign" -f 4 "$out/fixture-unsigned.apk" "$out/fixture-aligned.apk"
keytool -genkeypair -noprompt -keystore "$out/fixture.keystore" -alias fixture -keyalg RSA \
  -keysize 2048 -validity 7 -storepass fixture-test -keypass fixture-test -dname CN=ADBK-Smoke
"$tools/apksigner" sign --ks "$out/fixture.keystore" --ks-pass pass:fixture-test \
  --key-pass pass:fixture-test --out "$out/fixture.apk" "$out/fixture-aligned.apk"
"$tools/apksigner" verify "$out/fixture.apk"
