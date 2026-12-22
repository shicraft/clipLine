// electron-builder afterPack 钩子：使用纯 JS 的 resedit 在 macOS 零 Wine 环境下为 Windows .exe 写入自定义图标与版本信息
const fs = require('fs');
const path = require('path');

/**
 * 在打包生成 unpacked 目录后、封入 portable 单文件前，修补 ClipLine.exe 的图标与 PE 版本元数据
 */
exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;

  // 裁剪未使用的 Chromium 多语言包（仅保留简体中文与英文，减少约 40MB 解压体积）
  const localesDir = path.join(context.appOutDir, 'locales');
  if (fs.existsSync(localesDir)) {
    const keepLocales = new Set(['zh-CN.pak', 'en-US.pak']);
    for (const file of fs.readdirSync(localesDir)) {
      if (!keepLocales.has(file)) {
        fs.rmSync(path.join(localesDir, file), { force: true });
      }
    }
  }

  const exePath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`);
  const icoPath = path.resolve(__dirname, '..', 'assets', 'icon.ico');
  if (!fs.existsSync(exePath) || !fs.existsSync(icoPath)) {
    console.warn('[afterPack] 跳过图标注入：未找到 exe 或 icon.ico');
    return;
  }

  const ResEdit = await import('resedit');
  const data = fs.readFileSync(exePath);
  const exe = ResEdit.NtExecutable.from(data, { ignoreCert: true });
  const res = ResEdit.NtExecutableResource.from(exe);

  // 1. 注入多分辨率 ClipLine 木夹子图标
  const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(icoPath));
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    1,
    1033,
    iconFile.icons.map((icon) => icon.data)
  );

  // 2. 更新 Windows 文件属性中的名称、版本与描述信息
  const versionList = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
  if (versionList.length > 0) {
    const vi = versionList[0];
    const pkg = require('../package.json');
    const [major = 1, minor = 0, patch = 0] = (pkg.version || '1.0.0').split('.').map((n) => Number(n) || 0);
    vi.setFileVersion(major, minor, patch, 0, 1033);
    vi.setProductVersion(major, minor, patch, 0, 1033);
    vi.setStringValues(
      { lang: 1033, codepage: 1200 },
      {
        FileDescription: 'ClipLine 顶部木夹子临时任务悬浮便签栏',
        ProductName: 'ClipLine',
        OriginalFilename: 'ClipLine.exe',
        InternalName: 'ClipLine',
        CompanyName: 'ClipLine'
      }
    );
    vi.outputToResourceEntries(res.entries);
  }

  res.outputResource(exe);
  const outBuf = Buffer.from(exe.generate());
  fs.writeFileSync(exePath, outBuf);
  console.log(`[afterPack] 已成功注入 Windows 图标与版本信息: ${exePath}`);
};
