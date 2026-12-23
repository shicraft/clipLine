// 本地无头浏览器前端渲染冒烟测试：校验 bar / detail / sticker / hint 四页零报错、关键 DOM 完整且底部工具栏不折行
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { promisify } = require('util');
const { execFile } = require('child_process');

const execFileAsync = promisify(execFile);

const RENDERER_DIR = path.resolve(__dirname, '../src/renderer');

// 按平台自动探测本机 Chrome / Edge 路径，无需额外安装 Playwright/Puppeteer 依赖
function findBrowserBinary() {
  const candidates =
    process.platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
          '/Applications/Chromium.app/Contents/MacOS/Chromium'
        ]
      : process.platform === 'win32'
      ? [
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
        ]
      : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

// 构造注入到页面 <head> 的模拟 window.clipline 与异常/布局采集脚本
function buildMockPrelude() {
  const mockSnapshot = {
    settings: {
      isPinned: false,
      isWrapMode: false,
      panelHeight: 204,
      dockEdge: 'top',
      hoverEdge: 'followDock',
      topHoverMode: 'safeCenter',
      showDesktopHint: true,
      themeMode: 'dark',
      hotKeyPreset: 'ctrl_alt_n',
      templates: [
        { id: 'tpl-req', name: '需求', steps: ['设计评审', '开发', '代码评审'] },
        { id: 'tpl-item', name: '事项', steps: [] }
      ]
    },
    items: [
      {
        id: 'smoke-1',
        title: '冒烟测试便签',
        body: '校验详情窗与贴纸渲染 https://example.com/demo',
        priority: 'medium',
        isCompleted: false,
        createdTimeText: '12-23 18:00:00',
        createdFullTimeText: '2026-12-23 18:00:00',
        completedFullTimeText: null,
        imagePath: null,
        reminderAt: null,
        reminderText: null,
        reminderExactTimeText: null,
        reminderRepeat: 'none',
        isReminderDue: false,
        checklist: [
          { id: 's1', text: '设计评审', isDone: true, progress: 100 },
          { id: 's2', text: '开发', isDone: false, progress: 50 },
          { id: 's3', text: '联调', isDone: false, progress: 0 },
          { id: 's4', text: '代码评审', isDone: false, progress: 0 }
        ],
        checklistProgressText: '1/4 · 38%',
        checklistProgressRatio: 0.375,
        checklistProgressPercent: 38
      }
    ],
    activeCount: 1,
    completedCount: 0
  };

  return `<script>
  (() => {
    const errors = [];
    window.addEventListener('error', (e) => errors.push(String(e.message || e.error || 'error')));
    window.addEventListener('unhandledrejection', (e) => errors.push(String(e.reason || 'rejection')));

    // 拦截 tauri-bridge.js，直接提供与后端结构一致的 mock window.clipline
    const snapshot = ${JSON.stringify(mockSnapshot)};
    const noop = () => {};
    const noopAsync = async () => true;
    const writeSummary = () => {
      const footerBtns = Array.from(document.querySelectorAll('.detail-footer button'));
      const maxFooterBtnH = footerBtns.reduce(
        (m, b) => Math.max(m, Math.round(b.getBoundingClientRect().height)),
        0
      );
      const summary = {
        errors,
        cards: document.querySelectorAll('.card-wrap').length,
        titleVal: document.getElementById('detailTitle')?.value || '',
        detailSteps: document.querySelectorAll('.checklist-step').length,
        linkPills: document.querySelectorAll('.link-pill').length,
        maxFooterBtnH,
        stickerTitle: (document.querySelector('.sticker-title')?.textContent || '').trim(),
        stickerSteps: document.querySelectorAll('.card-check-row').length,
        bodyText: (document.body?.innerText || '').trim().slice(0, 120)
      };
      document.documentElement.setAttribute('data-smoke-summary', JSON.stringify(summary));
    };
    window.clipline = new Proxy(
      {
        getState: async () => {
          // 紧随业务页面 getState().then(render) 微任务之后立即记录渲染摘要（不依赖 setTimeout，避免无头模式提前 dump）
          Promise.resolve().then(() => Promise.resolve().then(writeSummary));
          return { snapshot, displays: [], launchAtLogin: false };
        },
        onStateUpdate: () => noop,
        onBarCommand: () => noop,
        onDetailToast: () => noop,
        getFilePath: () => ''
      },
      {
        get(target, prop) {
          return prop in target ? target[prop] : noopAsync;
        }
      }
    );
    window.addEventListener('load', () => setTimeout(writeSummary, 100));
  })();
  </script>`;
}

// 启动本地临时静态服务（自动向 HTML 注入 mock 桥接脚本）
function startMockServer() {
  const prelude = buildMockPrelude();
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml'
  };

  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0].replace(/^\/+/, '');
      const fullPath = path.join(RENDERER_DIR, urlPath);
      if (!fullPath.startsWith(RENDERER_DIR) || !fs.existsSync(fullPath)) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      const ext = path.extname(fullPath);
      res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
      if (ext === '.html') {
        const html = fs.readFileSync(fullPath, 'utf8').replace('<head>', `<head>${prelude}`);
        res.end(html);
      } else {
        fs.createReadStream(fullPath).pipe(res);
      }
    });
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

// 从 --dump-dom 输出中提取 data-smoke-summary JSON
function extractSummary(dom) {
  const m = dom.match(/data-smoke-summary="([^"]+)"/);
  if (!m) return null;
  const decoded = m[1]
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
  return JSON.parse(decoded);
}

async function main() {
  const browser = findBrowserBinary();
  if (!browser) {
    console.log('==> [ui-smoke] 未检测到本机 Chrome/Edge，跳过本地无头页面渲染检查');
    return;
  }

  const { server, port } = await startMockServer();
  const cases = [
    {
      name: 'bar.html',
      url: `http://127.0.0.1:${port}/bar.html`,
      size: '1280,240',
      verify: (s) => {
        if (s.cards < 1 || !s.bodyText.includes('冒烟测试便签')) {
          throw new Error(`卡片未渲染: ${JSON.stringify(s)}`);
        }
      }
    },
    {
      name: 'detail.html',
      url: `http://127.0.0.1:${port}/detail.html?taskID=smoke-1`,
      size: '490,480',
      verify: (s) => {
        if (s.titleVal !== '冒烟测试便签' || s.detailSteps !== 4 || s.linkPills < 1) {
          throw new Error(`详情窗内容缺失: ${JSON.stringify(s)}`);
        }
        if (s.maxFooterBtnH <= 0 || s.maxFooterBtnH > 38) {
          throw new Error(`详情窗底部按钮发生异常折行 (maxH=${s.maxFooterBtnH}): ${JSON.stringify(s)}`);
        }
      }
    },
    {
      name: 'sticker.html',
      url: `http://127.0.0.1:${port}/sticker.html?taskID=smoke-1`,
      size: '300,320',
      verify: (s) => {
        if (!s.stickerTitle.includes('冒烟测试便签') || s.stickerSteps !== 4) {
          throw new Error(`贴纸窗渲染不完整: ${JSON.stringify(s)}`);
        }
      }
    },
    {
      name: 'hint.html',
      url: `http://127.0.0.1:${port}/hint.html`,
      size: '68,70',
      verify: (s) => {
        if (!s.bodyText.includes('1')) {
          throw new Error(`桌面小挂件未显示待办角标: ${JSON.stringify(s)}`);
        }
      }
    }
  ];

  let failed = 0;
  // 为无头浏览器分配独立临时 profile 目录，避免与本机已打开的 Chrome/Edge 进程锁冲突
  const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'clipline-ui-smoke-'));
  try {
    for (const c of cases) {
      // 必须异步调用 execFile，避免阻塞同进程内的本地 mock HTTP 服务事件循环
      const { stdout: dom } = await execFileAsync(
        browser,
        [
          '--headless=new',
          '--disable-gpu',
          '--no-sandbox',
          '--disable-extensions',
          '--disable-background-networking',
          `--user-data-dir=${tmpProfile}`,
          `--window-size=${c.size}`,
          '--virtual-time-budget=600',
          '--dump-dom',
          c.url
        ],
        { encoding: 'utf8', timeout: 20000, maxBuffer: 4 * 1024 * 1024 }
      );
      const summary = extractSummary(dom);
      if (!summary) {
        throw new Error(`${c.name} 未输出冒烟摘要，可能发生致命脚本阻塞`);
      }
      if (summary.errors.length > 0) {
        throw new Error(`${c.name} 存在未捕获前端异常: ${summary.errors.join(' | ')}`);
      }
      c.verify(summary);
      console.log(`  [PASS] ${c.name} (errors=0)`);
    }
  } catch (err) {
    failed += 1;
    console.error(`  [FAIL] ${err.message}`);
  } finally {
    server.close();
    fs.rmSync(tmpProfile, { recursive: true, force: true });
  }

  if (failed > 0) process.exit(1);
  console.log('==> [ui-smoke] 4 个 Windows 前端页面渲染与布局校验全部通过！');
}

main();
