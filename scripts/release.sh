#!/bin/bash
set -euo pipefail

# 本机一键双端打包并发布到 GitHub Release（macOS Apple Silicon .zip + Windows x64 绿色单文件 .exe）
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
REPO="shicraft/clipLine"
TAG=""
CUSTOM_NOTES="${RELEASE_NOTES:-}"
NOTES_FILE=""

while [ $# -gt 0 ]; do
  case "$1" in
    --notes)
      CUSTOM_NOTES="${2:-}"
      shift 2
      ;;
    --notes-file)
      NOTES_FILE="${2:-}"
      shift 2
      ;;
    -*)
      echo "未知参数: $1" >&2
      exit 1
      ;;
    *)
      if [ -z "$TAG" ]; then
        TAG="$1"
      fi
      shift
      ;;
  esac
done

TAG="${TAG:-$(git -C "$ROOT_DIR" describe --tags --abbrev=0)}"

if [ -z "$TAG" ]; then
  echo "用法: ./scripts/release.sh <tag> [--notes \"更新内容\"] [--notes-file path]" >&2
  exit 1
fi

# 提取当前版本的更新内容：优先 --notes / --notes-file / RELEASE_NOTES，其次读取 CHANGELOG.md 对应版本小节，最后回退 git commit 列表
resolve_changelog_body() {
  if [ -n "$NOTES_FILE" ] && [ -f "$NOTES_FILE" ]; then
    cat "$NOTES_FILE"
    return
  fi
  if [ -n "$CUSTOM_NOTES" ]; then
    printf '%s\n' "$CUSTOM_NOTES"
    return
  fi
  if [ -f "$ROOT_DIR/CHANGELOG.md" ]; then
    local extracted
    extracted="$(awk -v tag="$TAG" '
      $0 ~ "^##[[:space:]]+" tag "([[:space:]]|$)" { in_sec = 1; next }
      /^##[[:space:]]+/ && in_sec { exit }
      in_sec { print }
    ' "$ROOT_DIR/CHANGELOG.md" | sed -e '/./,$!d')"
    if [ -n "$extracted" ]; then
      printf '%s\n' "$extracted"
      return
    fi
  fi
  local prev_tag
  prev_tag="$(git -C "$ROOT_DIR" tag --sort=-v:refname | grep -v "^${TAG}$" | head -n 1 || true)"
  if [ -n "$prev_tag" ]; then
    git -C "$ROOT_DIR" log "${prev_tag}..HEAD" --no-merges --pretty=format:"- %s" || true
  else
    git -C "$ROOT_DIR" log -n 10 --no-merges --pretty=format:"- %s" || true
  fi
}

# 优先使用已登录的 gh CLI，否则回退为系统自带 curl + GITHUB_TOKEN
USE_GH=0
if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  USE_GH=1
elif [ -z "${GITHUB_TOKEN:-}" ]; then
  echo "未检测到已登录的 gh CLI，且未设置 GITHUB_TOKEN。" >&2
  echo "请先运行 gh auth login 或在 ~/.zshrc 配置 export GITHUB_TOKEN=..." >&2
  exit 1
fi

# 兼容默认 PATH 为旧版 Node 的环境（优先选用 nvm 中的 Node 20/22）
NODE_MAJOR="$(node -v 2>/dev/null | sed 's/^v//' | cut -d. -f1 || echo 0)"
if [ "${NODE_MAJOR:-0}" -lt 20 ]; then
  for dir in "$HOME"/.nvm/versions/node/v22*/bin "$HOME"/.nvm/versions/node/v20*/bin; do
    if [ -x "$dir/node" ]; then
      export PATH="$dir:$PATH"
      break
    fi
  done
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR" "$ROOT_DIR/macos/build"' EXIT

# 1. 本地编译并自测 macOS 版
echo "==> [1/3] Building & self-testing macOS app ($TAG)..."
bash "$ROOT_DIR/macos/build.sh"
MAC_ASSET_NAME="ClipLine-${TAG}-macos-arm64.zip"
MAC_ZIP="$TMP_DIR/$MAC_ASSET_NAME"
ditto -c -k --sequesterRsrc --keepParent "$ROOT_DIR/macos/build/ClipLine.app" "$MAC_ZIP"
echo "    macOS artifact: $(du -h "$MAC_ZIP" | awk '{print $1}') ($MAC_ASSET_NAME)"

# 2. 本地自测并交叉编译 Windows 轻量绿色单文件版（Tauri 2 + 系统 WebView2，约 4.5 MB）
echo "==> [2/3] Testing & cross-building Windows Tauri 2 portable .exe ($TAG)..."
WIN_DIR="$ROOT_DIR/windows"
bash "$WIN_DIR/build-win.sh"

WIN_VER="$(sed -n 's/^[[:space:]]*"version":[[:space:]]*"\([^"]*\)".*/\1/p' "$WIN_DIR/src-tauri/tauri.conf.json" | head -n 1)"
WIN_EXE="$WIN_DIR/dist/ClipLine-${WIN_VER}-win-x64.exe"
if [ ! -f "$WIN_EXE" ]; then
  echo "未找到打包产物: $WIN_EXE" >&2
  exit 1
fi
WIN_ASSET_NAME="$(basename "$WIN_EXE")"
echo "    Windows artifact: $(du -h "$WIN_EXE" | awk '{print $1}') ($WIN_ASSET_NAME)"

CHANGELOG_BODY="$(resolve_changelog_body | sed -e 's/[[:space:]]*$//')"
if [ -z "$CHANGELOG_BODY" ]; then
  CHANGELOG_BODY="- 体验优化与问题修复"
fi

NOTES="## ClipLine ${TAG}

### 更新内容
${CHANGELOG_BODY}

### 下载说明
- **macOS（Apple Silicon，macOS 14.0+）**：下载 \`${MAC_ASSET_NAME}\`，解压后将 \`ClipLine.app\` 拖入「应用程序」文件夹即可使用。
- **Windows（x64 免安装绿色单文件）**：下载 \`${WIN_ASSET_NAME}\`，双击直接运行。

> 提示：应用暂未购买商业签名证书，首次打开时 macOS 若提示「无法验证开发者」可在「系统设置 → 隐私与安全性」点「仍要打开」；Windows 若弹出 SmartScreen 点「更多信息 → 仍要运行」。"

# 3. 创建或更新 GitHub Release（自动确保非草稿、同步更新说明且设为 Latest）
echo "==> [3/3] Uploading assets to GitHub Release $TAG..."
if [ "$USE_GH" -eq 1 ]; then
  if gh release view "$TAG" --repo "$REPO" >/dev/null 2>&1; then
    gh release upload "$TAG" "$MAC_ZIP" "$WIN_EXE" --repo "$REPO" --clobber
    gh release edit "$TAG" --notes "$NOTES" --draft=false --latest --repo "$REPO" >/dev/null
  else
    gh release create "$TAG" "$MAC_ZIP" "$WIN_EXE" \
      --repo "$REPO" \
      --title "ClipLine $TAG" \
      --notes "$NOTES" \
      --latest
  fi
else
  API="https://api.github.com/repos/$REPO"
  RELEASE_JSON="$(curl -fsSL -H "Authorization: Bearer $GITHUB_TOKEN" -H "Accept: application/vnd.github+json" "$API/releases/tags/$TAG" 2>/dev/null || true)"
  RELEASE_ID="$(printf '%s' "$RELEASE_JSON" | ruby -rjson -e 'r = (JSON.parse(STDIN.read) rescue {}); puts r["id"] || ""')"

  if [ -z "$RELEASE_ID" ]; then
    CREATE_BODY="$(TAG="$TAG" NOTES="$NOTES" ruby -rjson -e 'puts JSON.generate({tag_name: ENV["TAG"], name: "ClipLine #{ENV["TAG"]}", body: ENV["NOTES"], draft: false, make_latest: "true"})')"
    RELEASE_JSON="$(curl -fsSL -X POST -H "Authorization: Bearer $GITHUB_TOKEN" -H "Accept: application/vnd.github+json" -d "$CREATE_BODY" "$API/releases")"
    RELEASE_ID="$(printf '%s' "$RELEASE_JSON" | ruby -rjson -e 'puts JSON.parse(STDIN.read)["id"]')"
  fi

  upload_asset() {
    local file_path="$1"
    local asset_name="$2"
    local content_type="$3"
    local old_id
    old_id="$(printf '%s' "$RELEASE_JSON" | ASSET_NAME="$asset_name" ruby -rjson -e 'a = (JSON.parse(STDIN.read)["assets"] || []).find { |x| x["name"] == ENV["ASSET_NAME"] }; puts a ? a["id"] : ""')"
    if [ -n "$old_id" ]; then
      curl -fsSL -X DELETE -H "Authorization: Bearer $GITHUB_TOKEN" -H "Accept: application/vnd.github+json" "$API/releases/assets/$old_id" >/dev/null
    fi
    curl -fsSL -X POST \
      -H "Authorization: Bearer $GITHUB_TOKEN" \
      -H "Content-Type: $content_type" \
      --data-binary "@$file_path" \
      "https://uploads.github.com/repos/$REPO/releases/$RELEASE_ID/assets?name=$asset_name" >/dev/null
  }

  upload_asset "$MAC_ZIP" "$MAC_ASSET_NAME" "application/zip"
  upload_asset "$WIN_EXE" "$WIN_ASSET_NAME" "application/octet-stream"
fi

echo "==> Done! https://github.com/$REPO/releases/tag/$TAG"
