#!/usr/bin/env bash
# Build NeonSurvivorX1200.apk without Gradle.
# Needs: JDK 17 (JAVA_HOME) + Android SDK build-tools 34 + platform 34
# (ANDROID_SDK_ROOT or ANDROID_HOME). Run `npm run build` in the repo
# root first so ../dist exists — it is bundled into the APK for
# offline solo play. The build FAILS if ../dist is missing: an APK
# without the bundled game opens blank, so never ship one.
set -euo pipefail
cd "$(dirname "$0")"

VERSION_CODE=2
VERSION_NAME=1.1

JAVA_HOME="${JAVA_HOME:?Set JAVA_HOME to a JDK 17 install}"
SDK="${ANDROID_SDK_ROOT:-${ANDROID_HOME:?Set ANDROID_SDK_ROOT to your Android SDK}}"
BT="$SDK/build-tools/34.0.0"
ANDROID_JAR="$SDK/platforms/android-34/android.jar"
export PATH="$JAVA_HOME/bin:$PATH"

if [ ! -f ../dist/index.html ]; then
  echo "ERROR: ../dist/index.html not found — run 'npm run build' in the repo root first." >&2
  exit 1
fi

rm -rf build app/src/main/assets/www
mkdir -p build/gen build/classes build/dexout app/src/main/assets/www
cp -r ../dist/. app/src/main/assets/www/

# Resources + manifest -> unsigned APK skeleton + R.java
"$BT/aapt2" compile --dir app/res -o build/compiled.zip
"$BT/aapt2" link -o build/app-unsigned.apk \
  -I "$ANDROID_JAR" \
  --manifest app/AndroidManifest.xml \
  -A app/src/main/assets \
  --java build/gen \
  --min-sdk-version 24 --target-sdk-version 34 \
  --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" \
  build/compiled.zip

# Java -> class -> dex
find app/java build/gen -name '*.java' > build/sources.txt
javac -encoding UTF-8 -source 8 -target 8 -bootclasspath "$ANDROID_JAR" -d build/classes @build/sources.txt
"$BT/d8" --lib "$ANDROID_JAR" --min-api 24 --output build/dexout \
  $(find build/classes -name '*.class')
(cd build/dexout && zip -q ../app-unsigned.apk classes.dex)

# Align + sign. The keystore lives OUTSIDE build/ (which is wiped every
# run) so every build is signed with the SAME key and installs over the
# previous version. It is gitignored (*.keystore) — back it up; losing
# it means users must uninstall before updating. Use a release key for
# the Play Store. Override with KEYSTORE=/path/to/keystore.
KEYSTORE="${KEYSTORE:-signing/debug.keystore}"
mkdir -p "$(dirname "$KEYSTORE")"
"$BT/zipalign" -f 4 build/app-unsigned.apk build/app-aligned.apk
if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair -keystore "$KEYSTORE" -storepass android \
    -keypass android -alias androiddebugkey -keyalg RSA -keysize 2048 \
    -validity 10000 -dname "CN=Android Debug,O=Android,C=US" >/dev/null 2>&1
fi
"$BT/apksigner" sign --ks "$KEYSTORE" --ks-pass pass:android \
  --key-pass pass:android --out NeonSurvivorX1200.apk build/app-aligned.apk
"$BT/apksigner" verify --verbose NeonSurvivorX1200.apk

# Sanity: the bundled entry + its JS/CSS must be inside the APK.
for f in assets/www/index.html classes.dex; do
  unzip -l NeonSurvivorX1200.apk "$f" >/dev/null || { echo "ERROR: $f missing from APK" >&2; exit 1; }
done
unzip -l NeonSurvivorX1200.apk | grep -E 'assets/www/assets/.*\.js' >/dev/null \
  || { echo "ERROR: game JS bundle missing from APK" >&2; exit 1; }

ls -la NeonSurvivorX1200.apk
sha256sum NeonSurvivorX1200.apk
