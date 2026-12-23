// Tauri 2 前端桥接层：向 bar.html / detail.html / hint.html 暴露与 Electron preload.js 完全兼容的 window.clipline 接口
(() => {
  if (window.clipline || !window.__TAURI__) return;

  const { invoke } = window.__TAURI__.core;
  const { listen } = window.__TAURI__.event;
  const { getCurrentWindow } = window.__TAURI__.window;

  /**
   * 订阅后端广播事件并返回同步取消监听函数（兼容 Electron onXxx 返回 unsub 的签名）
   */
  function subscribeEvent(eventName, callback) {
    let active = true;
    let unlistenFn = null;
    listen(eventName, (event) => {
      if (active) callback(event.payload);
    }).then((fn) => {
      if (active) {
        unlistenFn = fn;
      } else {
        fn();
      }
    });
    return () => {
      active = false;
      if (unlistenFn) {
        unlistenFn();
        unlistenFn = null;
      }
    };
  }

  // 独立详情窗标题栏与桌面贴纸卡片原生拖拽适配（替代 Electron 的 -webkit-app-region: drag）
  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    const dragZone = e.target.closest('.detail-header, .sticker-drag-area');
    if (!dragZone) return;
    if (e.target.closest('button, input, textarea, select, a, [data-detail-action], [data-no-drag]')) return;
    try {
      getCurrentWindow().startDragging();
    } catch {
      // 忽略不支持拖拽的环境异常
    }
  });

  // 挂载统一业务桥接对象 window.clipline
  window.clipline = {
    // MARK: - 初始化状态与事件监听
    getState: () => invoke('get_state'),
    onStateUpdate: (callback) => subscribeEvent('clipline:state-updated', callback),
    onBarCommand: (callback) => subscribeEvent('clipline:bar-command', callback),
    onDetailToast: (callback) => subscribeEvent('clipline:detail-toast', callback),

    // MARK: - 任务便签 CRUD 与拖拽排序
    addTask: (payload) => invoke('add_task', { payload: payload || {} }),
    updateTask: (id, title, body) => invoke('update_task', { id, title, body }),
    moveActiveTask: (fromID, toID) => invoke('move_active_task', { fromId: fromID, toId: toID }),
    cyclePriority: (id) => invoke('cycle_priority', { id }),
    completeTask: (id) => invoke('complete_task', { id }),
    restoreTask: (id) => invoke('restore_task', { id }),
    deleteTask: (id) => invoke('delete_task', { id }),
    // 撤销最近一次误删的便签（5 秒有效）
    undoDelete: () => invoke('undo_delete'),
    clearCompleted: () => invoke('clear_completed'),

    // MARK: - 子待办清单（Checklist）
    addChecklistItem: (taskID, text) => invoke('add_checklist_item', { taskId: taskID, text }),
    // 就地修改单个子步骤文本（双击编辑）
    updateChecklistItemText: (taskID, stepID, text) =>
      invoke('update_checklist_item_text', { taskId: taskID, stepId: stepID, text }),
    toggleChecklistItem: (taskID, stepID) => invoke('toggle_checklist_item', { taskId: taskID, stepId: stepID }),
    setChecklistItemProgress: (taskID, stepID, progress) =>
      invoke('set_checklist_progress', { taskId: taskID, stepId: stepID, progress }),
    deleteChecklistItem: (taskID, stepID) => invoke('delete_checklist_item', { taskId: taskID, stepId: stepID }),
    moveChecklistItem: (taskID, fromID, toID) =>
      invoke('move_checklist_item', { taskId: taskID, fromId: fromID, toId: toID }),

    // MARK: - 提醒设置（支持周期重复与一键推迟）
    setReminderMinutes: (id, minutesFromNow, repeatRule = null) =>
      invoke('set_reminder_minutes', { id, minutesFromNow: minutesFromNow ?? null, repeatRule }),
    setReminderDate: (id, isoDate, repeatRule = null) =>
      invoke('set_reminder_date', { id, isoDate: isoDate ?? null, repeatRule }),
    snoozeReminder: (id, minutes) => invoke('snooze_reminder', { id, minutes }),

    // MARK: - 自定义模板与 Markdown 进度/周报导出
    saveTemplate: (id, name, steps) => invoke('save_template', { id, name, steps }),
    addTemplate: (name, steps) => invoke('add_template', { name, steps }),
    deleteTemplate: (id) => invoke('delete_template', { id }),
    copyTaskMarkdown: (id) => invoke('copy_task_markdown', { id }),
    copyWeeklyReport: () => invoke('copy_weekly_report'),

    // MARK: - 主题与快捷键
    setThemeMode: (mode) => invoke('set_theme_mode', { mode }),
    setHotKeyPreset: (preset) => invoke('set_hotkey_preset', { preset }),

    // MARK: - 图片、剪贴板与文件拖放
    readClipboardImage: () => invoke('read_clipboard_image'),
    copyTaskImage: (taskID) => invoke('copy_task_image', { taskId: taskID }),
    pickImageFromDisk: (taskID = null) => invoke('pick_image', { taskId: taskID }),
    attachImageFromDataUrl: (taskID, dataUrl) =>
      invoke('attach_image_data_url', { taskId: taskID, dataUrl }),
    attachImageFromFilePath: (taskID, filePath) =>
      invoke('attach_image_file', { taskId: taskID, filePath }),
    removeImage: (taskID) => invoke('remove_image', { taskId: taskID }),
    pasteFromClipboard: (context, taskID = null) =>
      invoke('paste_clipboard', { context, taskId: taskID }),
    handleDroppedFile: (filePath) => invoke('handle_dropped_file', { filePath }),
    // WebView2 下本地拖入文件无磁盘路径，返回空串后由前端用 FileReader 读取图片或文本内容
    getFilePath: () => '',

    // MARK: - 悬浮栏与独立详情窗控制
    setPinned: (pinned) => invoke('set_pinned', { pinned }),
    setWrapMode: (wrap) => invoke('set_wrap_mode', { wrap }),
    setDockEdge: (edge) => invoke('set_dock_edge', { edge }),
    setHoverEdge: (edge) => invoke('set_hover_edge', { edge }),
    setShowDesktopHint: (show) => invoke('set_show_desktop_hint', { show }),
    // 隐藏态可爱桌面小挂件交互
    openBarFromHint: () => {
      invoke('hint_open_bar').catch(() => {});
    },
    startHintDrag: () => {
      invoke('hint_drag_start').catch(() => {});
    },
    moveHintDrag: () => {
      invoke('hint_drag_move').catch(() => {});
    },
    endHintDrag: () => {
      invoke('hint_drag_end').catch(() => {});
    },
    openHintMenu: () => {
      invoke('hint_context_menu').catch(() => {});
    },
    setPanelHeight: (height) => invoke('set_panel_height', { height }),
    selectDisplay: (id, name) => invoke('select_display', { id: id ?? null, name: name ?? null }),
    setTopHoverMode: (mode) => invoke('set_top_hover_mode', { mode }),
    setInteractionState: (state) => {
      invoke('set_interaction_state', { state }).catch(() => {});
    },
    // 上报悬浮栏当前可交互区域矩形（逻辑像素），供 Rust 轮询线程实现钉住模式下的无卡死空白穿透
    reportInteractiveRects: (rects) => {
      invoke('set_interactive_rects', { rects }).catch(() => {});
    },
    setIgnoreMouseEvents: (ignore) => {
      invoke('set_ignore_mouse', { ignore: Boolean(ignore) }).catch(() => {});
    },
    activateBar: () => {
      invoke('activate_bar').catch(() => {});
    },
    hideBar: (force = false) => {
      invoke('hide_bar_cmd', { force: Boolean(force) }).catch(() => {});
    },
    showToast: (message) => {
      invoke('show_toast_cmd', { message: String(message || '') }).catch(() => {});
    },

    openNoteWindow: (taskID) => invoke('open_note_window', { taskId: taskID }),
    // 撕下贴桌面独立贴纸窗口、外链直达、分享图写入剪贴板与备份导入导出
    openStickyNote: (taskID) => invoke('open_sticky_note', { taskId: taskID }),
    closeStickyNote: (taskID) => {
      invoke('close_sticky_note', { taskId: taskID }).catch(() => {});
    },
    openExternalUrl: (url) => invoke('open_external_url', { url }),
    copyImageDataUrl: (dataUrl) => invoke('copy_image_data_url', { dataUrl }),
    exportBackup: () => invoke('export_backup'),
    importBackup: () => invoke('import_backup'),
    detailSetAlwaysOnTop: (taskID, floating) =>
      invoke('detail_set_floating', { taskId: taskID, floating: Boolean(floating) }),
    detailMinimize: (taskID) => {
      invoke('detail_minimize', { taskId: taskID }).catch(() => {});
    },
    detailClose: (taskID) => {
      invoke('detail_close', { taskId: taskID }).catch(() => {});
    }
  };
})();
