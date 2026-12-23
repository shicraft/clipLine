# ClipLine

极简 Tendedero 风格的桌面边缘悬浮临时任务便签栏，主打 **「1 秒记录 · 一眼看进度 · 顺手划掉」**，双端极致轻量化：

- **macOS 原生版（Swift / SwiftUI）**：仅 **~0.77 MB**
- **Windows 轻量版（Tauri 2 + 系统 WebView2）**：仅 **~4.5 MB**（免安装绿色单文件 `.exe`，双击秒开，较原 Electron 版体积缩减 **93%**）

<p align="center">
  <img src="./docs/demo-bar-theme.gif" alt="ClipLine 双主题与四边停靠演示" width="840" />
</p>

<p align="center">
  <img src="./docs/demo-checklist-workflow.gif" alt="ClipLine 子步骤进度与 Markdown 周报演示" width="840" />
</p>

## 核心特性

- **四边自由停靠与触发**：便签栏可停靠屏幕 **顶部 / 底部 / 左侧 / 右侧** 任意一边，悬停触发边缘与热区范围均可独立配置（Windows 顶边默认避开浏览器右上角关闭按钮）。
- **深色毛玻璃 / 浅色便利贴双主题**：支持深色毛玻璃、暖色浅色便利贴与跟随系统外观实时切换，连同独立详情窗与桌面小挂件同步换肤。
- **隐藏态可爱桌面小挂件**：便签栏隐藏时可在桌面常驻可拖动的「小木夹团子」挂件（带待办计数 / 到期红点与自然眨眼动效，点击展开、右键快捷切换位置）。
- **自定义新建模板**：内置「需求」（默认带 `设计评审` / `开发` / `代码评审`）与「事项」，并支持在新建浮层里随时修改默认子步骤或新增/删除自定义模板（如 `Bug修复`、`发版检查`）。
- **子步骤精细追踪与高效交互**：
  - 支持单个子步骤 0%–100% 精细进度与总进度汇总
  - **多行粘贴回车批量新增**、**双击原地改字**、**上下拖拽实时排序**
  - **单行横向滚动 / 超出屏幕自动换行** 一键切换
- **自动保存 + 5 秒误删可撤销**：详情窗标题/正文实时自动保存且关窗自动刷盘未提交草稿；误删便签后底部轻提示提供 5 秒「撤销」按钮一键找回。
- **一键复制进度 / 本周周报（Markdown）**：单张卡片与详情窗支持一键复制进度，历史页与状态栏/托盘菜单支持一键生成本周已完成 + 进行中 Markdown 周报，粘贴到日报/飞书即可发送。
- **周期提醒、自然语言识别与快捷推迟（Snooze）**：新建便签输入「`明天下午3点 评审`」「`30分钟后 提测`」自动识别时间；支持倒计时 / 指定时间、**每天 / 工作日（跳过周末）** 周期提醒，到期一键 **+10 分 / +1 小时** 推迟。
- **「撕下贴桌面」贴纸模式 + 截图红框/马赛克标注**：单张卡片或详情窗可一键“撕下”作为极简透明贴纸钉在桌面任意位置（支持调节透明度与双击编辑）；贴入截图支持内置 **红框 / 箭头 / 马赛克** 标注并保存。
- **外链直达、木夹子分享图与本地备份**：正文/子步骤中的链接自动识别为可点击胶囊一键打开浏览器；一键生成高颜值 **木夹子便签分享图** 复制到剪贴板发群；支持跨 macOS / Windows 互通的单文件 `.clipline.json` 备份导出与导入恢复。
- **自定义全局快捷键、多显示器与一键热更新**：支持在菜单自由切换或关闭全局呼出快捷键、指定外接显示器、开机自启，以及基于 GitHub Releases 的应用内自动更新（弹窗清晰展示本次更新内容）。

## 默认快捷键

| 功能 | macOS | Windows |
| :--- | :--- | :--- |
| 显示 / 隐藏并新建（菜单可自定义） | `⌃⌥N`（可选 `⌃⌥C` / `⌥Space` / `⌘⇧N`） | `Ctrl + Alt + N`（可选 `Ctrl+Alt+C` / `Alt+Space` / `Ctrl+Shift+Y`） |
| 搜索便签 | `⌘F` | `Ctrl + F` |
| 新建浮层快速挂上 | `⌘Enter` | `Ctrl + Enter` |
| 详情窗保存并关闭 | `⌘S` | `Ctrl + S` |

## 项目结构

```text
ClipLine/
├── macos/          # macOS 原生版本（Swift + SwiftUI + AppKit，零第三方依赖，~0.77 MB）
├── windows/        # Windows 轻量版本（Tauri 2 + Rust + 系统 WebView2，单文件 ~4.5 MB）
├── scripts/        # 本地双端一键编译与 GitHub Release 发布脚本
├── docs/           # 演示动图资源
└── CHANGELOG.md    # 版本更新日志（发版自动同步至 Release 与应用内更新弹窗）
```

## 构建与运行

### macOS（要求 macOS 14.0+ 及 Xcode Command Line Tools）

```bash
cd macos
./build.sh
cp -R build/ClipLine.app /Applications/
open -a /Applications/ClipLine.app
```

### Windows（Tauri 2 + 系统 WebView2，支持 macOS 本地交叉编译）

```bash
cd windows
./build-win.sh
# 产物位于 windows/dist/ClipLine-<version>-win-x64.exe（约 4.5 MB 单文件绿色版）
```

> 注：Windows 11 及主流 Windows 10 已内置 Microsoft Edge WebView2 运行时；未签名的 `.exe` 首次运行可能触发 SmartScreen 提示，点击「更多信息 → 仍要运行」即可。

## 本地数据存储

所有数据均保存在本机，无任何云端上传：

- **macOS**：`~/Library/Application Support/ClipLine/`（`tasks.json` 与 `images/`）
- **Windows**：`%APPDATA%\ClipLine\`（`tasks.json`、`settings.json` 与 `images/`，从旧 Electron 版升级 100% 自动兼容）

## 开源协议

基于 [MIT License](./LICENSE) 开源。
