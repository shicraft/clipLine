#!/usr/bin/env bash
set -euo pipefail

# ClipLine Windows 轻量版（Tauri 2 + 系统 WebView2）macOS 本地交叉编译脚本
ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
TAURI_DIR="$ROOT_DIR/src-tauri"
DIST_DIR="$ROOT_DIR/dist"

export PATH="/opt/homebrew/opt/rustup/bin:/opt/homebrew/opt/llvm/bin:/opt/homebrew/opt/lld/bin:$HOME/.cargo/bin:$PATH"
for dir in "$HOME"/.nvm/versions/node/v22*/bin "$HOME"/.nvm/versions/node/v20*/bin; do
  if [ -x "$dir/node" ]; then
    export PATH="$dir:$PATH"
    break
  fi
done

VERSION="$(sed -n 's/^[[:space:]]*"version":[[:space:]]*"\([^"]*\)".*/\1/p' "$TAURI_DIR/tauri.conf.json" | head -n 1)"
if [[ -z "$VERSION" ]]; then
  echo "无法从 tauri.conf.json 读取版本号" >&2
  exit 1
fi

echo "==> [1/4] 校验前端 JS 语法与本地页面渲染冒烟..."
for js in tauri-bridge.js extras.js bar.js detail.js hint.js sticker.js; do
  node --check "$ROOT_DIR/src/renderer/$js"
done
node "$ROOT_DIR/tests/ui-smoke.js"

echo "==> [2/4] 运行 Rust 核心单元测试..."
(cd "$TAURI_DIR" && cargo test)

echo "==> [3/4] 本地交叉编译 Windows x64 单文件 .exe (Tauri 2 + cargo-xwin)..."
(cd "$TAURI_DIR" && cargo xwin build --release --target x86_64-pc-windows-msvc)

OUT_EXE="${CARGO_TARGET_DIR:-$TAURI_DIR/target}/x86_64-pc-windows-msvc/release/ClipLine.exe"
if [[ ! -f "$OUT_EXE" ]]; then
  echo "未找到编译产物：$OUT_EXE" >&2
  exit 1
fi

echo "==> [4/4] 导出并校验最终便携版 .exe..."
mkdir -p "$DIST_DIR"
TARGET_EXE="$DIST_DIR/ClipLine-${VERSION}-win-x64.exe"
cp -f "$OUT_EXE" "$TARGET_EXE"

file "$TARGET_EXE"
ls -lh "$TARGET_EXE"
echo "==> 完成：$TARGET_EXE"
