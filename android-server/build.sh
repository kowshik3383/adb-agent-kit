#!/usr/bin/env bash
set -euo pipefail
# Rebuild assets/adbk-server.jar on Linux/macOS with JDK + Android SDK build-tools.
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
JAVA_HOME_DIR="${JAVA_HOME:-}"
API="${API:-android-36}"
BUILD_TOOLS="${BUILD_TOOLS:-36.0.0}"

if [ -z "$SDK" ]; then echo "Set ANDROID_HOME or ANDROID_SDK_ROOT" >&2; exit 1; fi
if [ -z "$JAVA_HOME_DIR" ]; then
  JAVAC_BIN="$(command -v javac)"
  JAR_BIN="$(command -v jar)"
else
  JAVAC_BIN="$JAVA_HOME_DIR/bin/javac"
  JAR_BIN="$JAVA_HOME_DIR/bin/jar"
fi

ANDROID_JAR="$SDK/platforms/$API/android.jar"
D8_BIN="$SDK/build-tools/$BUILD_TOOLS/d8"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

cd "$HERE"
rm -rf serverclasses stubclasses dex ../assets/adbk-server.jar
mkdir -p serverclasses stubclasses dex ../assets

"$JAVAC_BIN" -nowarn -source 8 -target 8 -cp "$ANDROID_JAR" -d stubclasses $(find stubs -name '*.java')
"$JAVAC_BIN" -nowarn -source 8 -target 8 -cp "$ANDROID_JAR:stubclasses" -d serverclasses src/com/adbk/Server.java src/com/adbk/ServerCore.java src/android/test/RepetitiveTest.java
"$D8_BIN" --lib "$ANDROID_JAR" --lib stubclasses --min-api 26 --output dex serverclasses/com/adbk/Server.class serverclasses/com/adbk/ServerCore.class serverclasses/android/test/RepetitiveTest.class
"$JAR_BIN" cf ../assets/adbk-server.jar -C dex classes.dex
echo "Built assets/adbk-server.jar"
