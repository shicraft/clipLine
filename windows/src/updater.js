// 基于 GitHub Releases 的 Windows 便携版一键更新器（支持静默检查、弹窗确认、PE 校验、原地替换并自动重启）
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

// GitHub Releases 最新版本接口与手动下载兜底页（已同步更新为 shicraft 仓库地址）
const LATEST_RELEASE_API = 'https://api.github.com/repos/shicraft/clipLine/releases/latest';
const RELEASES_PAGE_URL = 'https://github.com/shicraft/clipLine/releases';

/**
 * 解析语义化版本元组（忽略前缀 v/V 与预发布标签）
 */
function parseVersion(raw) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^[vV]/, '')
    .split('-')[0];
  const parts = cleaned
    .split('.')
    .filter((s) => s.length > 0)
    .map((n) => parseInt(n, 10) || 0);
  return parts.length > 0 ? parts : [0];
}

/**
 * 判断 latest 是否严格高于 current
 */
function isVersionNewer(latest, current) {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const av = i < a.length ? a[i] : 0;
    const bv = i < b.length ? b[i] : 0;
    if (av !== bv) return av > bv;
  }
  return false;
}

/**
 * 从 GitHub Release 附件列表中挑选 Windows 便携单文件包（.exe 且包含 win）
 */
function pickWindowsAsset(assets) {
  if (!Array.isArray(assets)) return null;
  return (
    assets.find((asset) => {
      const name = String(asset?.name || '').toLowerCase();
      return name.endsWith('.exe') && name.includes('win');
    }) || null
  );
}

/**
 * 校验下载文件头部是否为有效 Windows PE 可执行文件（MZ 魔数），防止错误 HTML 页覆盖程序
 */
function isValidPeExecutable(filePath) {
  let fd = null;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < 2) return false;
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(2);
    const bytesRead = fs.readSync(fd, buf, 0, 2, 0);
    return bytesRead === 2 && buf[0] === 0x4d && buf[1] === 0x5a;
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // 忽略关闭句柄异常
      }
    }
  }
}

/**
 * 提取并清洗 GitHub Release 更新说明（优先仅截取「更新内容」小节，过滤下载说明与 Markdown 符号）
 */
function formatReleaseNotes(rawBody, maxLength = 800) {
  const normalized = String(rawBody || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (!normalized) return '';

  const allLines = normalized.split('\n');
  const sectionLines = [];
  let capturing = false;
  for (const line of allLines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('#')) {
      const heading = trimmed.replace(/^#+\s*/, '').toLowerCase();
      if (capturing) break;
      if (
        heading.includes('更新内容') ||
        heading.includes('更新日志') ||
        heading.includes("what's new") ||
        heading.includes('changelog')
      ) {
        capturing = true;
        continue;
      }
    } else if (capturing) {
      sectionLines.push(line);
    }
  }

  const targetLines = capturing ? sectionLines : allLines;
  const cleaned = [];
  for (const rawLine of targetLines) {
    let line = rawLine.trim();
    if (!line) {
      if (cleaned.length > 0 && cleaned[cleaned.length - 1] !== '') cleaned.push('');
      continue;
    }
    if (line.startsWith('#')) {
      line = line.replace(/^#+\s*/, '');
    } else if (/^[-*]\s+/.test(line)) {
      line = `• ${line.replace(/^[-*]\s+/, '')}`;
    } else if (line.startsWith('> ')) {
      line = line.slice(2).trim();
    }
    line = line.replace(/\*\*/g, '').replace(/`/g, '');
    if (line) cleaned.push(line);
  }
  while (cleaned.length > 0 && cleaned[cleaned.length - 1] === '') cleaned.pop();

  const joined = cleaned.join('\n');
  return joined.length > maxLength ? `${joined.slice(0, maxLength)}...` : joined;
}

/**
 * 转义 cmd 批处理中双引号路径里的 % 字符，避免含环境变量符号的路径被误展开
 */
function escapeBatchPath(filePath) {
  return String(filePath || '').replace(/%/g, '%%');
}

/**
 * 创建 Windows 端自动更新管理器实例（由主进程调用）
 */
function createUpdater({ app, net, dialog, shell, getTargetExecutable, onToast, onStatusChange }) {
  // 防止重复点击导致并发检查或并发下载
  let isChecking = false;
  let isUpdating = false;
  let statusText = null;

  const setStatus = (nextText) => {
    statusText = nextText || null;
    if (typeof onStatusChange === 'function') {
      onStatusChange(statusText);
    }
  };

  /**
   * 弹出更新失败提示并提供「打开下载页」兜底入口
   */
  async function showFailureDialog(title, detail, fallbackUrl = RELEASES_PAGE_URL) {
    const { response } = await dialog.showMessageBox({
      type: 'warning',
      title,
      message: title,
      detail,
      buttons: ['打开下载页', '关闭'],
      defaultId: 0,
      cancelId: 1
    });
    if (response === 0) {
      shell.openExternal(fallbackUrl || RELEASES_PAGE_URL);
    }
  }

  /**
   * 生成独立批处理脚本：等待当前便携进程释放文件锁 → 原地覆盖 .exe → 自动重启新版并自删除脚本
   */
  function spawnReplaceAndRelaunch(stagedExe, targetExe) {
    const scriptPath = path.join(os.tmpdir(), `clipline-update-${Date.now()}.cmd`);
    const safeStaged = escapeBatchPath(stagedExe);
    const safeTarget = escapeBatchPath(targetExe);
    const scriptLines = [
      '@echo off',
      'chcp 65001 >nul',
      'setlocal',
      `set "STAGED=${safeStaged}"`,
      `set "TARGET=${safeTarget}"`,
      'set /a RETRY=0',
      ':waitloop',
      'timeout /t 1 /nobreak >nul',
      'move /Y "%STAGED%" "%TARGET%" >nul 2>&1',
      'if not errorlevel 1 goto launch',
      'set /a RETRY+=1',
      'if %RETRY% LSS 30 goto waitloop',
      'exit /b 1',
      ':launch',
      'start "" "%TARGET%"',
      'del "%~f0" >nul 2>&1'
    ];
    fs.writeFileSync(scriptPath, `${scriptLines.join('\r\n')}\r\n`, 'utf8');

    const child = spawn('cmd.exe', ['/c', scriptPath], {
      detached: true,
      windowsHide: true,
      stdio: 'ignore'
    });
    child.unref();
  }

  /**
   * 下载新版便携单文件 .exe、校验文件头后执行原地替换并重启
   */
  async function downloadAndInstall(asset, release) {
    const downloadUrl = String(asset?.browser_download_url || '');
    if (!downloadUrl.toLowerCase().startsWith('https://')) {
      await showFailureDialog('更新地址无效', '未获取到有效的 HTTPS 安装包地址。', release.html_url);
      return;
    }

    const targetExe = typeof getTargetExecutable === 'function' ? getTargetExecutable() : null;
    if (!targetExe || !app.isPackaged || process.platform !== 'win32') {
      // 非 Windows 打包运行态（如开发模式）不覆盖二进制，直接引导至下载页
      shell.openExternal(release.html_url || RELEASES_PAGE_URL);
      return;
    }

    // 校验当前 .exe 所在目录是否可写，避免无权限目录下载完后替换失败
    const targetDir = path.dirname(targetExe);
    try {
      fs.accessSync(targetDir, fs.constants.W_OK);
    } catch {
      await showFailureDialog(
        '当前目录无写入权限',
        `无法直接覆盖 ${targetExe}，请点击「打开下载页」手动下载替换。`,
        release.html_url
      );
      return;
    }

    const stagedExe = path.join(targetDir, `ClipLine-update-${Date.now()}.tmp.exe`);
    isUpdating = true;
    setStatus(`正在下载更新 ${release.tag_name}...`);
    if (typeof onToast === 'function') {
      onToast(`正在下载 ${release.tag_name}...`);
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 180 * 1000);

    try {
      // 使用 Electron net.fetch 自动复用 Windows 系统代理配置
      const resp = await net.fetch(downloadUrl, {
        headers: { 'User-Agent': `ClipLine/${app.getVersion()}` },
        redirect: 'follow',
        signal: controller.signal
      });
      if (!resp.ok) {
        throw new Error(`下载失败（HTTP ${resp.status}）`);
      }

      const arrayBuf = await resp.arrayBuffer();
      const fileBuf = Buffer.from(arrayBuf);
      // 便携版单文件通常 > 1MB，校验体积与 MZ 文件头防止误写错误页面
      if (fileBuf.length < 1024 * 1024) {
        throw new Error('下载文件体积异常，已取消替换');
      }
      fs.writeFileSync(stagedExe, fileBuf);
      if (!isValidPeExecutable(stagedExe)) {
        throw new Error('安装包校验失败（非有效 Windows 可执行文件）');
      }

      spawnReplaceAndRelaunch(stagedExe, targetExe);
      if (typeof onToast === 'function') {
        onToast('更新已就绪，正在重启...');
      }
      app.quit();
    } catch (err) {
      try {
        if (fs.existsSync(stagedExe)) fs.unlinkSync(stagedExe);
      } catch {
        // 忽略临时文件清理失败
      }
      isUpdating = false;
      setStatus(null);
      await showFailureDialog(
        '自动更新失败',
        `${err?.message || '网络异常或下载超时'}\n可点击「打开下载页」手动下载最新便携版。`,
        release.html_url
      );
    } finally {
      clearTimeout(timeoutId);
    }
  }

  /**
   * 检查 GitHub Releases 最新版本（silent=true 时无更新或断网不打扰用户）
   */
  async function checkForUpdates({ silent = false } = {}) {
    if (isChecking || isUpdating) {
      if (!silent && typeof onToast === 'function') {
        onToast('正在检查或下载更新，请稍候...');
      }
      return;
    }

    isChecking = true;
    if (!silent) {
      // 手动点击检查更新时立即反馈状态与轻提示，避免请求期间无响应感
      setStatus('正在检查更新...');
      if (typeof onToast === 'function') {
        onToast('正在检查更新...');
      }
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15 * 1000);

    try {
      const currentVersion = app.getVersion();
      // 禁用缓存并在休眠唤醒/代理切换引起的瞬时 TLS 或网络抖动时自动重试一次
      let resp = null;
      let lastFetchErr = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          resp = await net.fetch(LATEST_RELEASE_API, {
            cache: 'no-store',
            headers: {
              Accept: 'application/vnd.github+json',
              'User-Agent': `ClipLine/${currentVersion}`
            },
            signal: controller.signal
          });
          lastFetchErr = null;
          break;
        } catch (fetchErr) {
          lastFetchErr = fetchErr;
          if (attempt === 0 && !controller.signal.aborted) {
            await new Promise((resolve) => setTimeout(resolve, 600));
            continue;
          }
          throw fetchErr;
        }
      }
      if (lastFetchErr) throw lastFetchErr;
      if (!resp.ok) {
        throw new Error(`GitHub 接口返回异常状态码（${resp.status}）`);
      }
      const release = await resp.json();
      const latestTag = String(release?.tag_name || '');

      if (!isVersionNewer(latestTag, currentVersion)) {
        if (!silent) {
          // 手动检查已是最新版时弹出明确对话框，即使悬浮栏已隐藏也能立即看到结果
          await dialog.showMessageBox({
            type: 'info',
            title: '当前已是最新版本',
            message: '当前已是最新版本',
            detail: `ClipLine v${currentVersion} 已是最新版本，无需更新。`,
            buttons: ['好'],
            defaultId: 0
          });
        }
        return;
      }

      const asset = pickWindowsAsset(release.assets);
      const canAutoInstall = Boolean(asset && app.isPackaged && process.platform === 'win32');
      const notes = formatReleaseNotes(release.body);
      const notesBlock = notes || '本次更新包含体验优化与问题修复。';
      const detail = `当前版本：v${currentVersion} → 最新版本：${latestTag}\n\n本次更新内容：\n${notesBlock}`;

      const buttons = canAutoInstall ? ['立即更新并重启', '打开下载页', '稍后'] : ['打开下载页', '稍后'];
      const { response } = await dialog.showMessageBox({
        type: 'info',
        title: `发现新版本 ${latestTag}`,
        message: `发现新版本 ${latestTag}`,
        detail,
        buttons,
        defaultId: 0,
        cancelId: buttons.length - 1
      });

      if (canAutoInstall) {
        if (response === 0) {
          await downloadAndInstall(asset, release);
        } else if (response === 1) {
          shell.openExternal(release.html_url || RELEASES_PAGE_URL);
        }
      } else if (response === 0) {
        shell.openExternal(release.html_url || RELEASES_PAGE_URL);
      }
    } catch (err) {
      if (!silent) {
        await showFailureDialog(
          '检查更新失败',
          `无法连接 GitHub 获取最新版本：${err?.message || '网络异常'}\n你也可以直接打开浏览器手动查看。`
        );
      }
    } finally {
      clearTimeout(timeoutId);
      isChecking = false;
      if (!isUpdating) {
        setStatus(null);
      }
    }
  }

  return {
    checkForUpdates,
    getStatusText: () => statusText
  };
}

module.exports = {
  LATEST_RELEASE_API,
  RELEASES_PAGE_URL,
  parseVersion,
  isVersionNewer,
  pickWindowsAsset,
  isValidPeExecutable,
  formatReleaseNotes,
  createUpdater
};
