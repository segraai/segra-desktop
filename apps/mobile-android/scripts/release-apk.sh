#!/usr/bin/env bash
# Builds a signed release APK into dist/ and writes SHA256SUMS.
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ -z "${SEGRA_ANDROID_KEYSTORE:-}" ]]; then
  echo "error: SEGRA_ANDROID_KEYSTORE is not set (path to the release keystore, outside the repo)." >&2
  exit 1
fi
if [[ ! -f "$SEGRA_ANDROID_KEYSTORE" ]]; then
  echo "error: keystore not found at $SEGRA_ANDROID_KEYSTORE" >&2
  exit 1
fi

./gradlew assembleRelease

version_name=$(sed -n 's/^[[:space:]]*versionName = "\([^"]*\)".*/\1/p' app/build.gradle.kts | head -n1)
if [[ -z "$version_name" ]]; then
  echo "error: could not read versionName from app/build.gradle.kts" >&2
  exit 1
fi

apk_src="app/build/outputs/apk/release/app-release.apk"
if [[ ! -f "$apk_src" ]]; then
  echo "error: expected APK not found at $apk_src" >&2
  exit 1
fi

mkdir -p dist
apk_name="segra-mobile-${version_name}.apk"
cp "$apk_src" "dist/$apk_name"
(cd dist && sha256sum "$apk_name" > SHA256SUMS)

echo "Wrote dist/$apk_name"
cat dist/SHA256SUMS
