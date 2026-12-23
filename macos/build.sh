#!/bin/bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_NAME="ClipLine"
APP_BUNDLE="$ROOT_DIR/build/$APP_NAME.app"
CONTENTS="$APP_BUNDLE/Contents"
MACOS_DIR="$CONTENTS/MacOS"
RES_DIR="$CONTENTS/Resources"

rm -rf "$APP_BUNDLE"
mkdir -p "$MACOS_DIR" "$RES_DIR"

SWIFT_FILES=(
  "$ROOT_DIR/Sources/TaskModels.swift"
  "$ROOT_DIR/Sources/TaskStore.swift"
  "$ROOT_DIR/Sources/ClipLineExtras.swift"
  "$ROOT_DIR/Sources/ClothespinCardView.swift"
  "$ROOT_DIR/Sources/DesktopHintView.swift"
  "$ROOT_DIR/Sources/TopBarView.swift"
  "$ROOT_DIR/Sources/FloatingPanelController.swift"
  "$ROOT_DIR/Sources/UpdateManager.swift"
  "$ROOT_DIR/Sources/main.swift"
)

compile_arch() {
  local arch="$1"
  local out="$2"
  swiftc \
    -O \
    -target "${arch}-apple-macosx14.0" \
    -framework AppKit \
    -framework SwiftUI \
    -framework Carbon \
    -framework UserNotifications \
    -framework UniformTypeIdentifiers \
    "${SWIFT_FILES[@]}" \
    -o "$out"
}

if [ "${BUILD_UNIVERSAL:-0}" = "1" ]; then
  echo "==> Compiling Universal Swift binary (arm64 + x86_64)..."
  compile_arch "arm64" "$MACOS_DIR/${APP_NAME}-arm64"
  compile_arch "x86_64" "$MACOS_DIR/${APP_NAME}-x86_64"
  lipo -create "$MACOS_DIR/${APP_NAME}-arm64" "$MACOS_DIR/${APP_NAME}-x86_64" -output "$MACOS_DIR/$APP_NAME"
  rm -f "$MACOS_DIR/${APP_NAME}-arm64" "$MACOS_DIR/${APP_NAME}-x86_64"
else
  echo "==> Compiling Swift sources..."
  compile_arch "$(uname -m)" "$MACOS_DIR/$APP_NAME"
fi

cp "$ROOT_DIR/Info.plist" "$CONTENTS/Info.plist"

echo "==> Running self-tests..."
"$MACOS_DIR/$APP_NAME" --self-test

echo "==> Generating AppIcon.icns..."
ICONSET="$ROOT_DIR/build/AppIcon.iconset"
rm -rf "$ICONSET"
mkdir -p "$ICONSET"

BASE_PNG="$ROOT_DIR/build/base_icon.png"
swift - "$BASE_PNG" <<'SWIFT'
import AppKit

let outPath = CommandLine.arguments[1]
let size = NSSize(width: 1024, height: 1024)
let img = NSImage(size: size)
img.lockFocus()

// 深色圆角卡片背景
let bgRect = NSRect(x: 112, y: 80, width: 800, height: 780)
let bgPath = NSBezierPath(roundedRect: bgRect, xRadius: 120, yRadius: 120)
NSColor(red: 0.13, green: 0.15, blue: 0.18, alpha: 1.0).setFill()
bgPath.fill()
NSColor(white: 1.0, alpha: 0.16).setStroke()
bgPath.lineWidth = 10
bgPath.stroke()

// 顶部木夹子
let clipRect = NSRect(x: 452, y: 740, width: 120, height: 230)
let clipPath = NSBezierPath(roundedRect: clipRect, xRadius: 24, yRadius: 24)
NSColor(red: 0.80, green: 0.62, blue: 0.42, alpha: 1.0).setFill()
clipPath.fill()
NSColor(white: 1.0, alpha: 0.6).setFill()
NSRect(x: 452, y: 850, width: 120, height: 18).fill()

// 卡片内三条任务横线
NSColor(white: 1.0, alpha: 0.85).setFill()
NSBezierPath(roundedRect: NSRect(x: 210, y: 580, width: 460, height: 44), xRadius: 22, yRadius: 22).fill()
NSColor(white: 1.0, alpha: 0.55).setFill()
NSBezierPath(roundedRect: NSRect(x: 210, y: 460, width: 580, height: 40), xRadius: 20, yRadius: 20).fill()
NSColor(red: 0.94, green: 0.35, blue: 0.32, alpha: 0.95).setFill()
NSBezierPath(roundedRect: NSRect(x: 210, y: 340, width: 320, height: 40), xRadius: 20, yRadius: 20).fill()

img.unlockFocus()
if let tiff = img.tiffRepresentation,
   let rep = NSBitmapImageRep(data: tiff),
   let png = rep.representation(using: .png, properties: [:]) {
    try png.write(to: URL(fileURLWithPath: outPath))
}
SWIFT

sips -z 256 256   "$BASE_PNG" --out "$ICONSET/ic08.png" >/dev/null
sips -z 512 512   "$BASE_PNG" --out "$ICONSET/ic09.png" >/dev/null
sips -z 1024 1024 "$BASE_PNG" --out "$ICONSET/ic10.png" >/dev/null

swift - "$ICONSET" "$RES_DIR/AppIcon.icns" <<'SWIFT'
import Foundation

let dir = URL(fileURLWithPath: CommandLine.arguments[1])
let outURL = URL(fileURLWithPath: CommandLine.arguments[2])
var body = Data()
for type in ["ic08", "ic09", "ic10"] {
    let png = try Data(contentsOf: dir.appendingPathComponent("\(type).png"))
    body.append(contentsOf: type.utf8)
    var len = UInt32(png.count + 8).bigEndian
    body.append(Data(bytes: &len, count: 4))
    body.append(png)
}
var icns = Data("icns".utf8)
var total = UInt32(body.count + 8).bigEndian
icns.append(Data(bytes: &total, count: 4))
icns.append(body)
try icns.write(to: outURL)
SWIFT
rm -rf "$ICONSET" "$BASE_PNG"

echo "==> Ad-hoc code signing..."
codesign --force --deep --sign - "$APP_BUNDLE"

echo "==> Built successfully: $APP_BUNDLE"
