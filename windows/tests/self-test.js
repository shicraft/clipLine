// 轻量自检脚本：完整对齐 macOS 版 runSelfTests()，验证增删改查、排序、子清单进度、搜索、提醒、图片与持久化
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  TaskStore,
  formatShortTime,
  formatFullTime,
  getChecklistProgress,
  getReminderText
} = require('../src/taskStore');
const { isVersionNewer, pickWindowsAsset, isValidPeExecutable, formatReleaseNotes } = require('../src/updater');

function runSelfTests() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ClipLineWinSelfTest-'));

  try {
    const triggered = [];
    const store = new TaskStore({
      storageDirectory: tempDir,
      enableTimer: false,
      onReminderTriggered: (item, summary) => triggered.push({ id: item.id, summary })
    });

    // 1. 新建便签与默认顺序（新建排在最右侧）
    const t1 = store.addTask({
      title: '  登录需求  ',
      body: '修复首页弹窗',
      priority: 'normal',
      reminderMinutes: 15
    });
    const t2 = store.addTask({
      title: '支付联调',
      body: '确认回调签名'
    });
    assert.ok(t1 && t2, 'addTask 应返回新建任务');
    assert.strictEqual(t1.title, '登录需求');
    assert.deepStrictEqual(
      store.getActiveItems().map((it) => it.id),
      [t1.id, t2.id]
    );

    // 验证需求模板默认子步骤（设计评审/开发/代码评审）与事项模板空子步骤
    const reqTask = store.addTask({
      title: '登录改版需求',
      checklist: ['设计评审', '开发', '代码评审'].map((text) => ({ text }))
    });
    const matterTask = store.addTask({
      title: '临时事项',
      checklist: []
    });
    assert.deepStrictEqual(
      reqTask.checklist.map((step) => step.text),
      ['设计评审', '开发', '代码评审']
    );
    assert.strictEqual(matterTask.checklist.length, 0);
    // 清理模板测试数据，保持后续排序与数量断言不变
    store.deleteTask(reqTask.id);
    store.deleteTask(matterTask.id);

    // 2. 卡片拖拽排序：将 t2 移到 t1 前面
    store.moveActiveTask(t2.id, t1.id);
    assert.deepStrictEqual(
      store.getActiveItems().map((it) => it.id),
      [t2.id, t1.id]
    );

    // 3. 子清单增删改与单步/总体进度百分比计算
    const step1 = store.addChecklistItem(t1.id, '改接口');
    const step2 = store.addChecklistItem(t1.id, '提测');
    assert.strictEqual(getChecklistProgress(store.getItem(t1.id)).percent, 0);

    store.toggleChecklistItem(t1.id, step1.id);
    assert.strictEqual(getChecklistProgress(store.getItem(t1.id)).percent, 50);
    assert.strictEqual(getChecklistProgress(store.getItem(t1.id)).text, '1/2 · 50%');

    // 单步设置 40% 后，总进度应为 (100 + 40) / 200 = 70%
    store.setChecklistItemProgress(t1.id, step2.id, 40);
    assert.strictEqual(store.getItem(t1.id).checklist[1].progress, 40);
    assert.strictEqual(store.getItem(t1.id).checklist[1].isDone, false);
    assert.strictEqual(getChecklistProgress(store.getItem(t1.id)).percent, 70);
    assert.strictEqual(getChecklistProgress(store.getItem(t1.id)).text, '1/2 · 70%');

    // 验证子步骤拖拽排序：将 step2 移到 step1 前面
    assert.strictEqual(store.moveChecklistItem(t1.id, step2.id, step1.id), true);
    assert.deepStrictEqual(
      store.getItem(t1.id).checklist.map((s) => s.id),
      [step2.id, step1.id]
    );

    // 验证多行换行文本批量新增子步骤（自动忽略空行与首尾空格）
    const batchSteps = store.addChecklistItems(t2.id, '  步骤A \n\n步骤B\r\n  步骤C  \n');
    assert.deepStrictEqual(
      batchSteps.map((s) => s.text),
      ['步骤A', '步骤B', '步骤C']
    );
    assert.deepStrictEqual(
      store.getItem(t2.id).checklist.map((s) => s.text),
      ['步骤A', '步骤B', '步骤C']
    );
    assert.deepStrictEqual(store.addChecklistItems(t2.id, ' \n \r\n '), []);

    // 4. 搜索过滤（支持标题、正文与子步骤）
    assert.deepStrictEqual(
      store.getActiveItems('提测').map((it) => it.id),
      [t1.id]
    );
    assert.deepStrictEqual(
      store.getActiveItems('回调').map((it) => it.id),
      [t2.id]
    );

    // 5. 指定具体时间点提醒与到期触发
    const now = new Date();
    const exact = new Date(now.getTime() + 2 * 86400 * 1000);
    store.setReminderDate(t1.id, exact);
    assert.strictEqual(getReminderText(store.getItem(t1.id), now), '剩 2天');

    const past = new Date(now.getTime() - 1000);
    store.setReminderDate(t2.id, past);
    store.checkReminders(now);
    assert.strictEqual(triggered.length, 1);
    assert.strictEqual(triggered[0].id, t2.id);
    assert.strictEqual(store.getItem(t2.id).reminderFired, true);

    // 6. 精确到秒的创建/完成时间、完成归档与恢复
    assert.strictEqual(formatShortTime(t1.createdAt).length, 14);
    assert.strictEqual(formatFullTime(t1.createdAt).length, 19);
    store.completeTask(t1.id);
    assert.strictEqual(formatShortTime(store.getCompletedItems()[0].completedAt).length, 14);
    store.restoreTask(t1.id);
    assert.strictEqual(store.getAllCompletedCount(), 0);

    // 7. 附加与移除图片（检查落盘与清理）
    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert.strictEqual(store.attachImageBuffer(t1.id, fakePng), true);
    const imgPath = store.getImagePath(store.getItem(t1.id));
    assert.ok(imgPath && fs.existsSync(imgPath), '图片应落盘到 images 目录');
    store.removeImage(t1.id);
    assert.strictEqual(fs.existsSync(imgPath), false, '移除图片时应同步删除本地文件');

    // 8. 持久化重载与设置恢复验证（含单行/换行、四边停靠、触发边缘与桌面小挂件偏好）
    store.setPinned(true);
    store.setWrapMode(true);
    store.setDockEdge('right');
    store.setHoverEdge('bottom');
    store.setShowDesktopHint(false);
    store.setTopHoverMode('rightHalf');
    store.setPanelHeight(320);
    const reloaded = new TaskStore({ storageDirectory: tempDir, enableTimer: false });
    assert.strictEqual(reloaded.getActiveItems().length, 2);
    assert.deepStrictEqual(
      reloaded.getItem(t1.id).checklist.map((s) => s.id),
      [step2.id, step1.id]
    );
    assert.strictEqual(reloaded.settings.isPinned, true);
    assert.strictEqual(reloaded.settings.isWrapMode, true);
    assert.strictEqual(reloaded.settings.dockEdge, 'right');
    assert.strictEqual(reloaded.settings.hoverEdge, 'bottom');
    assert.strictEqual(reloaded.settings.showDesktopHint, false);
    assert.strictEqual(reloaded.settings.topHoverMode, 'rightHalf');
    assert.strictEqual(reloaded.settings.panelHeight, 320);

    // 验证四边悬停触发热区与 Windows 顶边右上角关闭按钮保护
    const mockBounds = { x: 0, y: 0, width: 1920, height: 1080 };
    assert.strictEqual(
      TaskStore.matchesHoverZone({ x: 960, y: 2 }, mockBounds, { dockEdge: 'top', hoverEdge: 'followDock', mode: 'safeCenter', isWindows: true }),
      true
    );
    assert.strictEqual(
      TaskStore.matchesHoverZone({ x: 1890, y: 2 }, mockBounds, { dockEdge: 'top', hoverEdge: 'followDock', mode: 'full', isWindows: true }),
      false
    );
    assert.strictEqual(
      TaskStore.matchesHoverZone({ x: 960, y: 1078 }, mockBounds, { dockEdge: 'top', hoverEdge: 'bottom', mode: 'full', isWindows: true }),
      true
    );
    assert.strictEqual(
      TaskStore.matchesHoverZone({ x: 2, y: 540 }, mockBounds, { dockEdge: 'left', hoverEdge: 'followDock', mode: 'safeCenter', isWindows: true }),
      true
    );
    assert.strictEqual(
      TaskStore.matchesHoverZone({ x: 1918, y: 540 }, mockBounds, { dockEdge: 'right', hoverEdge: 'followDock', mode: 'safeCenter', isWindows: true }),
      true
    );

    // 验证侧边停靠尺寸与单行/换行高度计算
    const rightSize = reloaded.effectivePanelSize(1920, 1040);
    assert.strictEqual(rightSize.height, 1040);
    assert.ok(rightSize.width >= 230, '侧边停靠宽度应至少容纳一列卡片');
    reloaded.setDockEdge('top');
    reloaded.setWrapMode(false);
    assert.strictEqual(reloaded.effectivePanelHeight(500, 900), reloaded.settings.panelHeight);
    reloaded.setWrapMode(true);
    const wrappedH = reloaded.effectivePanelHeight(400, 900);
    assert.ok(wrappedH > reloaded.settings.panelHeight, '换行模式多行时面板高度应大于单行高度');
    assert.ok(wrappedH <= Math.floor(900 * 0.78), '换行模式面板高度不应超过屏幕可见高度 78%');

    // 9. 指定显示器匹配逻辑验证（精确 ID、同名兜底、断开降级、跟随鼠标）
    const mockDisplays = [
      { id: '101', name: 'Built-in Retina Display', isPrimary: true, width: 1512, height: 982 },
      { id: '202', name: 'DELL U2720Q', isPrimary: false, width: 2560, height: 1440 }
    ];
    assert.strictEqual(TaskStore.resolvePreferredDisplayIndex(null, null, mockDisplays), null);
    assert.strictEqual(TaskStore.resolvePreferredDisplayIndex('202', 'DELL U2720Q', mockDisplays), 1);
    assert.strictEqual(TaskStore.resolvePreferredDisplayIndex('999', 'DELL U2720Q', mockDisplays), 1);
    assert.strictEqual(TaskStore.resolvePreferredDisplayIndex('999', 'Disconnected', mockDisplays), null);

    // 10. 自动更新版本号比较、Windows 附件筛选与 PE 文件头校验验证
    assert.strictEqual(isVersionNewer('v1.0.2', '1.0.1'), true);
    assert.strictEqual(isVersionNewer('v1.0.10', '1.0.2'), true);
    assert.strictEqual(isVersionNewer('v1.0.1', '1.0.1'), false);
    assert.strictEqual(isVersionNewer('v1.0.0', '1.0.1'), false);
    const picked = pickWindowsAsset([
      { name: 'ClipLine-v1.0.2-macos-arm64.zip', browser_download_url: 'https://example.com/a.zip' },
      { name: 'ClipLine-1.0.2-win-x64.exe', browser_download_url: 'https://example.com/a.exe' }
    ]);
    assert.strictEqual(picked?.name, 'ClipLine-1.0.2-win-x64.exe');
    const fakeExe = path.join(tempDir, 'valid.exe');
    const fakeHtml = path.join(tempDir, 'bad.exe');
    fs.writeFileSync(fakeExe, Buffer.from([0x4d, 0x5a, 0x90, 0x00]));
    fs.writeFileSync(fakeHtml, '<html>error</html>');
    assert.strictEqual(isValidPeExecutable(fakeExe), true);
    assert.strictEqual(isValidPeExecutable(fakeHtml), false);
    // 验证更新说明提取逻辑：仅展示「更新内容」并去除 Markdown 语法
    const sampleBody =
      '## ClipLine v1.0.5\n\n### 更新内容\n- **Windows 体积缩小 93%**：切换 `Tauri 2`\n- 支持展示更新说明\n\n### 下载说明\n- 下载 exe';
    const formatted = formatReleaseNotes(sampleBody);
    assert.ok(formatted.includes('• Windows 体积缩小 93%：切换 Tauri 2'));
    assert.ok(formatted.includes('• 支持展示更新说明'));
    assert.ok(!formatted.includes('下载说明'));

    console.log('ClipLine-Windows self-tests passed!');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

runSelfTests();
