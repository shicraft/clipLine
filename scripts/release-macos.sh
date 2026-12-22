#!/bin/bash
set -euo pipefail

# 本机编译 macOS Apple Silicon 安装包并直接上传到对应标签的 GitHub Release（彻底绕过 GitHub macOS 排队）
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
REPO="shiruijie97-source/clipLine"
TAG="${1:-$(git -C "$ROOT_DIR" describe --tags --abbrev=0)}"

if [ -z "$TAG" ]; then
  echo "用法: ./scripts/release-macos.sh <tag>，例如 ./scripts/release-macos.sh v1.0.2" >&2
  exit 1
fi

if ! command -v gh >/dev/null 2>&1; then
  echo "未检测到 gh CLI，请先运行: brew install gh && gh auth login" >&2
  exit 1
fi

gh auth status >/dev/null 2>&1 || {
  echo "gh 尚未登录 GitHub，请先运行: gh auth login" >&2
  exit 1
}

echo "==> Building macOS app for $TAG..."
bash "$ROOT_DIR/macos/build.sh"

TMP_ZIP="$(mktemp -d)/ClipLine-${TAG}-macos-arm64.zip"
trap 'rm -rf "$(dirname "$TMP_ZIP")" "$ROOT_DIR/macos/build"' EXIT

echo "==> Packaging $TMP_ZIP..."
ditto -c -k --sequesterRsrc --keepParent "$ROOT_DIR/macos/build/ClipLine.app" "$TMP_ZIP"

NOTES="## ClipLine ${TAG}

### 下载说明
- **macOS（Apple Silicon，macOS 14.0+）**：下载 \`ClipLine-${TAG}-macos-arm64.zip\`，解压后将 \`ClipLine.app\` 拖入「应用程序」文件夹即可使用。
- **Windows（x64 免安装绿色单文件）**：下载 \`ClipLine-*-win-x64.exe\`，双击直接运行。

> 提示：应用暂未购买商业签名证书，首次打开时 macOS 若提示「无法验证开发者」可在「系统设置 → 隐私与安全性」点「仍要打开」；Windows 若弹出 SmartScreen 点「更多信息 → 仍要运行」。"

echo "==> Uploading macOS zip to GitHub Release $TAG..."
if gh release view "$TAG" --repo "$REPO" >/dev/null 2>&1; then
  gh release upload "$TAG" "$TMP_ZIP" --repo "$REPO" --clobber
else
  gh release create "$TAG" "$TMP_ZIP" \
    --repo "$REPO" \
    --title "ClipLine $TAG" \
    --notes "$NOTES"
fi

echo "==> Done! https://github.com/$REPO/releases/tag/$TAG"
