#!/usr/bin/env bash
set -euo pipefail
test "$(git rev-parse HEAD)" = "$SOURCE"
export PATH="$PWD/node_modules/.bin:$PATH"
export T3CODE_CLERK_PUBLISHABLE_KEY T3CODE_CLERK_CLI_OAUTH_CLIENT_ID
T3CODE_CLERK_PUBLISHABLE_KEY=$(sed -n 's/^T3CODE_CLERK_PUBLISHABLE_KEY=//p' .env.example | tr -d '\r')
T3CODE_CLERK_CLI_OAUTH_CLIENT_ID=$(sed -n 's/^T3CODE_CLERK_CLI_OAUTH_CLIENT_ID=//p' .env.example | tr -d '\r')
test -n "$T3CODE_CLERK_PUBLISHABLE_KEY"
test -n "$T3CODE_CLERK_CLI_OAUTH_CLIENT_ID"
out=../packages
mkdir "$out"
arch=x64
kind=dir
hook=()
case "$1" in
  mac) arch=arm64 ;;
  linux) kind=AppImage; triple=x86_64-unknown-linux-gnu; key=linux-x64; ext= ;;
  win) triple=x86_64-pc-windows-msvc; key=win32-x64; ext=.exe
       hook=(--import "$(node -p "require('node:url').pathToFileURL('../control/win-locales.mjs').href")") ;;
  *) exit 2 ;;
esac
if [[ "$1" != mac ]]; then
  cargo build --locked --release --manifest-path native/resource-monitor/Cargo.toml --target "$triple"
  mkdir -p "../monitor/$key"
  cp "native/resource-monitor/target/$triple/release/t3-resource-monitor$ext" "../monitor/$key/"
  export T3CODE_DESKTOP_REUSE_RESOURCE_MONITOR=true
fi
node ${hook[@]+"${hook[@]}"} scripts/build-desktop-artifact.ts --platform "$1" --arch "$arch" --target "$kind" \
  --build-version "$APP_VERSION" --output-dir ../desktop --verbose
case "$1" in
  mac)
    app="../desktop/mac-arm64/T3 Code (Beta).app"
    test ! -e "$app/Contents/Resources/app-update.yml"
    for bin in "$app/Contents/MacOS/T3 Code (Beta)" \
               "$app/Contents/Frameworks/Electron Framework.framework/Electron Framework" \
               "$app/Contents/Resources/resource-monitor/t3-resource-monitor" \
               "$app/Contents/Resources/apple-speech/t3-apple-speech"; do
      lipo "$bin" -verify_arch arm64
    done
    # Native add-ons built for the Intel host cannot load in the ARM64 app.
    while IFS= read -r -d '' bin; do
      if [[ $(file -b "$bin") == Mach-O* ]]; then
        lipo "$bin" -verify_arch arm64 || { echo "No arm64 slice in $bin"; exit 1; }
      fi
    done < <(find "$app/Contents/Resources" -type f \( -name '*.node' -o -name '*.dylib' \) -print0)
    codesign --deep --force --preserve-metadata=entitlements --sign - "$app"
    codesign --verify --deep --strict "$app"
    COPYFILE_DISABLE=1 tar -czf "$out/mac-arm64.tar.gz" -C ../desktop/mac-arm64 'T3 Code (Beta).app' ;;
  linux)
    cp ../desktop/*.AppImage "$out/linux-x64.AppImage"
    chmod +x "$out/linux-x64.AppImage"
    "$out/linux-x64.AppImage" --appimage-extract >/dev/null
    test ! -e squashfs-root/resources/app-update.yml ;;
  win)
    test -f '../desktop/win-unpacked/T3 Code (Beta).exe'
    test ! -e ../desktop/win-unpacked/resources/app-update.yml
    (cd ../desktop/win-unpacked && 7z a -tzip -mx=3 ../../packages/win-x64-desktop.zip .) ;;
esac
if [[ "$1" != mac ]]; then
  node apps/server/scripts/cli.ts build-exe --verbose
  node scripts/build-cli-archive.ts --version "$APP_VERSION" --platform "$1" --arch x64 \
    --resource-monitor-dir ../monitor --output-dir ../cli
  if [[ "$1" == linux ]]; then
    cp ../cli/*.tar.gz "$out/linux-x64.tar.gz"
  else
    cp ../cli/*.zip "$out/win-x64-server.zip"
  fi
fi
for file in "$out"/*; do
  bytes=$(wc -c < "$file")
  ((bytes > 0 && bytes < 2147483648))
done
