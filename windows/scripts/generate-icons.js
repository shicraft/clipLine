// 图标生成脚本：1:1 复刻 macOS 版木夹子便签图标，输出 PNG、系统托盘图与多分辨率 Windows ICO
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const ASSETS_DIR = path.join(ROOT_DIR, 'assets');
const ICON_PNG = path.join(ASSETS_DIR, 'icon.png');
const TRAY_PNG = path.join(ASSETS_DIR, 'tray-icon.png');
const ICON_ICO = path.join(ASSETS_DIR, 'icon.ico');

// 使用 macOS 原生 AppKit 精确绘制与原版 build.sh 完全一致的 1024x1024 矢量图标
const SWIFT_RENDER_SCRIPT = `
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
`;

/**
 * 将多个 PNG Buffer 按 Windows ICO 规范打包为单个 .ico 文件（支持 16/32/48/64/128/256 分辨率）
 */
function buildIcoFromPngEntries(entries) {
  const headerSize = 6;
  const dirEntrySize = 16;
  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0); // Reserved
  header.writeUInt16LE(1, 2); // Type: ICO
  header.writeUInt16LE(entries.length, 4);

  const dirs = [];
  let offset = headerSize + dirEntrySize * entries.length;

  for (const entry of entries) {
    const dir = Buffer.alloc(dirEntrySize);
    dir.writeUInt8(entry.size >= 256 ? 0 : entry.size, 0); // Width (0 表示 256)
    dir.writeUInt8(entry.size >= 256 ? 0 : entry.size, 1); // Height
    dir.writeUInt8(0, 2); // Color count
    dir.writeUInt8(0, 3); // Reserved
    dir.writeUInt16LE(1, 4); // Color planes
    dir.writeUInt16LE(32, 6); // Bits per pixel
    dir.writeUInt32LE(entry.data.length, 8); // Image size
    dir.writeUInt32LE(offset, 12); // Image offset
    dirs.push(dir);
    offset += entry.data.length;
  }

  return Buffer.concat([header, ...dirs, ...entries.map((e) => e.data)]);
}

function main() {
  fs.mkdirSync(ASSETS_DIR, { recursive: true });

  // 1. 绘制 1024x1024 源 PNG
  execFileSync('swift', ['-', ICON_PNG], { input: SWIFT_RENDER_SCRIPT, stdio: ['pipe', 'inherit', 'inherit'] });

  // 2. 生成 32x32 托盘图标 PNG（适配 Windows 高 DPI 系统托盘）
  execFileSync('sips', ['-z', '32', '32', ICON_PNG, '--out', TRAY_PNG], { stdio: 'ignore' });

  // 3. 生成多分辨率 PNG 并封装为标准 Windows .ico
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const entries = [];
  for (const size of sizes) {
    const tmpPng = path.join(ASSETS_DIR, `.tmp-icon-${size}.png`);
    execFileSync('sips', ['-z', String(size), String(size), ICON_PNG, '--out', tmpPng], { stdio: 'ignore' });
    entries.push({ size, data: fs.readFileSync(tmpPng) });
    fs.unlinkSync(tmpPng);
  }

  fs.writeFileSync(ICON_ICO, buildIcoFromPngEntries(entries));
  console.log(`Generated icons: ${ICON_ICO}, ${TRAY_PNG}`);
}

main();
