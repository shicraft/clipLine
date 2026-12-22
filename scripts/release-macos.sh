#!/bin/bash
set -euo pipefail

# 本机编译 macOS Apple Silicon 安装包并直接上传到 GitHub Release（优先用 gh，无 gh 时回退为系统 curl + GITHUB_TOKEN）
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
REPO="shiruijie97-source/clipLine"
TAG="${1:-$(git -C "$ROOT_DIR" describe --tags --abbrev=0)}"

if [ -z "$TAG" ]; then
  echo "用法: ./scripts/release-macos.sh <tag>，例如 ./scripts/release-macos.sh v1.0.2" >&2
  exit 1
fi

USE_GH=0
if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  USE_GH=1
elif [ -z "${GITHUB_TOKEN:-}" ]; then
  echo "未检测到已登录的 gh CLI，且未设置 GITHUB_TOKEN。" >&2
  echo "任选其一后重试：" >&2
  echo "  1) 安装并登录 gh: gh auth login" >&2
  echo "  2) 直接传入 Token: GITHUB_TOKEN=ghp_xxx ./scripts/release-macos.sh $TAG" >&2
  exit 1
fi

echo "==> Building macOS app for $TAG..."
bash "$ROOT_DIR/macos/build.sh"

ASSET_NAME="ClipLine-${TAG}-macos-arm64.zip"
TMP_DIR="$(mktemp -d)"
TMP_ZIP="$TMP_DIR/$ASSET_NAME"
trap 'rm -rf "$TMP_DIR" "$ROOT_DIR/macos/build"' EXIT

echo "==> Packaging $ASSET_NAME..."
ditto -c -k --sequesterRsrc --keepParent "$ROOT_DIR/macos/build/ClipLine.app" "$TMP_ZIP"

NOTES="## ClipLine ${TAG}

### 下载说明
- **macOS（Apple Silicon，macOS 14.0+）**：下载 \`${ASSET_NAME}\`，解压后将 \`ClipLine.app\` 拖入「应用程序」文件夹即可使用。
- **Windows（x64 免安装绿色单文件）**：下载 \`ClipLine-*-win-x64.exe\`，双击直接运行。

> 提示：应用暂未购买商业签名证书，首次打开时 macOS 若提示「无法验证开发者」可在「系统设置 → 隐私与安全性」点「仍要打开」；Windows 若弹出 SmartScreen 点「更多信息 → 仍要运行」。"

echo "==> Uploading $ASSET_NAME to GitHub Release $TAG..."
if [ "$USE_GH" -eq 1 ]; then
  if gh release view "$TAG" --repo "$REPO" >/dev/null 2>&1; then
    gh release upload "$TAG" "$TMP_ZIP" --repo "$REPO" --clobber
  else
    gh release create "$TAG" "$TMP_ZIP" \
      --repo "$REPO" \
      --title "ClipLine $TAG" \
      --notes "$NOTES"
  fi
else
  API="https://api.github.com/repos/$REPO"
  RELEASE_JSON="$(curl -fsSL -H "Authorization: Bearer $GITHUB_TOKEN" -H "Accept: application/vnd.github+json" "$API/releases/tags/$TAG" 2>/dev/null || true)"
  RELEASE_ID="$(printf '%s' "$RELEASE_JSON" | ruby -rjson -e 'r = (JSON.parse(STDIN.read) rescue {}); puts r["id"] || ""')"

  if [ -z "$RELEASE_ID" ]; then
    CREATE_BODY="$(TAG="$TAG" NOTES="$NOTES" ruby -rjson -e 'puts JSON.generate({tag_name: ENV["TAG"], name: "ClipLine #{ENV["TAG"]}", body: ENV["NOTES"]})')"
    RELEASE_JSON="$(curl -fsSL -X POST -H "Authorization: Bearer $GITHUB_TOKEN" -H "Accept: application/vnd.github+json" -d "$CREATE_BODY" "$API/releases")"
    RELEASE_ID="$(printf '%s' "$RELEASE_JSON" | ruby -rjson -e 'puts JSON.parse(STDIN.read)["id"]')"
  else
    # 若同名附件已存在先删除再重传（对齐 gh --clobber）
    OLD_ASSET_ID="$(printf '%s' "$RELEASE_JSON" | ASSET_NAME="$ASSET_NAME" ruby -rjson -e 'a = (JSON.parse(STDIN.read)["assets"] || []).find { |x| x["name"] == ENV["ASSET_NAME"] }; puts a ? a["id"] : ""')"
    if [ -n "$OLD_ASSET_ID" ]; then
      curl -fsSL -X DELETE -H "Authorization: Bearer $GITHUB_TOKEN" -H "Accept: application/vnd.github+json" "$API/releases/assets/$OLD_ASSET_ID" >/dev/null
    fi
  fi

  curl -fsSL -X POST \
    -H "Authorization: Bearer $GITHUB_TOKEN" \
    -H "Content-Type: application/zip" \
    --data-binary "@$TMP_ZIP" \
    "https://uploads.github.com/repos/$REPO/releases/$RELEASE_ID/assets?name=$ASSET_NAME" >/dev/null
fi

echo "==> Done! https://github.com/$REPO/releases/tag/$TAG"
