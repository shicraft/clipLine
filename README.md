# ClipLine

极简 Tendedero 风格的桌面顶部悬浮临时任务便签栏，支持 **macOS（原生 Swift / SwiftUI）** 与 **Windows（Electron 便携单文件）**。

## 核心特性

- **四边自由停靠与触发**：支持将便签栏停靠在屏幕**顶部 / 底部 / 左侧 / 右侧**任意区域，悬停触发边缘与热区范围均可独立配置（Windows 顶边默认避开浏览器右上角关闭按钮）。
- **隐藏态可爱桌面小挂件**：便签栏隐藏时可在桌面显示可拖动的「小木夹团子」挂件（带待办计数/到期红点，Windows 默认开启、双端菜单可自由开关），点击即可展开。
- **木夹子便签卡片**：点击木夹子切换优先级（普通 / 重要 / 紧急），支持文字、图片/截图拖入与粘贴、拖拽排序与底部拉条调整卡片高度。
- **需求 / 事项新建模板**：新建时支持切换「需求」（默认带 `设计评审`、`开发`、`代码评审` 子步骤）与「事项」（默认无子步骤）。
- **子步骤进度追踪与布局切换**：支持单个子步骤 0%–100% 精细进度、总进度汇总、多行粘贴回车批量新增、子步骤上下拖拽排序；支持单行横向滚动 / 超出屏幕自动换行一键切换。
- **双模式定时提醒**：支持相对倒计时（15 分 / 1 小时 / 1 天 / 自定义）与指定具体日期时间点，到期触发系统通知与提示音。
- **独立详情窗口与历史归档**：点击卡片打开可置顶、可自由缩放的详情编辑窗；已完成便签自动归档至历史记录，支持关键词实时搜索与一键恢复。
- **多显示器、开机自启与一键更新**：支持跟随鼠标所在屏幕或指定固定显示器、用户级开机自启，以及基于 GitHub Releases 的应用内检查更新与原地重启升级。

## 快捷键

| 功能 | macOS | Windows |
| :--- | :--- | :--- |
| 显示 / 隐藏并新建 | `⌃⌥N` | `Ctrl + Alt + N` |
| 搜索便签 | `⌘F` | `Ctrl + F` |
| 新建浮层快速挂上 | `⌘Enter` | `Ctrl + Enter` |
| 详情窗保存并关闭 | `⌘S` | `Ctrl + S` |

## 项目结构

```text
ClipLine/
├── macos/     # macOS 原生版本（Swift + SwiftUI + AppKit，零第三方依赖）
└── windows/   # Windows 桌面版本（Electron，支持打包为免安装绿色单文件 .exe）
```

## 构建与运行

### macOS（要求 macOS 14.0+ 及 Xcode Command Line Tools）

```bash
cd macos
./build.sh
# 编译产物位于 macos/build/ClipLine.app，可拖入 /Applications 使用
cp -R build/ClipLine.app /Applications/
open -a /Applications/ClipLine.app
```

### Windows（要求 Node.js 20+）

```bash
cd windows
npm install
npm test          # 运行核心逻辑自检
npm start         # 本地开发启动
npm run build:win # 打包绿色单文件 dist/ClipLine-1.0.0-win-x64.exe
```

> 注：未签名的 `.exe` 在 Windows 首次运行时可能触发 SmartScreen 提示，点击「更多信息 → 仍要运行」即可。

## 本地数据存储

所有数据均保存在本机，无任何云端上传：

- **macOS**：`~/Library/Application Support/ClipLine/`（`tasks.json` 与 `images/`）
- **Windows**：`%APPDATA%\ClipLine\`（`tasks.json`、`settings.json` 与 `images/`）

## 开源协议

基于 [MIT License](./LICENSE) 开源。
