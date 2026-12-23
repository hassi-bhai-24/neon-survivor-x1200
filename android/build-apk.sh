#!/usr/bin/env bash
# Build NeonSurvivorX1200.apk without Gradle.
# Needs: JDK 17 (JAVA_HOME) + Android SDK build-tools 34 + platform 34
# (ANDROID_SDK_ROOT or ANDROID_HOME). Run `npm run build` in the repo
# root first so ../dist exists — it is bundled into the APK for
# offline solo play.
set -euo pipefail
cd "$(dirname "$0")"

JAVA_HOME="${JAVA_HOME:?Set JAVA_HOME to a JDK 17 install}"
SDK="${ANDROID_SDK_ROOT:-${ANDROID_HOME:?Set ANDROID_SDK_ROOT to your Android SDK}}"
BT="$SDK/build-tools/34.0.0"
ANDROID_JAR="$SDK/platforms/android-34/android.jar"
export PATH="$JAVA_HOME/bin:$PATH"

rm -rf build app/src/main/assets/www
mkdir -p build/gen build/classes build/dexout app/src/main/assets/www
if [ -d ../dist ]; then
  cp -r ../dist/. app/src/main/assets/www/
else
  echo "WARN: ../dist not found — APK will have no bundled game (game_url mode only)." >&2
fi

# Resources + manifest -> unsigned APK skeleton + R.java
"$BT/aapt2" compile --dir app/res -o build/compiled.zip
"$BT/aapt2" link -o build/app-unsigned.apk \
  -I "$ANDROID_JAR" \
  --manifest app/AndroidManifest.xml \
  -A app/src/main/assets \
  --java build/gen \
  --min-sdk-version 24 --target-sdk-version 34 \
  --version-code 1 --version-name 1.0 \
  build/compiled.zip

# Java -> class -> dex
find app/java build/gen -name '*.java' > build/sources.txt
javac -encoding UTF-8 -source 8 -target 8 -bootclasspath "$ANDROID_JAR" -d build/classes @build/sources.txt
"$BT/d8" --lib "$ANDROID_JAR" --min-api 24 --output build/dexout \
  $(find build/classes -name '*.class')
(cd build/dexout && zip -q ../app-unsigned.apk classes.dex)

# Align + sign (local debug key; use a release key for Play Store)
"$BT/zipalign" -f 4 build/app-unsigned.apk build/app-aligned.apk
if [ ! -f build/debug.keystore ]; then
  keytool -genkeypair -keystore build/debug.keystore -storepass android \
    -keypass android -alias androiddebugkey -keyalg RSA -keysize 2048 \
    -validity 10000 -dname "CN=Android Debug,O=Android,C=US" >/dev/null 2>&1
fi
"$BT/apksigner" sign --ks build/debug.keystore --ks-pass pass:android \
  --key-pass pass:android --out NeonSurvivorX1200.apk build/app-aligned.apk
"$BT/apksigner" verify --verbose NeonSurvivorX1200.apk
ls -la NeonSurvivorX1200.apk
sha256sum NeonSurvivorX1200.apk
