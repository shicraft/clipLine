#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod task_store;
mod updater;
mod win_platform;

use base64::Engine as _;
use chrono::Utc;
use image::ImageFormat;
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::fs;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};
use task_store::{
    format_task_markdown, format_weekly_report_markdown, matches_hover_zone,
    resolve_preferred_display_index, CustomTemplate, DisplayInfo, RawChecklistItem, Rect, Snapshot,
    TaskStore, ViewContext, DOCK_EDGES, HOTKEY_PRESETS, HOVER_EDGES, MAX_PANEL_HEIGHT,
    MIN_PANEL_HEIGHT, THEME_MODES, TOP_HOVER_MODES,
};
use tauri::image::Image as TauriImage;
use tauri::menu::{CheckMenuItem, Menu, MenuBuilder, MenuItem, SubmenuBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_notification::NotificationExt;
use updater::UpdateManager;

const POPOVER_EXPANDED_HEIGHT: i32 = 468;
const POPOVER_EXPANDED_WIDTH: i32 = 468;
const HINT_WIDTH: i32 = 68;
const HINT_HEIGHT: i32 = 70;
const TRAY_ID: &str = "clipline-tray";

static TRAY_ICON_PNG: &[u8] = include_bytes!("../../assets/tray-icon.png");
static APP_ICON_PNG: &[u8] = include_bytes!("../../assets/icon.png");

#[derive(Debug, Clone)]
struct DisplayMetrics {
    info: DisplayInfo,
    phys_bounds: Rect,
    phys_work_area: Rect,
    scale: f64,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct InteractionState {
    #[serde(default)]
    is_quick_adding: bool,
    #[serde(default)]
    active_popover_count: i32,
    #[serde(default)]
    is_resizing_bar: bool,
    #[serde(default)]
    is_searching: bool,
    #[serde(default)]
    is_dragging: bool,
    #[serde(default)]
    showing_history: bool,
    #[serde(default)]
    search_query: String,
}

impl InteractionState {
    fn is_active(&self) -> bool {
        self.is_quick_adding
            || self.active_popover_count > 0
            || self.is_resizing_bar
            || self.is_searching
            || self.is_dragging
    }

    fn view_context(&self) -> ViewContext {
        ViewContext {
            is_searching: self.is_searching,
            showing_history: self.showing_history,
            search_query: self.search_query.clone(),
        }
    }
}

#[derive(Debug, Clone, Copy)]
struct HintDragAnchor {
    start_cursor_x: i32,
    start_cursor_y: i32,
    start_win_x: i32,
    start_win_y: i32,
}

#[derive(Default)]
struct UiRuntime {
    is_bar_visible: bool,
    is_popover_expanded: bool,
    current_ignore_mouse: bool,
    interaction: InteractionState,
    interactive_rects: Vec<Rect>,
    bar_logical_bounds: Option<Rect>,
    bar_display_metrics: Option<DisplayMetrics>,
    hint_custom_pos: Option<(i32, i32)>,
    hint_drag_anchor: Option<HintDragAnchor>,
    hover_enter_at: Option<Instant>,
    hover_leave_at: Option<Instant>,
    auto_hide_deadline: Option<Instant>,
}

struct AppState {
    store: Mutex<TaskStore>,
    ui: Mutex<UiRuntime>,
    tray: Mutex<Option<TrayIcon>>,
    updater: UpdateManager,
    smoke: Mutex<std::collections::HashMap<String, (bool, String)>>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct StatePayload {
    snapshot: Snapshot,
    displays: Vec<DisplayInfo>,
    launch_at_login: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct BroadcastPayload {
    snapshot: Snapshot,
    displays: Vec<DisplayInfo>,
}

#[derive(Serialize, Clone)]
struct BarCommandPayload {
    command: String,
    data: serde_json::Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AddTaskPayload {
    #[serde(default)]
    title: String,
    #[serde(default)]
    body: String,
    image_data_url: Option<String>,
    #[serde(default = "default_normal")]
    priority: String,
    #[serde(default)]
    checklist: Vec<RawChecklistItem>,
    reminder_minutes: Option<f64>,
    reminder_date: Option<String>,
    reminder_repeat: Option<String>,
}

fn default_normal() -> String {
    "normal".to_string()
}

// MARK: - 坐标、显示器与窗口工具

fn get_display_metrics(app: &AppHandle) -> Vec<DisplayMetrics> {
    let raw_displays = win_platform::get_all_displays();
    let tauri_monitors = app.available_monitors().unwrap_or_default();

    raw_displays
        .into_iter()
        .map(|d| {
            // 按物理坐标匹配 Tauri Monitor 以取得精确 DPI 缩放系数（100% / 125% / 150% / 200%）
            let scale = tauri_monitors
                .iter()
                .find(|m| {
                    let pos = m.position();
                    (pos.x - d.bounds.x).abs() <= 4 && (pos.y - d.bounds.y).abs() <= 4
                })
                .map(|m| m.scale_factor())
                .filter(|&s| s.is_finite() && s > 0.25)
                .unwrap_or(1.0);

            let phys_bounds = d.bounds;
            let phys_work_area = d.work_area;
            let lw = ((phys_bounds.width as f64) / scale).round() as i32;
            let lh = ((phys_bounds.height as f64) / scale).round() as i32;
            let wa_x = ((phys_work_area.x - phys_bounds.x) as f64 / scale).round() as i32;
            let wa_y = ((phys_work_area.y - phys_bounds.y) as f64 / scale).round() as i32;
            let wa_w = ((phys_work_area.width as f64) / scale).round() as i32;
            let wa_h = ((phys_work_area.height as f64) / scale).round() as i32;

            let suffix = if d.is_primary { " · 主屏" } else { "" };
            let label = format!("{} ({}×{}){}", d.name, lw, lh, suffix);

            DisplayMetrics {
                info: DisplayInfo {
                    id: d.id,
                    name: d.name,
                    is_primary: d.is_primary,
                    width: lw,
                    height: lh,
                    bounds: Rect {
                        x: 0,
                        y: 0,
                        width: lw,
                        height: lh,
                    },
                    work_area: Rect {
                        x: wa_x,
                        y: wa_y,
                        width: wa_w,
                        height: wa_h,
                    },
                    label,
                },
                phys_bounds,
                phys_work_area,
                scale,
            }
        })
        .collect()
}

fn find_display_containing_cursor(
    metrics: &[DisplayMetrics],
    px: i32,
    py: i32,
) -> Option<&DisplayMetrics> {
    metrics.iter().find(|m| {
        px >= m.phys_bounds.x
            && px < m.phys_bounds.x + m.phys_bounds.width
            && py >= m.phys_bounds.y
            && py < m.phys_bounds.y + m.phys_bounds.height
    })
}

fn resolve_target_display(app: &AppHandle) -> DisplayMetrics {
    let metrics = get_display_metrics(app);
    let state = app.state::<AppState>();
    let (pref_id, pref_name) = {
        let store = state.store.lock().unwrap();
        (
            store.settings.preferred_display_id.clone(),
            store.settings.preferred_display_name.clone(),
        )
    };
    let infos: Vec<DisplayInfo> = metrics.iter().map(|m| m.info.clone()).collect();
    if let Some(idx) =
        resolve_preferred_display_index(pref_id.as_deref(), pref_name.as_deref(), &infos)
    {
        if let Some(m) = metrics.get(idx) {
            return m.clone();
        }
    }
    let (cx, cy) = win_platform::get_cursor_pos();
    if let Some(m) = find_display_containing_cursor(&metrics, cx, cy) {
        return m.clone();
    }
    metrics
        .iter()
        .find(|m| m.info.is_primary)
        .cloned()
        .unwrap_or_else(|| metrics[0].clone())
}

fn logical_to_physical(logical: Rect, dm: &DisplayMetrics) -> Rect {
    Rect {
        x: dm.phys_bounds.x + ((logical.x as f64) * dm.scale).round() as i32,
        y: dm.phys_bounds.y + ((logical.y as f64) * dm.scale).round() as i32,
        width: ((logical.width as f64) * dm.scale).round().max(1.0) as i32,
        height: ((logical.height as f64) * dm.scale).round().max(1.0) as i32,
    }
}

fn cursor_to_logical(px: i32, py: i32, dm: &DisplayMetrics) -> (i32, i32) {
    (
        ((px - dm.phys_bounds.x) as f64 / dm.scale).round() as i32,
        ((py - dm.phys_bounds.y) as f64 / dm.scale).round() as i32,
    )
}

fn window_hwnd(win: &WebviewWindow) -> Option<isize> {
    #[cfg(windows)]
    {
        win.hwnd().ok().map(|h| h.0 as isize)
    }
    #[cfg(not(windows))]
    {
        let _ = win;
        None
    }
}

fn compute_shown_bar_logical_bounds(app: &AppHandle, dm: &DisplayMetrics) -> Rect {
    let state = app.state::<AppState>();
    let (dock_edge, base_w, base_h) = {
        let ui = state.ui.lock().unwrap();
        let view_ctx = ui.interaction.view_context();
        let store = state.store.lock().unwrap();
        let (bw, bh) =
            store.effective_panel_size(dm.info.work_area.width, dm.info.work_area.height, &view_ctx);
        (store.settings.dock_edge.clone(), bw, bh)
    };
    let is_expanded = state.ui.lock().unwrap().is_popover_expanded;
    let wa = dm.info.work_area;

    if dock_edge == "left" || dock_edge == "right" {
        let w = if is_expanded {
            base_w.max(POPOVER_EXPANDED_WIDTH)
        } else {
            base_w
        };
        let h = wa.height;
        let x = if dock_edge == "left" {
            wa.x
        } else {
            wa.x + wa.width - w
        };
        return Rect { x, y: wa.y, width: w, height: h };
    }

    let h = if is_expanded {
        base_h.max(POPOVER_EXPANDED_HEIGHT)
    } else {
        base_h
    };
    let w = wa.width;
    let y = if dock_edge == "bottom" {
        wa.y + wa.height - h
    } else {
        wa.y
    };
    Rect { x: wa.x, y, width: w, height: h }
}

fn apply_ignore_mouse(app: &AppHandle, ignore: bool) {
    let state = app.state::<AppState>();
    let should_ignore = {
        let store = state.store.lock().unwrap();
        let ui = state.ui.lock().unwrap();
        ignore && store.settings.is_pinned && !ui.interaction.is_active()
    };
    {
        let mut ui = state.ui.lock().unwrap();
        if ui.current_ignore_mouse == should_ignore {
            return;
        }
        ui.current_ignore_mouse = should_ignore;
    }
    if let Some(bar) = app.get_webview_window("bar") {
        if let Some(hwnd) = window_hwnd(&bar) {
            win_platform::set_window_click_through(hwnd, should_ignore);
        }
    }
}

fn sync_bar_frame(app: &AppHandle) {
    let Some(bar) = app.get_webview_window("bar") else {
        return;
    };
    let dm = resolve_target_display(app);
    let logical = compute_shown_bar_logical_bounds(app, &dm);
    let phys = logical_to_physical(logical, &dm);
    {
        let state = app.state::<AppState>();
        let mut ui = state.ui.lock().unwrap();
        ui.bar_logical_bounds = Some(logical);
        ui.bar_display_metrics = Some(dm);
    }
    if let Some(hwnd) = window_hwnd(&bar) {
        win_platform::set_window_bounds_topmost(hwnd, phys, false);
    }
}

fn show_bar(app: &AppHandle, activate: bool) {
    let Some(bar) = app.get_webview_window("bar") else {
        return;
    };
    let dm = resolve_target_display(app);
    let logical = compute_shown_bar_logical_bounds(app, &dm);
    let phys = logical_to_physical(logical, &dm);

    {
        let state = app.state::<AppState>();
        let mut ui = state.ui.lock().unwrap();
        ui.is_bar_visible = true;
        ui.hover_enter_at = None;
        ui.hover_leave_at = None;
        ui.auto_hide_deadline = None;
        ui.bar_logical_bounds = Some(logical);
        ui.bar_display_metrics = Some(dm);
    }

    sync_hint_visibility(app);
    apply_ignore_mouse(app, false);

    if let Some(hwnd) = window_hwnd(&bar) {
        win_platform::set_window_bounds_topmost(hwnd, phys, !activate);
    }
    if activate {
        let _ = bar.show();
        let _ = bar.set_focus();
    } else {
        #[cfg(not(windows))]
        let _ = bar.show();
    }
    let _ = bar.set_always_on_top(true);
}

fn hide_bar(app: &AppHandle, force: bool) {
    let state = app.state::<AppState>();
    {
        let store = state.store.lock().unwrap();
        let ui = state.ui.lock().unwrap();
        if !force && (store.settings.is_pinned || ui.interaction.is_active()) {
            return;
        }
        if !ui.is_bar_visible {
            return;
        }
    }
    {
        let mut ui = state.ui.lock().unwrap();
        ui.is_bar_visible = false;
        ui.hover_enter_at = None;
        ui.hover_leave_at = None;
        ui.auto_hide_deadline = None;
    }
    apply_ignore_mouse(app, false);
    if let Some(bar) = app.get_webview_window("bar") {
        // 先走 Win32 SW_HIDE 确保悬停无焦点唤出（SW_SHOWNOACTIVATE）也能真正隐藏，再同步 tao 内部可见态
        if let Some(hwnd) = window_hwnd(&bar) {
            win_platform::hide_window(hwnd);
        }
        let _ = bar.hide();
    }
    sync_hint_visibility(app);
}

fn send_bar_command(app: &AppHandle, command: &str, data: serde_json::Value) {
    let _ = app.emit_to(
        "bar",
        "clipline:bar-command",
        BarCommandPayload {
            command: command.to_string(),
            data,
        },
    );
}

fn show_toast(app: &AppHandle, message: &str) {
    show_toast_with_undo(app, message, false);
}

fn show_toast_with_undo(app: &AppHandle, message: &str, can_undo: bool) {
    if message.is_empty() {
        return;
    }
    let payload = if can_undo {
        serde_json::json!({ "message": message, "canUndo": true })
    } else {
        serde_json::Value::String(message.to_string())
    };
    send_bar_command(app, "toast", payload);
    for (label, win) in app.webview_windows() {
        if label.starts_with("detail-") && win.is_focused().unwrap_or(false) {
            let _ = app.emit_to(&label, "clipline:detail-toast", message.to_string());
        }
    }
}

fn apply_global_hotkey(app: &AppHandle, preset: &str) {
    let _ = app.global_shortcut().unregister_all();
    let shortcut = match preset {
        "ctrl_alt_n" => Some("Control+Alt+N"),
        "ctrl_alt_c" => Some("Control+Alt+C"),
        "alt_space" => Some("Alt+Space"),
        "ctrl_shift_y" => Some("Control+Shift+Y"),
        _ => None,
    };
    if let Some(sc) = shortcut {
        let _ = app.global_shortcut().register(sc);
    }
}

fn write_clipboard_text(text: &str) -> bool {
    arboard::Clipboard::new()
        .ok()
        .map(|mut cb| cb.set_text(text.to_string()).is_ok())
        .unwrap_or(false)
}

fn broadcast_state(app: &AppHandle) {
    let state = app.state::<AppState>();
    let (snapshot, is_wrap, is_visible) = {
        let store = state.store.lock().unwrap();
        let snap = store.get_snapshot(Utc::now());
        let vis = state.ui.lock().unwrap().is_bar_visible;
        (snap, store.settings.is_wrap_mode, vis)
    };
    if is_visible && is_wrap {
        sync_bar_frame(app);
    }
    let displays: Vec<DisplayInfo> = get_display_metrics(app)
        .into_iter()
        .map(|m| m.info)
        .collect();
    let payload = BroadcastPayload { snapshot, displays };
    let _ = app.emit("clipline:state-updated", payload);
    update_tray_tooltip_and_menu(app);
}

fn toggle_bar_from_hotkey(app: &AppHandle) {
    let should_hide = {
        let state = app.state::<AppState>();
        let store = state.store.lock().unwrap();
        let ui = state.ui.lock().unwrap();
        ui.is_bar_visible && !store.settings.is_pinned && !ui.interaction.is_active()
    };
    if should_hide {
        hide_bar(app, true);
    } else {
        show_bar(app, true);
        send_bar_command(app, "open-composer", serde_json::Value::Null);
    }
}

// MARK: - 隐藏态桌面小挂件「小木夹团子」

fn default_hint_phys_pos(app: &AppHandle) -> (i32, i32, i32, i32) {
    let dm = resolve_target_display(app);
    let dock_edge = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .settings
        .dock_edge
        .clone();
    let wa = dm.info.work_area;
    let (lx, ly) = match dock_edge.as_str() {
        "left" => (wa.x + 14, wa.y + wa.height / 2 - HINT_HEIGHT / 2),
        "right" => (wa.x + wa.width - HINT_WIDTH - 14, wa.y + wa.height / 2 - HINT_HEIGHT / 2),
        "bottom" => (wa.x + wa.width - HINT_WIDTH - 24, wa.y + wa.height - HINT_HEIGHT - 18),
        _ => (wa.x + wa.width - HINT_WIDTH - 24, wa.y + wa.height - HINT_HEIGHT - 24),
    };
    let phys = logical_to_physical(
        Rect {
            x: lx,
            y: ly,
            width: HINT_WIDTH,
            height: HINT_HEIGHT,
        },
        &dm,
    );
    (phys.x, phys.y, phys.width, phys.height)
}

fn ensure_hint_window(app: &AppHandle) -> Option<WebviewWindow> {
    if let Some(w) = app.get_webview_window("hint") {
        return Some(w);
    }
    let win = WebviewWindowBuilder::new(app, "hint", WebviewUrl::App("hint.html".into()))
        .title("ClipLine 小挂件")
        .inner_size(HINT_WIDTH as f64, HINT_HEIGHT as f64)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .visible(false)
        .disable_drag_drop_handler()
        .build()
        .ok()?;
    if let Some(hwnd) = window_hwnd(&win) {
        win_platform::set_window_tool_style(hwnd);
    }
    Some(win)
}

fn sync_hint_visibility(app: &AppHandle) {
    let state = app.state::<AppState>();
    let (should_show, custom_pos) = {
        let store = state.store.lock().unwrap();
        let ui = state.ui.lock().unwrap();
        (
            store.settings.show_desktop_hint && !ui.is_bar_visible,
            ui.hint_custom_pos,
        )
    };
    if should_show {
        // 小挂件窗口在 setup 阶段已预创建，避免在同步命令或托盘菜单回调中 build() 触发 WebView2 死锁
        if let Some(win) = app.get_webview_window("hint") {
            let (dx, dy, pw, ph) = default_hint_phys_pos(app);
            let (x, y) = custom_pos.unwrap_or((dx, dy));
            if let Some(hwnd) = window_hwnd(&win) {
                win_platform::set_window_bounds_topmost(
                    hwnd,
                    Rect {
                        x,
                        y,
                        width: pw,
                        height: ph,
                    },
                    true,
                );
            }
            #[cfg(not(windows))]
            let _ = win.show();
            let _ = win.set_always_on_top(true);
        }
    } else if let Some(win) = app.get_webview_window("hint") {
        if let Some(hwnd) = window_hwnd(&win) {
            win_platform::hide_window(hwnd);
        }
        let _ = win.hide();
    }
}

// MARK: - 独立详情窗口

fn open_note_window_impl(app: &AppHandle, task_id: &str) {
    let label = format!("detail-{}", task_id);
    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return;
    }

    let state = app.state::<AppState>();
    let (has_image, checklist_len, is_light_theme) = {
        let store = state.store.lock().unwrap();
        let Some(item) = store.get_item(task_id) else {
            return;
        };
        (
            item.image_file_name.is_some(),
            item.checklist.len() as i32,
            store.settings.theme_mode == "light",
        )
    };

    let dm = resolve_target_display(app);
    let wa = dm.info.work_area;
    let checklist_extra = 180.min(0.max(checklist_len - 2) * 28);
    let width = if has_image { 560 } else { 490 };
    let desired_h = (if has_image { 540 } else { 430 }) + checklist_extra;
    let height = desired_h.min(((wa.height as f64) * 0.82).floor() as i32);
    let lx = wa.x + (wa.width - width) / 2;
    let ly = wa.y + (wa.height - height) / 2;
    let phys = logical_to_physical(
        Rect {
            x: lx,
            y: ly,
            width,
            height,
        },
        &dm,
    );

    let bg_color = if is_light_theme {
        tauri::window::Color(253, 251, 242, 255)
    } else {
        tauri::window::Color(28, 30, 38, 255)
    };

    let url = format!("detail.html?taskID={}", task_id);
    let mut builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::App(url.into()))
        .title("ClipLine 便签详情")
        .inner_size(width as f64, height as f64)
        .min_inner_size(420.0, 340.0)
        .background_color(bg_color)
        .decorations(false)
        .transparent(false)
        .resizable(true)
        .always_on_top(true)
        .disable_drag_drop_handler()
        .visible(false);

    if let Ok(icon) = TauriImage::from_bytes(APP_ICON_PNG) {
        if let Ok(next) = builder.icon(icon) {
            builder = next;
        } else {
            return;
        }
    }

    if let Ok(win) = builder.build() {
        let _ = win.set_position(tauri::PhysicalPosition::new(phys.x, phys.y));
        let _ = win.show();
        let _ = win.set_focus();
    }
}

/// 打开或聚焦「撕下贴桌面」独立透明贴纸窗口（优先紧贴对应详情窗右侧，严格钳制在屏幕可视区内防裁切）
fn open_sticky_note_impl(app: &AppHandle, task_id: &str) {
    let label = format!("sticker-{}", task_id);
    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return;
    }
    let state = app.state::<AppState>();
    let (has_img, step_count, body_len) = {
        let store = state.store.lock().unwrap();
        let Some(item) = store.get_item(task_id) else {
            return;
        };
        (
            item.image_file_name.is_some(),
            item.checklist.len() as i32,
            item.body.chars().count() as i32,
        )
    };
    let dm = resolve_target_display(app);
    let wa = dm.info.work_area;
    let width = 300;
    let est_h = 110 + (if has_img { 170 } else { 0 }) + step_count * 26 + (body_len / 18).min(6) * 18;
    let height = est_h.clamp(176, 460).min(wa.height - 40);
    let margin = 18;

    // 若该便签的详情窗正打开，优先紧邻其右侧顶对齐，放不下时放左侧，并严格钳制在屏幕可视区内
    let detail_label = format!("detail-{}", task_id);
    let (mut lx, mut ly) = if let Some(detail_win) = app.get_webview_window(&detail_label) {
        if let (Ok(dpos), Ok(dsize)) = (detail_win.outer_position(), detail_win.outer_size()) {
            let dlx = ((dpos.x - dm.phys_bounds.x) as f64 / dm.scale).round() as i32;
            let dly = ((dpos.y - dm.phys_bounds.y) as f64 / dm.scale).round() as i32;
            let dlw = (dsize.width as f64 / dm.scale).round() as i32;
            let rx = if dlx + dlw + 16 + width <= wa.x + wa.width - margin {
                dlx + dlw + 16
            } else if dlx - 16 - width >= wa.x + margin {
                dlx - 16 - width
            } else {
                wa.x + wa.width - width - margin
            };
            (rx, dly)
        } else {
            (wa.x + wa.width - width - 28, wa.y + 60)
        }
    } else {
        (wa.x + wa.width - width - 28, wa.y + 60)
    };
    lx = lx.clamp(wa.x + margin, (wa.x + wa.width - width - margin).max(wa.x + margin));
    ly = ly.clamp(wa.y + margin, (wa.y + wa.height - height - margin).max(wa.y + margin));

    let phys = logical_to_physical(
        Rect {
            x: lx,
            y: ly,
            width,
            height,
        },
        &dm,
    );
    let url = format!("sticker.html?taskID={}", task_id);
    if let Ok(win) = WebviewWindowBuilder::new(app, &label, WebviewUrl::App(url.into()))
        .title("ClipLine 桌面贴纸")
        .inner_size(width as f64, height as f64)
        .min_inner_size(240.0, 150.0)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(true)
        .skip_taskbar(true)
        .always_on_top(true)
        .disable_drag_drop_handler()
        .visible(false)
        .build()
    {
        if let Some(hwnd) = window_hwnd(&win) {
            win_platform::set_window_tool_style(hwnd);
        }
        let _ = win.set_position(tauri::PhysicalPosition::new(phys.x, phys.y));
        let _ = win.show();
        show_toast(app, "已撕下贴到桌面（可拖动与调透明度）");
    }
}

fn export_backup_interactive(app: &AppHandle) {
    let today = chrono::Local::now().format("%Y%m%d").to_string();
    let Some(path) = rfd::FileDialog::new()
        .set_title("导出 ClipLine 本地备份")
        .set_file_name(format!("ClipLine-backup-{}.clipline.json", today))
        .add_filter("ClipLine 备份", &["json"])
        .save_file()
    else {
        return;
    };
    let res = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .export_backup(&path);
    match res {
        Ok(count) => show_toast(app, &format!("已导出备份（共 {} 条便签）", count)),
        Err(e) => show_toast(app, &format!("导出备份失败：{}", e)),
    }
}

fn import_backup_interactive(app: &AppHandle) {
    let Some(path) = rfd::FileDialog::new()
        .set_title("选择 ClipLine 备份文件")
        .add_filter("ClipLine 备份", &["json"])
        .pick_file()
    else {
        return;
    };
    let res = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .import_backup(&path);
    match res {
        Ok(added) => {
            broadcast_state(app);
            let msg = if added > 0 {
                format!("已导入 {} 条便签", added)
            } else {
                "备份中便签已全部存在".to_string()
            };
            show_toast(app, &msg);
        }
        Err(_) => show_toast(app, "导入失败：备份文件格式无效"),
    }
}

// MARK: - 系统托盘与右键菜单

fn build_tray_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let state = app.state::<AppState>();
    let (settings, update_status) = {
        let store = state.store.lock().unwrap();
        (store.settings.clone(), state.updater.get_status_text())
    };
    let displays: Vec<DisplayInfo> = get_display_metrics(app)
        .into_iter()
        .map(|m| m.info)
        .collect();
    let active_display_idx = resolve_preferred_display_index(
        settings.preferred_display_id.as_deref(),
        settings.preferred_display_name.as_deref(),
        &displays,
    );

    // 停靠边子菜单
    let mut dock_sub = SubmenuBuilder::new(app, "显示位置（停靠边）");
    for (val, label, _) in DOCK_EDGES {
        dock_sub = dock_sub.item(&CheckMenuItem::with_id(
            app,
            format!("dock:{}", val),
            *label,
            true,
            settings.dock_edge == *val,
            None::<&str>,
        )?);
    }

    // 悬停触发边缘子菜单
    let mut hover_edge_sub = SubmenuBuilder::new(app, "悬停触发边缘");
    for (val, label) in HOVER_EDGES {
        hover_edge_sub = hover_edge_sub.item(&CheckMenuItem::with_id(
            app,
            format!("hover_edge:{}", val),
            *label,
            true,
            settings.hover_edge == *val,
            None::<&str>,
        )?);
    }

    // 悬停触发范围子菜单
    let mut hover_mode_sub = SubmenuBuilder::new(app, "悬停触发范围");
    for (val, label) in TOP_HOVER_MODES {
        hover_mode_sub = hover_mode_sub.item(&CheckMenuItem::with_id(
            app,
            format!("hover_mode:{}", val),
            *label,
            true,
            settings.top_hover_mode == *val,
            None::<&str>,
        )?);
    }

    // 显示器子菜单
    let mut display_sub = SubmenuBuilder::new(app, "显示屏幕").item(&CheckMenuItem::with_id(
        app,
        "display:auto",
        "跟随鼠标所在屏幕（默认）",
        true,
        settings.preferred_display_id.is_none(),
        None::<&str>,
    )?);
    if !displays.is_empty() {
        display_sub = display_sub.separator();
        for (idx, d) in displays.iter().enumerate() {
            display_sub = display_sub.item(&CheckMenuItem::with_id(
                app,
                format!("display:{}", idx),
                &d.label,
                true,
                active_display_idx == Some(idx),
                None::<&str>,
            )?);
        }
    }

    // 外观主题子菜单（深色毛玻璃 / 浅色便利贴 / 跟随系统）
    let mut theme_sub = SubmenuBuilder::new(app, "外观主题");
    for (val, label) in THEME_MODES {
        theme_sub = theme_sub.item(&CheckMenuItem::with_id(
            app,
            format!("theme:{}", val),
            *label,
            true,
            settings.theme_mode == *val,
            None::<&str>,
        )?);
    }

    // 呼出快捷键子菜单
    let mut hotkey_sub = SubmenuBuilder::new(app, "呼出快捷键");
    for (val, label, _) in HOTKEY_PRESETS {
        hotkey_sub = hotkey_sub.item(&CheckMenuItem::with_id(
            app,
            format!("hotkey:{}", val),
            *label,
            true,
            settings.hot_key_preset == *val,
            None::<&str>,
        )?);
    }

    let hotkey_short = HOTKEY_PRESETS
        .iter()
        .find(|(v, _, _)| *v == settings.hot_key_preset)
        .map(|(_, _, s)| *s)
        .unwrap_or("Ctrl+Alt+N");
    let version = app.package_info().version.to_string();
    let update_label = update_status.unwrap_or_else(|| format!("检查更新（当前 v{}）", version));

    MenuBuilder::new(app)
        .item(&MenuItem::with_id(
            app,
            "toggle_new",
            format!("显示 / 新建任务 ({})", hotkey_short),
            true,
            None::<&str>,
        )?)
        .item(&MenuItem::with_id(
            app,
            "open_search",
            "搜索便签 (Ctrl+F)",
            true,
            None::<&str>,
        )?)
        .item(&CheckMenuItem::with_id(
            app,
            "toggle_pin",
            "钉住常驻屏幕",
            true,
            settings.is_pinned,
            None::<&str>,
        )?)
        .item(&MenuItem::with_id(
            app,
            "open_history",
            "查看已完成历史",
            true,
            None::<&str>,
        )?)
        .item(&MenuItem::with_id(
            app,
            "copy_weekly_report",
            "一键复制本周周报 (Markdown)",
            true,
            None::<&str>,
        )?)
        .separator()
        .item(&dock_sub.build()?)
        .item(&hover_edge_sub.build()?)
        .item(&hover_mode_sub.build()?)
        .item(&CheckMenuItem::with_id(
            app,
            "toggle_hint",
            "隐藏时显示桌面小挂件",
            true,
            settings.show_desktop_hint,
            None::<&str>,
        )?)
        .item(&theme_sub.build()?)
        .item(&hotkey_sub.build()?)
        .item(&display_sub.build()?)
        .item(&MenuItem::with_id(
            app,
            "export_backup",
            "导出数据备份...",
            true,
            None::<&str>,
        )?)
        .item(&MenuItem::with_id(
            app,
            "import_backup",
            "导入数据备份...",
            true,
            None::<&str>,
        )?)
        .item(&CheckMenuItem::with_id(
            app,
            "toggle_autostart",
            "开机自启",
            true,
            win_platform::is_launch_at_login_enabled(),
            None::<&str>,
        )?)
        .item(&MenuItem::with_id(
            app,
            "check_update",
            &update_label,
            true,
            None::<&str>,
        )?)
        .separator()
        .item(&MenuItem::with_id(
            app,
            "quit",
            "退出 ClipLine",
            true,
            None::<&str>,
        )?)
        .build()
}

fn update_tray_tooltip_and_menu(app: &AppHandle) {
    let state = app.state::<AppState>();
    let active_count = state.store.lock().unwrap().get_all_active_count();
    let update_status = state.updater.get_status_text();
    let tooltip = if let Some(s) = update_status {
        format!("ClipLine（{}）", s)
    } else if active_count > 0 {
        format!("ClipLine（{} 条待办）", active_count)
    } else {
        "ClipLine 临时任务便签栏".to_string()
    };

    let tray_opt = state.tray.lock().unwrap().clone();
    if let Some(tray) = tray_opt {
        let _ = tray.set_tooltip(Some(&tooltip));
        if let Ok(menu) = build_tray_menu(app) {
            let _ = tray.set_menu(Some(menu));
        }
    }
}

fn trigger_update_check(app: &AppHandle, silent: bool) {
    let version = app.package_info().version.to_string();
    let app_toast = app.clone();
    let app_status = app.clone();
    let app_exit = app.clone();
    let updater = app.state::<AppState>().updater.clone();
    updater.check_for_updates(
        version,
        silent,
        move |msg| show_toast(&app_toast, &msg),
        move || update_tray_tooltip_and_menu(&app_status),
        move || app_exit.exit(0),
    );
}

fn handle_menu_event(app: &AppHandle, id: &str) {
    let state = app.state::<AppState>();
    if id == "toggle_new" || id == "hint:new_task" {
        if id == "hint:new_task" {
            show_bar(app, true);
            send_bar_command(app, "open-composer", serde_json::Value::Null);
        } else {
            toggle_bar_from_hotkey(app);
        }
    } else if id == "hint:open_bar" {
        show_bar(app, true);
    } else if id == "open_search" {
        show_bar(app, true);
        send_bar_command(app, "open-search", serde_json::Value::Null);
    } else if id == "open_history" {
        show_bar(app, true);
        send_bar_command(app, "open-history", serde_json::Value::Null);
    } else if id == "copy_weekly_report" {
        let md = {
            let store = state.store.lock().unwrap();
            format_weekly_report_markdown(&store.items, Utc::now())
        };
        if write_clipboard_text(&md) {
            show_toast(app, "已复制本周周报（Markdown）");
        }
    } else if id == "export_backup" {
        let a = app.clone();
        thread::spawn(move || export_backup_interactive(&a));
    } else if id == "import_backup" {
        let a = app.clone();
        thread::spawn(move || import_backup_interactive(&a));
    } else if let Some(mode) = id.strip_prefix("theme:") {
        state.store.lock().unwrap().set_theme_mode(mode);
        broadcast_state(app);
        if let Some((_, label)) = THEME_MODES.iter().find(|(v, _)| *v == mode) {
            show_toast(app, &format!("主题已切换：{}", label));
        }
    } else if let Some(preset) = id.strip_prefix("hotkey:") {
        state.store.lock().unwrap().set_hotkey_preset(preset);
        apply_global_hotkey(app, preset);
        broadcast_state(app);
        if let Some((_, label, _)) = HOTKEY_PRESETS.iter().find(|(v, _, _)| *v == preset) {
            show_toast(app, &format!("呼出快捷键已切换：{}", label));
        }
    } else if id == "toggle_pin" {
        let next = {
            let mut store = state.store.lock().unwrap();
            let n = !store.settings.is_pinned;
            store.set_pinned(n);
            n
        };
        if next {
            show_bar(app, false);
            show_toast(app, "已钉住：常驻屏幕");
        } else {
            apply_ignore_mouse(app, false);
            hide_bar(app, true);
            show_toast(app, "已取消钉住：移开自动隐藏");
        }
        broadcast_state(app);
    } else if let Some(edge) = id.strip_prefix("dock:") {
        state.store.lock().unwrap().set_dock_edge(edge);
        state.ui.lock().unwrap().hint_custom_pos = None;
        show_bar(app, false);
        sync_hint_visibility(app);
        broadcast_state(app);
        if let Some((_, _, short)) = DOCK_EDGES.iter().find(|(v, _, _)| *v == edge) {
            show_toast(app, &format!("显示位置已切换：{}", short));
        }
    } else if let Some(edge) = id.strip_prefix("hover_edge:") {
        state.store.lock().unwrap().set_hover_edge(edge);
        broadcast_state(app);
        if let Some((_, label)) = HOVER_EDGES.iter().find(|(v, _)| *v == edge) {
            show_toast(app, &format!("触发边缘已切换：{}", label));
        }
    } else if let Some(mode) = id.strip_prefix("hover_mode:") {
        state.store.lock().unwrap().set_top_hover_mode(mode);
        broadcast_state(app);
        if let Some((_, label)) = TOP_HOVER_MODES.iter().find(|(v, _)| *v == mode) {
            show_toast(app, &format!("触发范围已切换：{}", label));
        }
    } else if id == "toggle_hint" || id == "hint:hide" {
        let next = if id == "hint:hide" {
            state.store.lock().unwrap().set_show_desktop_hint(false);
            false
        } else {
            let mut store = state.store.lock().unwrap();
            let n = !store.settings.show_desktop_hint;
            store.set_show_desktop_hint(n);
            n
        };
        sync_hint_visibility(app);
        broadcast_state(app);
        show_toast(
            app,
            if next {
                "已开启隐藏态桌面小挂件"
            } else {
                "已隐藏桌面小挂件，可在托盘菜单重新开启"
            },
        );
    } else if id == "display:auto" {
        state.store.lock().unwrap().select_display(None, None);
        show_bar(app, false);
        broadcast_state(app);
        show_toast(app, "已切换：跟随鼠标所在屏幕");
    } else if let Some(idx_str) = id.strip_prefix("display:") {
        if let Ok(idx) = idx_str.parse::<usize>() {
            let displays = get_display_metrics(app);
            if let Some(dm) = displays.get(idx) {
                state
                    .store
                    .lock()
                    .unwrap()
                    .select_display(Some(dm.info.id.clone()), Some(dm.info.name.clone()));
                show_bar(app, false);
                broadcast_state(app);
                show_toast(app, &format!("已指定显示器：{}", dm.info.name));
            }
        }
    } else if id == "toggle_autostart" {
        let next = !win_platform::is_launch_at_login_enabled();
        win_platform::set_launch_at_login_enabled(next);
        update_tray_tooltip_and_menu(app);
        show_toast(app, if next { "已开启开机自启" } else { "已关闭开机自启" });
    } else if id == "check_update" {
        show_bar(app, false);
        trigger_update_check(app, false);
    } else if id == "quit" {
        app.exit(0);
    }
}

// MARK: - 图片与剪贴板工具

fn encode_dynamic_image_png(img: &image::DynamicImage) -> Option<Vec<u8>> {
    let mut buf = Vec::new();
    img.write_to(&mut Cursor::new(&mut buf), ImageFormat::Png)
        .ok()?;
    Some(buf)
}

fn data_url_to_png_bytes(data_url: &str) -> Option<Vec<u8>> {
    let comma = data_url.find(',')?;
    if !data_url[..comma].starts_with("data:image/") {
        return None;
    }
    let raw = base64::engine::general_purpose::STANDARD
        .decode(&data_url[comma + 1..])
        .ok()?;
    let img = image::load_from_memory(&raw).ok()?;
    encode_dynamic_image_png(&img)
}

fn file_path_to_png_bytes(path: &Path) -> Option<Vec<u8>> {
    let raw = fs::read(path).ok()?;
    let img = image::load_from_memory(&raw).ok()?;
    encode_dynamic_image_png(&img)
}

fn read_clipboard_image_png() -> Option<Vec<u8>> {
    let mut cb = arboard::Clipboard::new().ok()?;
    let img = cb.get_image().ok()?;
    let rgba = image::RgbaImage::from_raw(img.width as u32, img.height as u32, img.bytes.into_owned())?;
    encode_dynamic_image_png(&image::DynamicImage::ImageRgba8(rgba))
}

fn write_clipboard_image_png(png_bytes: &[u8]) -> bool {
    let Ok(img) = image::load_from_memory(png_bytes) else {
        return false;
    };
    let rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();
    let Ok(mut cb) = arboard::Clipboard::new() else {
        return false;
    };
    cb.set_image(arboard::ImageData {
        width: w as usize,
        height: h as usize,
        bytes: Cow::Owned(rgba.into_raw()),
    })
    .is_ok()
}

// MARK: - Tauri IPC Commands

#[tauri::command]
fn get_state(app: AppHandle) -> StatePayload {
    let state = app.state::<AppState>();
    let snapshot = state.store.lock().unwrap().get_snapshot(Utc::now());
    let displays = get_display_metrics(&app)
        .into_iter()
        .map(|m| m.info)
        .collect();
    StatePayload {
        snapshot,
        displays,
        launch_at_login: win_platform::is_launch_at_login_enabled(),
    }
}

#[tauri::command]
fn add_task(app: AppHandle, payload: AddTaskPayload) -> Option<task_store::TaskItem> {
    let img_bytes = payload
        .image_data_url
        .as_deref()
        .and_then(data_url_to_png_bytes);
    let item = {
        let state = app.state::<AppState>();
        let mut store = state.store.lock().unwrap();
        store.add_task(
            &payload.title,
            &payload.body,
            img_bytes.as_deref(),
            &payload.priority,
            payload.checklist,
            payload.reminder_minutes,
            payload.reminder_date.as_deref(),
            payload.reminder_repeat.as_deref(),
        )
    };
    if item.is_some() {
        broadcast_state(&app);
    }
    item
}

#[tauri::command]
fn update_task(app: AppHandle, id: String, title: String, body: String) -> bool {
    let ok = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .update_task(&id, &title, &body);
    if ok {
        broadcast_state(&app);
    }
    ok
}

#[tauri::command]
fn move_active_task(app: AppHandle, from_id: String, to_id: String) -> bool {
    let ok = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .move_active_task(&from_id, &to_id);
    if ok {
        broadcast_state(&app);
    }
    ok
}

#[tauri::command]
fn cycle_priority(app: AppHandle, id: String) -> Option<String> {
    let res = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .cycle_priority(&id);
    if res.is_some() {
        broadcast_state(&app);
    }
    res
}

#[tauri::command]
fn complete_task(app: AppHandle, id: String) -> bool {
    let ok = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .complete_task(&id);
    if ok {
        broadcast_state(&app);
        show_toast(&app, "已移入历史记录");
    }
    ok
}

#[tauri::command]
fn restore_task(app: AppHandle, id: String) -> bool {
    let ok = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .restore_task(&id);
    if ok {
        broadcast_state(&app);
        show_toast(&app, "已恢复为待办");
    }
    ok
}

#[tauri::command]
fn delete_task(app: AppHandle, id: String) -> bool {
    let ok = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .delete_task(&id);
    if ok {
        broadcast_state(&app);
        show_toast_with_undo(&app, "已删除便签", true);
        // 5 秒后若用户未撤销，则清理待删图片并刷新撤销状态
        let cleanup_app = app.clone();
        let deleted_id = id;
        thread::spawn(move || {
            thread::sleep(Duration::from_secs(5));
            let purged = {
                let state = cleanup_app.state::<AppState>();
                let mut store = state.store.lock().unwrap();
                if store
                    .pending_deleted
                    .as_ref()
                    .map(|(it, _)| it.id == deleted_id)
                    .unwrap_or(false)
                {
                    store.purge_pending_deleted();
                    true
                } else {
                    false
                }
            };
            if purged {
                broadcast_state(&cleanup_app);
            }
        });
    }
    ok
}

#[tauri::command]
fn undo_delete(app: AppHandle) -> bool {
    let ok = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .undo_delete();
    if ok {
        broadcast_state(&app);
        show_toast(&app, "已撤销删除");
    }
    ok
}

#[tauri::command]
fn clear_completed(app: AppHandle) -> usize {
    let count = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .clear_completed();
    if count > 0 {
        broadcast_state(&app);
        show_toast(&app, "已清空已完成记录");
    }
    count
}

#[tauri::command]
fn add_checklist_item(
    app: AppHandle,
    task_id: String,
    text: String,
) -> Option<task_store::ChecklistItem> {
    let created = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .add_checklist_items(&task_id, &text);
    if !created.is_empty() {
        broadcast_state(&app);
    }
    created.into_iter().next()
}

#[tauri::command]
fn update_checklist_item_text(app: AppHandle, task_id: String, step_id: String, text: String) -> bool {
    let ok = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .update_checklist_item_text(&task_id, &step_id, &text);
    if ok {
        broadcast_state(&app);
    }
    ok
}

#[tauri::command]
fn toggle_checklist_item(app: AppHandle, task_id: String, step_id: String) -> bool {
    let ok = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .toggle_checklist_item(&task_id, &step_id);
    if ok {
        broadcast_state(&app);
    }
    ok
}

#[tauri::command]
fn set_checklist_progress(app: AppHandle, task_id: String, step_id: String, progress: i32) -> bool {
    let ok = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .set_checklist_item_progress(&task_id, &step_id, progress);
    if ok {
        broadcast_state(&app);
    }
    ok
}

#[tauri::command]
fn delete_checklist_item(app: AppHandle, task_id: String, step_id: String) -> bool {
    let ok = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .delete_checklist_item(&task_id, &step_id);
    if ok {
        broadcast_state(&app);
    }
    ok
}

#[tauri::command]
fn move_checklist_item(app: AppHandle, task_id: String, from_id: String, to_id: String) -> bool {
    let ok = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .move_checklist_item(&task_id, &from_id, &to_id);
    if ok {
        broadcast_state(&app);
    }
    ok
}

#[tauri::command]
fn set_reminder_minutes(
    app: AppHandle,
    id: String,
    minutes_from_now: Option<f64>,
    repeat_rule: Option<String>,
) -> Option<String> {
    let msg = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .set_reminder_minutes(&id, minutes_from_now, repeat_rule.as_deref());
    if let Some(ref m) = msg {
        broadcast_state(&app);
        show_toast(&app, m);
    }
    msg
}

#[tauri::command]
fn set_reminder_date(
    app: AppHandle,
    id: String,
    iso_date: Option<String>,
    repeat_rule: Option<String>,
) -> Option<String> {
    let msg = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .set_reminder_date(&id, iso_date.as_deref(), repeat_rule.as_deref());
    if let Some(ref m) = msg {
        broadcast_state(&app);
        show_toast(&app, m);
    }
    msg
}

#[tauri::command]
fn snooze_reminder(app: AppHandle, id: String, minutes: f64) -> Option<String> {
    let msg = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .snooze_reminder(&id, minutes);
    if let Some(ref m) = msg {
        broadcast_state(&app);
        show_toast(&app, m);
    }
    msg
}

#[tauri::command]
fn save_template(app: AppHandle, id: String, name: String, steps: Vec<String>) -> bool {
    let ok = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .save_template(&id, &name, steps);
    if ok {
        broadcast_state(&app);
        show_toast(&app, &format!("已保存模板「{}」", name.trim()));
    }
    ok
}

#[tauri::command]
fn add_template(app: AppHandle, name: String, steps: Vec<String>) -> Option<CustomTemplate> {
    let added = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .add_template(&name, steps);
    if let Some(ref tpl) = added {
        broadcast_state(&app);
        show_toast(&app, &format!("已新增模板「{}」", tpl.name));
    }
    added
}

#[tauri::command]
fn delete_template(app: AppHandle, id: String) -> bool {
    let ok = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .delete_template(&id);
    if ok {
        broadcast_state(&app);
        show_toast(&app, "已删除模板");
    } else {
        show_toast(&app, "至少保留 1 个模板");
    }
    ok
}

#[tauri::command]
fn copy_task_markdown(app: AppHandle, id: String) -> bool {
    let md = {
        let state = app.state::<AppState>();
        let store = state.store.lock().unwrap();
        store.get_item(&id).map(format_task_markdown)
    };
    if let Some(text) = md {
        if write_clipboard_text(&text) {
            show_toast(&app, "已复制便签进度（Markdown）");
            return true;
        }
    }
    false
}

#[tauri::command]
fn copy_weekly_report(app: AppHandle) -> bool {
    let md = {
        let state = app.state::<AppState>();
        let store = state.store.lock().unwrap();
        format_weekly_report_markdown(&store.items, Utc::now())
    };
    if write_clipboard_text(&md) {
        show_toast(&app, "已复制本周周报（Markdown）");
        true
    } else {
        false
    }
}

#[tauri::command]
fn set_theme_mode(app: AppHandle, mode: String) -> String {
    let current = {
        let state = app.state::<AppState>();
        let mut store = state.store.lock().unwrap();
        store.set_theme_mode(&mode);
        store.settings.theme_mode.clone()
    };
    broadcast_state(&app);
    if let Some((_, label)) = THEME_MODES.iter().find(|(v, _)| *v == current) {
        show_toast(&app, &format!("主题已切换：{}", label));
    }
    current
}

#[tauri::command]
fn set_hotkey_preset(app: AppHandle, preset: String) -> String {
    let current = {
        let state = app.state::<AppState>();
        let mut store = state.store.lock().unwrap();
        store.set_hotkey_preset(&preset);
        store.settings.hot_key_preset.clone()
    };
    apply_global_hotkey(&app, &current);
    broadcast_state(&app);
    if let Some((_, label, _)) = HOTKEY_PRESETS.iter().find(|(v, _, _)| *v == current) {
        show_toast(&app, &format!("呼出快捷键已切换：{}", label));
    }
    current
}

#[tauri::command]
fn read_clipboard_image() -> Option<String> {
    let png = read_clipboard_image_png()?;
    Some(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(png)
    ))
}

#[tauri::command]
fn copy_task_image(app: AppHandle, task_id: String) -> bool {
    let img_path = {
        let state = app.state::<AppState>();
        let store = state.store.lock().unwrap();
        store
            .get_item(&task_id)
            .and_then(|it| store.get_image_file_path(it))
    };
    let Some(path) = img_path else {
        return false;
    };
    let Ok(bytes) = fs::read(path) else {
        return false;
    };
    if write_clipboard_image_png(&bytes) {
        show_toast(&app, "已复制图片");
        true
    } else {
        false
    }
}

#[tauri::command]
async fn pick_image(app: AppHandle, task_id: Option<String>) -> Option<serde_json::Value> {
    let chosen = rfd::FileDialog::new()
        .set_title("选择要放入便签的图片")
        .add_filter("图片文件", &["png", "jpg", "jpeg", "gif", "webp", "bmp"])
        .pick_file()?;
    let Some(png) = file_path_to_png_bytes(&chosen) else {
        show_toast(&app, "无法读取所选图片");
        return None;
    };
    if let Some(tid) = task_id {
        let ok = app
            .state::<AppState>()
            .store
            .lock()
            .unwrap()
            .attach_image_bytes(&tid, &png);
        if ok {
            broadcast_state(&app);
            show_toast(&app, "已添加图片到便签");
        }
        return Some(serde_json::json!({ "ok": ok }));
    }
    let data_url = format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(png)
    );
    Some(serde_json::json!({ "dataUrl": data_url }))
}

#[tauri::command]
fn attach_image_data_url(app: AppHandle, task_id: String, data_url: String) -> bool {
    let Some(png) = data_url_to_png_bytes(&data_url) else {
        return false;
    };
    let ok = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .attach_image_bytes(&task_id, &png);
    if ok {
        broadcast_state(&app);
        show_toast(&app, "已添加图片到便签");
    }
    ok
}

#[tauri::command]
fn attach_image_file(app: AppHandle, task_id: String, file_path: String) -> bool {
    let Some(png) = file_path_to_png_bytes(Path::new(&file_path)) else {
        return false;
    };
    let ok = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .attach_image_bytes(&task_id, &png);
    if ok {
        broadcast_state(&app);
        show_toast(&app, "已添加图片到便签");
    }
    ok
}

#[tauri::command]
fn remove_image(app: AppHandle, task_id: String) -> bool {
    let ok = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .remove_image(&task_id);
    if ok {
        broadcast_state(&app);
        show_toast(&app, "已移除便签图片");
    }
    ok
}

#[tauri::command]
fn paste_clipboard(app: AppHandle, context: String, task_id: Option<String>) -> bool {
    if let Some(png) = read_clipboard_image_png() {
        if context == "detail" {
            if let Some(tid) = task_id {
                let ok = app
                    .state::<AppState>()
                    .store
                    .lock()
                    .unwrap()
                    .attach_image_bytes(&tid, &png);
                if ok {
                    broadcast_state(&app);
                    show_toast(&app, "已添加图片到便签");
                }
                return ok;
            }
            return false;
        }
        let created = app
            .state::<AppState>()
            .store
            .lock()
            .unwrap()
            .add_task("", "", Some(&png), "normal", vec![], None, None, None)
            .is_some();
        if created {
            broadcast_state(&app);
            show_toast(&app, "已粘贴截图便签");
        }
        return created;
    }

    if context == "detail" {
        return false;
    }

    let text = arboard::Clipboard::new()
        .ok()
        .and_then(|mut cb| cb.get_text().ok())
        .map(|s| s.trim().to_string())
        .unwrap_or_default();

    if !text.is_empty() {
        let lines: Vec<&str> = text.lines().collect();
        let (title, body) = if lines.len() > 1 {
            (lines[0].trim().to_string(), lines[1..].join("\n").trim().to_string())
        } else {
            (text, String::new())
        };
        let created = app
            .state::<AppState>()
            .store
            .lock()
            .unwrap()
            .add_task(&title, &body, None, "normal", vec![], None, None, None)
            .is_some();
        if created {
            broadcast_state(&app);
            show_toast(&app, "已粘贴文字便签");
        }
        return created;
    }

    show_toast(&app, "剪贴板暂无文字或图片");
    false
}

#[tauri::command]
fn handle_dropped_file(app: AppHandle, file_path: String) -> bool {
    let p = Path::new(&file_path);
    if !p.exists() {
        return false;
    }
    let base_name = p
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_string();
    if let Some(png) = file_path_to_png_bytes(p) {
        let ok = app
            .state::<AppState>()
            .store
            .lock()
            .unwrap()
            .add_task(&base_name, "", Some(&png), "normal", vec![], None, None, None)
            .is_some();
        if ok {
            broadcast_state(&app);
            show_toast(&app, "已挂上图片便签");
        }
        return ok;
    }
    if let Ok(meta) = fs::metadata(p) {
        if meta.is_file() && meta.len() <= 512 * 1024 {
            if let Ok(text) = fs::read_to_string(p) {
                let clipped: String = text.chars().take(400).collect();
                let trimmed = clipped.trim();
                if !trimmed.is_empty() {
                    let ok = app
                        .state::<AppState>()
                        .store
                        .lock()
                        .unwrap()
                        .add_task(&base_name, trimmed, None, "normal", vec![], None, None, None)
                        .is_some();
                    if ok {
                        broadcast_state(&app);
                        show_toast(&app, "已挂上文字便签");
                    }
                    return ok;
                }
            }
        }
    }
    false
}

#[tauri::command]
fn set_pinned(app: AppHandle, pinned: bool) -> bool {
    app.state::<AppState>().store.lock().unwrap().set_pinned(pinned);
    if pinned {
        show_bar(&app, false);
        show_toast(&app, "已钉住：常驻屏幕");
    } else {
        apply_ignore_mouse(&app, false);
        show_toast(&app, "已取消钉住：移开自动隐藏");
    }
    broadcast_state(&app);
    pinned
}

#[tauri::command]
fn set_wrap_mode(app: AppHandle, wrap: bool) -> bool {
    app.state::<AppState>()
        .store
        .lock()
        .unwrap()
        .set_wrap_mode(wrap);
    if app.state::<AppState>().ui.lock().unwrap().is_bar_visible {
        sync_bar_frame(&app);
    }
    broadcast_state(&app);
    show_toast(
        &app,
        if wrap {
            "已切换：超出屏幕自动换行"
        } else {
            "已切换：单行横向滚动"
        },
    );
    wrap
}

#[tauri::command]
fn set_dock_edge(app: AppHandle, edge: String) -> String {
    let current = {
        let state = app.state::<AppState>();
        let mut store = state.store.lock().unwrap();
        store.set_dock_edge(&edge);
        store.settings.dock_edge.clone()
    };
    app.state::<AppState>().ui.lock().unwrap().hint_custom_pos = None;
    if app.state::<AppState>().ui.lock().unwrap().is_bar_visible {
        sync_bar_frame(&app);
    }
    sync_hint_visibility(&app);
    broadcast_state(&app);
    if let Some((_, _, short)) = DOCK_EDGES.iter().find(|(v, _, _)| *v == current) {
        show_toast(&app, &format!("显示位置已切换：{}", short));
    }
    current
}

#[tauri::command]
fn set_hover_edge(app: AppHandle, edge: String) -> String {
    let current = {
        let state = app.state::<AppState>();
        let mut store = state.store.lock().unwrap();
        store.set_hover_edge(&edge);
        store.settings.hover_edge.clone()
    };
    broadcast_state(&app);
    if let Some((_, label)) = HOVER_EDGES.iter().find(|(v, _)| *v == current) {
        show_toast(&app, &format!("触发边缘已切换：{}", label));
    }
    current
}

#[tauri::command]
fn set_show_desktop_hint(app: AppHandle, show: bool) -> bool {
    app.state::<AppState>()
        .store
        .lock()
        .unwrap()
        .set_show_desktop_hint(show);
    sync_hint_visibility(&app);
    broadcast_state(&app);
    show_toast(
        &app,
        if show {
            "已开启隐藏态桌面小挂件"
        } else {
            "已隐藏桌面小挂件"
        },
    );
    show
}

#[tauri::command]
fn hint_open_bar(app: AppHandle) {
    show_bar(&app, true);
}

#[tauri::command]
fn hint_drag_start(app: AppHandle) {
    let Some(win) = app.get_webview_window("hint") else {
        return;
    };
    let Ok(pos) = win.outer_position() else {
        return;
    };
    let (cx, cy) = win_platform::get_cursor_pos();
    app.state::<AppState>().ui.lock().unwrap().hint_drag_anchor = Some(HintDragAnchor {
        start_cursor_x: cx,
        start_cursor_y: cy,
        start_win_x: pos.x,
        start_win_y: pos.y,
    });
}

#[tauri::command]
fn hint_drag_move(app: AppHandle) {
    let Some(win) = app.get_webview_window("hint") else {
        return;
    };
    let Some(anchor) = app.state::<AppState>().ui.lock().unwrap().hint_drag_anchor else {
        return;
    };
    let Ok(size) = win.outer_size() else {
        return;
    };
    let (cx, cy) = win_platform::get_cursor_pos();
    let metrics = get_display_metrics(&app);
    let dm = find_display_containing_cursor(&metrics, cx, cy)
        .or_else(|| metrics.first())
        .cloned();
    let raw_x = anchor.start_win_x + (cx - anchor.start_cursor_x);
    let raw_y = anchor.start_win_y + (cy - anchor.start_cursor_y);
    let (nx, ny) = if let Some(m) = dm {
        let wa = m.phys_work_area;
        let max_x = (wa.x + wa.width - size.width as i32 - 4).max(wa.x + 4);
        let max_y = (wa.y + wa.height - size.height as i32 - 4).max(wa.y + 4);
        (raw_x.clamp(wa.x + 4, max_x), raw_y.clamp(wa.y + 4, max_y))
    } else {
        (raw_x, raw_y)
    };
    let _ = win.set_position(tauri::PhysicalPosition::new(nx, ny));
    app.state::<AppState>().ui.lock().unwrap().hint_custom_pos = Some((nx, ny));
}

#[tauri::command]
fn hint_drag_end(app: AppHandle) {
    app.state::<AppState>().ui.lock().unwrap().hint_drag_anchor = None;
}

#[tauri::command]
fn hint_context_menu(app: AppHandle) {
    let Some(win) = app.get_webview_window("hint") else {
        return;
    };
    let dock_edge = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .settings
        .dock_edge
        .clone();
    let build = (|| -> tauri::Result<Menu<tauri::Wry>> {
        let mut dock_sub = SubmenuBuilder::new(&app, "显示位置");
        for (val, label, _) in DOCK_EDGES {
            dock_sub = dock_sub.item(&CheckMenuItem::with_id(
                &app,
                format!("dock:{}", val),
                *label,
                true,
                dock_edge == *val,
                None::<&str>,
            )?);
        }
        MenuBuilder::new(&app)
            .item(&MenuItem::with_id(&app, "hint:open_bar", "打开便签栏", true, None::<&str>)?)
            .item(&MenuItem::with_id(&app, "hint:new_task", "新建便签", true, None::<&str>)?)
            .separator()
            .item(&dock_sub.build()?)
            .separator()
            .item(&MenuItem::with_id(&app, "hint:hide", "隐藏桌面小挂件", true, None::<&str>)?)
            .build()
    })();
    if let Ok(menu) = build {
        let _ = win.popup_menu(&menu);
    }
}

#[tauri::command]
fn set_panel_height(app: AppHandle, height: f64) -> i32 {
    let clamped = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .set_panel_height((height.round() as i32).clamp(MIN_PANEL_HEIGHT, MAX_PANEL_HEIGHT));
    if app.state::<AppState>().ui.lock().unwrap().is_bar_visible {
        sync_bar_frame(&app);
    }
    broadcast_state(&app);
    clamped
}

#[tauri::command]
fn select_display(app: AppHandle, id: Option<String>, name: Option<String>) -> bool {
    let display_name = name.clone();
    app.state::<AppState>()
        .store
        .lock()
        .unwrap()
        .select_display(id.clone(), name);
    show_bar(&app, false);
    broadcast_state(&app);
    show_toast(
        &app,
        &match id {
            None => "已切换：跟随鼠标所在屏幕".to_string(),
            Some(_) => format!("已指定显示器：{}", display_name.unwrap_or_else(|| "外接屏".into())),
        },
    );
    true
}

#[tauri::command]
fn set_top_hover_mode(app: AppHandle, mode: String) -> bool {
    app.state::<AppState>()
        .store
        .lock()
        .unwrap()
        .set_top_hover_mode(&mode);
    broadcast_state(&app);
    if let Some((_, label)) = TOP_HOVER_MODES.iter().find(|(v, _)| *v == mode) {
        show_toast(&app, &format!("已切换：{}", label));
    }
    true
}

#[tauri::command]
fn set_interaction_state(app: AppHandle, state: InteractionState) {
    let app_state = app.state::<AppState>();
    let (need_sync, is_active) = {
        let mut ui = app_state.ui.lock().unwrap();
        let prev = ui.interaction.clone();
        ui.interaction = state;
        let need_expand = ui.interaction.active_popover_count > 0 || ui.interaction.is_quick_adding;
        let layout_changed = prev.is_searching != ui.interaction.is_searching
            || prev.showing_history != ui.interaction.showing_history
            || prev.search_query != ui.interaction.search_query;
        let expand_changed = need_expand != ui.is_popover_expanded;
        ui.is_popover_expanded = need_expand;
        let is_wrap = app_state.store.lock().unwrap().settings.is_wrap_mode;
        (
            ui.is_bar_visible && (expand_changed || (is_wrap && layout_changed)),
            ui.interaction.is_active(),
        )
    };
    if need_sync {
        sync_bar_frame(&app);
    }
    if is_active {
        apply_ignore_mouse(&app, false);
    }
}

#[tauri::command]
fn set_interactive_rects(app: AppHandle, rects: Vec<Rect>) {
    app.state::<AppState>().ui.lock().unwrap().interactive_rects = rects;
}

#[tauri::command]
fn set_ignore_mouse(app: AppHandle, ignore: bool) {
    // 钉住模式下由 80ms 原生光标轮询结合 interactive_rects 托管鼠标穿透，防止 WS_EX_TRANSPARENT 导致无法恢复点击
    if !ignore {
        apply_ignore_mouse(&app, false);
    }
}

#[tauri::command]
fn activate_bar(app: AppHandle) {
    if let Some(bar) = app.get_webview_window("bar") {
        let _ = bar.show();
        let _ = bar.set_focus();
    }
}

#[tauri::command]
fn hide_bar_cmd(app: AppHandle, force: bool) {
    hide_bar(&app, force);
}

#[tauri::command]
fn show_toast_cmd(app: AppHandle, message: String) {
    show_toast(&app, &message);
}

// 必须使用 async command：Windows 下在同步 Tauri command 内调用 WebviewWindowBuilder::build() 会触发 WebView2 死锁导致白屏（wry#583）
#[tauri::command]
async fn open_note_window(app: AppHandle, task_id: String) -> bool {
    open_note_window_impl(&app, &task_id);
    true
}

#[tauri::command]
fn detail_set_floating(app: AppHandle, task_id: String, floating: bool) -> bool {
    let label = format!("detail-{}", task_id);
    if let Some(win) = app.get_webview_window(&label) {
        let _ = win.set_always_on_top(floating);
        return true;
    }
    false
}

#[tauri::command]
fn detail_minimize(app: AppHandle, task_id: String) {
    let label = format!("detail-{}", task_id);
    if let Some(win) = app.get_webview_window(&label) {
        let _ = win.minimize();
    }
}

#[tauri::command]
fn open_external_url(url: String) -> bool {
    let trimmed = url.trim();
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        win_platform::open_external_url(trimmed);
        return true;
    }
    false
}

#[tauri::command]
fn copy_image_data_url(app: AppHandle, data_url: String) -> bool {
    let Some(png) = data_url_to_png_bytes(&data_url) else {
        return false;
    };
    if write_clipboard_image_png(&png) {
        show_toast(&app, "已复制便签分享图，可直接粘贴发群");
        true
    } else {
        false
    }
}

// 必须使用 async command，避免在同步 IPC 回调线程创建贴纸 Webview2 窗口死锁白屏
#[tauri::command]
async fn open_sticky_note(app: AppHandle, task_id: String) -> bool {
    open_sticky_note_impl(&app, &task_id);
    true
}

#[tauri::command]
fn close_sticky_note(app: AppHandle, task_id: String) {
    let label = format!("sticker-{}", task_id);
    if let Some(win) = app.get_webview_window(&label) {
        let _ = win.close();
    }
}

#[tauri::command]
async fn export_backup(app: AppHandle) {
    export_backup_interactive(&app);
}

#[tauri::command]
async fn import_backup(app: AppHandle) {
    import_backup_interactive(&app);
}

#[tauri::command]
fn detail_close(app: AppHandle, task_id: String) {
    let label = format!("detail-{}", task_id);
    if let Some(win) = app.get_webview_window(&label) {
        let _ = win.close();
    }
}

#[tauri::command]
fn smoke_report(app: AppHandle, key: String, ok: bool, detail: String) {
    app.state::<AppState>()
        .smoke
        .lock()
        .unwrap()
        .insert(key, (ok, detail));
}

// MARK: - 后台线程：80ms 四边悬停轮询 + 穿透控制 & 5s 定时提醒

fn start_background_workers(app: AppHandle) {
    // 1. 80ms 光标轮询（零全局钩子实现四边悬停唤出、移开自动隐藏与钉住模式透明区精准穿透）
    let poll_app = app.clone();
    thread::spawn(move || loop {
        thread::sleep(Duration::from_millis(80));
        let (cx, cy) = win_platform::get_cursor_pos();
        let dm = resolve_target_display(&poll_app);
        let (lx, ly) = cursor_to_logical(cx, cy, &dm);

        let state = poll_app.state::<AppState>();
        let (is_visible, is_pinned, is_active, dock_edge, hover_edge, hover_mode, bar_bounds, rects, auto_deadline) = {
            let store = state.store.lock().unwrap();
            let ui = state.ui.lock().unwrap();
            (
                ui.is_bar_visible,
                store.settings.is_pinned,
                ui.interaction.is_active(),
                store.settings.dock_edge.clone(),
                store.settings.hover_edge.clone(),
                store.settings.top_hover_mode.clone(),
                ui.bar_logical_bounds,
                ui.interactive_rects.clone(),
                ui.auto_hide_deadline,
            )
        };

        let in_trigger = matches_hover_zone(
            lx,
            ly,
            dm.info.bounds,
            &dock_edge,
            &hover_edge,
            &hover_mode,
            cfg!(windows),
        );

        if !is_visible {
            if in_trigger {
                let resolved_edge = if hover_edge == "followDock" {
                    dock_edge.as_str()
                } else {
                    hover_edge.as_str()
                };
                let dwell = if resolved_edge == "top" {
                    Duration::from_millis(200)
                } else {
                    Duration::from_millis(140)
                };
                let should_show = {
                    let mut ui = state.ui.lock().unwrap();
                    let start = *ui.hover_enter_at.get_or_insert_with(Instant::now);
                    start.elapsed() >= dwell
                };
                if should_show {
                    let a = poll_app.clone();
                    let _ = poll_app.run_on_main_thread(move || show_bar(&a, false));
                }
            } else {
                state.ui.lock().unwrap().hover_enter_at = None;
            }
        } else if !is_pinned && !is_active {
            // 处理首次启动 3 秒自动收起
            if let Some(deadline) = auto_deadline {
                if Instant::now() >= deadline {
                    let a = poll_app.clone();
                    let _ = poll_app.run_on_main_thread(move || hide_bar(&a, false));
                    continue;
                }
            }
            let in_safe = bar_bounds.map_or(false, |b| {
                lx >= b.x - 20 && lx <= b.x + b.width + 20 && ly >= b.y - 20 && ly <= b.y + b.height + 20
            });
            if in_safe || in_trigger {
                state.ui.lock().unwrap().hover_leave_at = None;
            } else {
                let should_hide = {
                    let mut ui = state.ui.lock().unwrap();
                    let leave = *ui.hover_leave_at.get_or_insert_with(Instant::now);
                    leave.elapsed() >= Duration::from_millis(350)
                };
                if should_hide {
                    let a = poll_app.clone();
                    let _ = poll_app.run_on_main_thread(move || hide_bar(&a, false));
                }
            }
        } else if is_pinned && !is_active {
            // 钉住常驻时：光标在任意卡片/左侧菜单/拖拽条/浮层内恢复可点击，空白区自动穿透到下层窗口
            if let Some(b) = bar_bounds {
                let rel_x = lx - b.x;
                let rel_y = ly - b.y;
                let over_interactive = rects.iter().any(|r| {
                    rel_x >= r.x && rel_x <= r.x + r.width && rel_y >= r.y && rel_y <= r.y + r.height
                });
                apply_ignore_mouse(&poll_app, !over_interactive);
            }
        }
    });

    // 2. 5s 提醒定时检查线程
    let rem_app = app.clone();
    thread::spawn(move || loop {
        thread::sleep(Duration::from_secs(5));
        let triggered = {
            let state = rem_app.state::<AppState>();
            let mut store = state.store.lock().unwrap();
            store.check_reminders(Utc::now())
        };
        if !triggered.is_empty() {
            let a = rem_app.clone();
            let _ = rem_app.run_on_main_thread(move || {
                show_bar(&a, false);
                send_bar_command(&a, "play-reminder-sound", serde_json::Value::Null);
            });
            for (_item, summary) in triggered {
                let _ = rem_app
                    .notification()
                    .builder()
                    .title("ClipLine 临时任务提醒")
                    .body(summary)
                    .show();
            }
        }
        broadcast_state(&rem_app);
    });

    // 3. 启动 4 秒后静默检查一次 GitHub Release 更新
    let upd_app = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(4));
        trigger_update_check(&upd_app, true);
    });
}

fn resolve_storage_dir() -> PathBuf {
    #[cfg(windows)]
    if let Ok(appdata) = std::env::var("APPDATA") {
        return PathBuf::from(appdata).join("ClipLine");
    }
    std::env::temp_dir().join("ClipLine")
}

// MARK: - Windows 真机 GUI + WebView2 自动冒烟自检（仅当设置 CLIPLINE_SMOKE_OUT 时启用）

fn wait_smoke_report(
    app: &AppHandle,
    win: &WebviewWindow,
    key: &str,
    js_probe: &str,
    timeout: Duration,
) -> (bool, String) {
    app.state::<AppState>().smoke.lock().unwrap().remove(key);
    let start = Instant::now();
    while start.elapsed() < timeout {
        let _ = win.eval(js_probe);
        thread::sleep(Duration::from_millis(320));
        if let Some(res) = app.state::<AppState>().smoke.lock().unwrap().get(key).cloned() {
            return res;
        }
    }
    (false, format!("等待 {} DOM 探针回传超时", key))
}

fn run_smoke_suite(app: AppHandle, report_path: PathBuf, task_id: String, temp_dir: PathBuf) {
    let mut results: Vec<serde_json::Value> = Vec::new();
    let mut push_check = |name: &str, ok: bool, detail: String| {
        results.push(serde_json::json!({
            "name": name,
            "ok": ok,
            "detail": detail,
        }));
    };

    // 1) 初始悬停无焦点显示：校验 bar 真实可见且 hint 隐藏
    {
        let a = app.clone();
        let _ = app.run_on_main_thread(move || show_bar(&a, false));
        thread::sleep(Duration::from_millis(500));
        let bar_vis = app
            .get_webview_window("bar")
            .and_then(|w| window_hwnd(&w))
            .map(win_platform::is_window_visible)
            .unwrap_or(false);
        let hint_vis = app
            .get_webview_window("hint")
            .and_then(|w| window_hwnd(&w))
            .map(win_platform::is_window_visible)
            .unwrap_or(false);
        push_check(
            "bar_hover_show",
            bar_vis && !hint_vis,
            format!("bar_visible={}, hint_visible={}", bar_vis, hint_vis),
        );
    }

    // 2) 校验 bar WebView2 真实渲染了测试便签卡片
    if let Some(bar) = app.get_webview_window("bar") {
        let (ok, detail) = wait_smoke_report(
            &app,
            &bar,
            "bar_dom",
            r#"(() => {
              if (!window.__TAURI__?.core?.invoke) return;
              const cards = document.querySelectorAll('.card-wrap').length;
              const hasText = document.body.innerText.includes('冒烟测试便签');
              if (cards >= 1 && hasText) {
                window.__TAURI__.core.invoke('smoke_report', {
                  key: 'bar_dom',
                  ok: true,
                  detail: 'cards=' + cards + ', textMatched=true'
                });
              }
            })();"#,
            Duration::from_secs(10),
        );
        push_check("bar_dom_rendered", ok, detail);
    } else {
        push_check("bar_dom_rendered", false, "bar window missing".into());
    }

    // 3) 模拟鼠标离开自动隐藏：校验 bar 真实隐藏（捕获 tao VISIBLE 缓存 bug）且小挂件 hint 出现
    {
        let a = app.clone();
        let _ = app.run_on_main_thread(move || hide_bar(&a, false));
        thread::sleep(Duration::from_millis(500));
        let bar_vis = app
            .get_webview_window("bar")
            .and_then(|w| window_hwnd(&w))
            .map(win_platform::is_window_visible)
            .unwrap_or(true);
        let hint_vis = app
            .get_webview_window("hint")
            .and_then(|w| window_hwnd(&w))
            .map(win_platform::is_window_visible)
            .unwrap_or(false);
        push_check(
            "bar_hover_hide_and_hint_show",
            !bar_vis && hint_vis,
            format!("bar_visible={}, hint_visible={}", bar_vis, hint_vis),
        );
    }

    // 4) 校验桌面小挂件 hint WebView2 渲染正常
    if let Some(hint) = app.get_webview_window("hint") {
        let (ok, detail) = wait_smoke_report(
            &app,
            &hint,
            "hint_dom",
            r#"(() => {
              if (!window.__TAURI__?.core?.invoke) return;
              const text = (document.body.innerText || '').trim();
              if (document.body.children.length > 0 && text.includes('1')) {
                window.__TAURI__.core.invoke('smoke_report', {
                  key: 'hint_dom',
                  ok: true,
                  detail: 'badge=' + text
                });
              }
            })();"#,
            Duration::from_secs(6),
        );
        push_check("hint_dom_rendered", ok, detail);
    } else {
        push_check("hint_dom_rendered", false, "hint window missing".into());
    }

    // 5) 再次悬停唤出 bar：校验 bar 出现且 hint 彻底隐藏
    {
        let a = app.clone();
        let _ = app.run_on_main_thread(move || show_bar(&a, false));
        thread::sleep(Duration::from_millis(500));
        let bar_vis = app
            .get_webview_window("bar")
            .and_then(|w| window_hwnd(&w))
            .map(win_platform::is_window_visible)
            .unwrap_or(false);
        let hint_vis = app
            .get_webview_window("hint")
            .and_then(|w| window_hwnd(&w))
            .map(win_platform::is_window_visible)
            .unwrap_or(true);
        push_check(
            "bar_reshow_hides_hint",
            bar_vis && !hint_vis,
            format!("bar_visible={}, hint_visible={}", bar_vis, hint_vis),
        );
    }

    // 6) 通过真实前端 IPC 点击路径打开独立详情窗（捕获 wry#583 同步命令建窗死锁白屏）
    let detail_label = format!("detail-{}", task_id);
    if let Some(bar) = app.get_webview_window("bar") {
        let trigger_js = format!("window.clipline && window.clipline.openNoteWindow('{}');", task_id);
        let _ = bar.eval(&trigger_js);
    }
    let mut detail_win = None;
    let wait_start = Instant::now();
    while wait_start.elapsed() < Duration::from_secs(10) {
        if let Some(w) = app.get_webview_window(&detail_label) {
            if window_hwnd(&w).map(win_platform::is_window_visible).unwrap_or(false) {
                detail_win = Some(w);
                break;
            }
        }
        thread::sleep(Duration::from_millis(250));
    }

    if let Some(dwin) = detail_win {
        let (ok, detail) = wait_smoke_report(
            &app,
            &dwin,
            "detail_dom",
            r#"(() => {
              if (!window.__TAURI__?.core?.invoke) return;
              const titleEl = document.getElementById('detailTitle');
              const steps = document.querySelectorAll('.checklist-step').length;
              const links = document.querySelectorAll('.link-pill').length;
              const footerBtns = Array.from(document.querySelectorAll('.detail-footer button'));
              const maxBtnH = footerBtns.reduce((m, b) => Math.max(m, Math.round(b.getBoundingClientRect().height)), 0);
              const bg = getComputedStyle(document.body).backgroundColor;
              if (titleEl && titleEl.value === '冒烟测试便签' && steps === 4) {
                const ok = links >= 1 && maxBtnH > 0 && maxBtnH <= 38 && bg !== 'rgb(255, 255, 255)';
                window.__TAURI__.core.invoke('smoke_report', {
                  key: 'detail_dom',
                  ok,
                  detail: 'title=' + titleEl.value + ', steps=' + steps + ', links=' + links + ', maxBtnH=' + maxBtnH + ', bg=' + bg
                });
              }
            })();"#,
            Duration::from_secs(10),
        );
        push_check("detail_open_and_dom", ok, detail);

        // 7) 通过详情窗前端 IPC 打开「撕下贴桌面」贴纸窗，校验渲染完整且不越界裁切
        let sticker_label = format!("sticker-{}", task_id);
        let _ = dwin.eval(&format!(
            "window.clipline && window.clipline.openStickyNote('{}');",
            task_id
        ));
        let mut sticker_win = None;
        let sw_start = Instant::now();
        while sw_start.elapsed() < Duration::from_secs(10) {
            if let Some(w) = app.get_webview_window(&sticker_label) {
                if window_hwnd(&w).map(win_platform::is_window_visible).unwrap_or(false) {
                    sticker_win = Some(w);
                    break;
                }
            }
            thread::sleep(Duration::from_millis(250));
        }
        if let Some(swin) = sticker_win {
            let dm = resolve_target_display(&app);
            let bounds_ok = match (swin.outer_position(), swin.outer_size()) {
                (Ok(pos), Ok(size)) => {
                    let b = dm.phys_bounds;
                    let in_x = pos.x >= b.x - 4 && pos.x + size.width as i32 <= b.x + b.width + 4;
                    let in_y = pos.y >= b.y - 4 && pos.y + size.height as i32 <= b.y + b.height + 4;
                    (in_x && in_y, format!("pos=({},{}), size={}x{}, screen={}x{}", pos.x, pos.y, size.width, size.height, b.width, b.height))
                }
                _ => (false, "failed to read sticker bounds".into()),
            };
            push_check("sticker_bounds_on_screen", bounds_ok.0, bounds_ok.1);

            let (s_ok, s_detail) = wait_smoke_report(
                &app,
                &swin,
                "sticker_dom",
                r#"(() => {
                  if (!window.__TAURI__?.core?.invoke) return;
                  const title = (document.querySelector('.sticker-title')?.textContent || '').trim();
                  const steps = document.querySelectorAll('.card-check-row').length;
                  if (title.includes('冒烟测试便签') && steps === 4) {
                    window.__TAURI__.core.invoke('smoke_report', {
                      key: 'sticker_dom',
                      ok: true,
                      detail: 'title=' + title + ', steps=' + steps
                    });
                  }
                })();"#,
                Duration::from_secs(10),
            );
            push_check("sticker_open_and_dom", s_ok, s_detail);
        } else {
            push_check("sticker_open_and_dom", false, "sticker window did not open/become visible".into());
        }
    } else {
        push_check("detail_open_and_dom", false, "detail window did not open/become visible (possible wry#583 deadlock)".into());
    }

    // 若外部 CI 提供了截屏握手文件，保持三窗同框等待 PowerShell 截屏完成
    if let Ok(ready_file) = std::env::var("CLIPLINE_SMOKE_READY_FILE") {
        let _ = fs::write(&ready_file, "ready");
        if let Ok(done_file) = std::env::var("CLIPLINE_SMOKE_DONE_FILE") {
            let wait_shot = Instant::now();
            while wait_shot.elapsed() < Duration::from_secs(8) {
                if Path::new(&done_file).exists() {
                    break;
                }
                thread::sleep(Duration::from_millis(150));
            }
        } else {
            thread::sleep(Duration::from_secs(2));
        }
    }

    let all_passed = results.iter().all(|r| r["ok"].as_bool() == Some(true));
    let report = serde_json::json!({
        "allPassed": all_passed,
        "checks": results,
    });
    if let Some(parent) = report_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let _ = fs::write(&report_path, serde_json::to_string_pretty(&report).unwrap_or_default());
    let _ = fs::remove_dir_all(&temp_dir);
    app.exit(if all_passed { 0 } else { 1 });
}

fn main() {
    let smoke_out = std::env::var("CLIPLINE_SMOKE_OUT").ok().filter(|s| !s.trim().is_empty());
    let is_smoke = smoke_out.is_some();

    if !is_smoke && !win_platform::acquire_single_instance_lock() {
        return;
    }

    let storage_dir = if is_smoke {
        std::env::temp_dir().join(format!("ClipLine-smoke-{}", std::process::id()))
    } else {
        resolve_storage_dir()
    };
    let smoke_temp_dir = storage_dir.clone();
    let app_state = AppState {
        store: Mutex::new(TaskStore::new(storage_dir)),
        ui: Mutex::new(UiRuntime::default()),
        tray: Mutex::new(None),
        updater: UpdateManager::default(),
        smoke: Mutex::new(std::collections::HashMap::new()),
    };

    tauri::Builder::default()
        .manage(app_state)
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        let a = app.clone();
                        let _ = app.run_on_main_thread(move || toggle_bar_from_hotkey(&a));
                    }
                })
                .build(),
        )
        .register_uri_scheme_protocol("clipimg", |ctx, request| {
            let file_name = request.uri().path().trim_start_matches('/');
            if file_name.is_empty()
                || file_name.contains('/')
                || file_name.contains('\\')
                || file_name.contains("..")
            {
                return tauri::http::Response::builder()
                    .status(400)
                    .body(Vec::new())
                    .unwrap();
            }
            let img_path = {
                let state = ctx.app_handle().state::<AppState>();
                let store = state.store.lock().unwrap();
                store.images_directory.join(file_name)
            };
            match fs::read(&img_path) {
                Ok(bytes) => tauri::http::Response::builder()
                    .status(200)
                    .header("Content-Type", "image/png")
                    .header("Cache-Control", "no-store")
                    .body(bytes)
                    .unwrap(),
                Err(_) => tauri::http::Response::builder()
                    .status(404)
                    .body(Vec::new())
                    .unwrap(),
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_state,
            add_task,
            update_task,
            move_active_task,
            cycle_priority,
            complete_task,
            restore_task,
            delete_task,
            undo_delete,
            clear_completed,
            add_checklist_item,
            update_checklist_item_text,
            toggle_checklist_item,
            set_checklist_progress,
            delete_checklist_item,
            move_checklist_item,
            set_reminder_minutes,
            set_reminder_date,
            snooze_reminder,
            save_template,
            add_template,
            delete_template,
            copy_task_markdown,
            copy_weekly_report,
            set_theme_mode,
            set_hotkey_preset,
            read_clipboard_image,
            copy_task_image,
            pick_image,
            attach_image_data_url,
            attach_image_file,
            remove_image,
            paste_clipboard,
            handle_dropped_file,
            set_pinned,
            set_wrap_mode,
            set_dock_edge,
            set_hover_edge,
            set_show_desktop_hint,
            hint_open_bar,
            hint_drag_start,
            hint_drag_move,
            hint_drag_end,
            hint_context_menu,
            set_panel_height,
            select_display,
            set_top_hover_mode,
            set_interaction_state,
            set_interactive_rects,
            set_ignore_mouse,
            activate_bar,
            hide_bar_cmd,
            show_toast_cmd,
            open_note_window,
            open_sticky_note,
            close_sticky_note,
            open_external_url,
            copy_image_data_url,
            export_backup,
            import_backup,
            detail_set_floating,
            detail_minimize,
            detail_close,
            smoke_report,
        ])
        .on_menu_event(|app, event| {
            handle_menu_event(app, event.id().as_ref());
        })
        .setup(move |app| {
            let handle = app.handle().clone();

            // 创建主悬浮便签栏窗口（透明无边框置顶，支持四边停靠）
            let dm = resolve_target_display(&handle);
            let initial = compute_shown_bar_logical_bounds(&handle, &dm);
            let bar = WebviewWindowBuilder::new(&handle, "bar", WebviewUrl::App("bar.html".into()))
                .title("ClipLine")
                .inner_size(initial.width as f64, initial.height as f64)
                .decorations(false)
                .transparent(true)
                .shadow(false)
                .resizable(false)
                .skip_taskbar(true)
                .always_on_top(true)
                .visible(false)
                .disable_drag_drop_handler()
                .build()?;

            if let Some(hwnd) = window_hwnd(&bar) {
                win_platform::set_window_tool_style(hwnd);
            }

            // 预创建隐藏态桌面小挂件窗口，避免后续在同步命令或托盘菜单事件中动态创建触发 WebView2 死锁
            let _ = ensure_hint_window(&handle);

            // 创建系统托盘图标与右键菜单
            let tray_icon = TauriImage::from_bytes(TRAY_ICON_PNG)?;
            let tray_menu = build_tray_menu(&handle)?;
            let tray = TrayIconBuilder::with_id(TRAY_ID)
                .icon(tray_icon)
                .menu(&tray_menu)
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let a = tray.app_handle().clone();
                        let vis = a.state::<AppState>().ui.lock().unwrap().is_bar_visible;
                        if vis {
                            hide_bar(&a, true);
                        } else {
                            show_bar(&a, true);
                        }
                    }
                })
                .build(app)?;
            *handle.state::<AppState>().tray.lock().unwrap() = Some(tray);
            update_tray_tooltip_and_menu(&handle);

            // 按持久化配置注册全局呼出快捷键
            let initial_hotkey = handle
                .state::<AppState>()
                .store
                .lock()
                .unwrap()
                .settings
                .hot_key_preset
                .clone();
            apply_global_hotkey(&handle, &initial_hotkey);

            if let Some(out_path) = smoke_out.clone() {
                // 冒烟测试模式：写入一条含正文链接与 4 个子步骤的演示便签，启动全链路自检线程
                let seeded_id = {
                    let state = handle.state::<AppState>();
                    let mut store = state.store.lock().unwrap();
                    store.set_pinned(false);
                    store.set_show_desktop_hint(true);
                    let steps = ["设计评审", "开发", "联调", "代码评审"]
                        .iter()
                        .map(|t| RawChecklistItem {
                            id: None,
                            text: Some((*t).to_string()),
                            is_done: Some(false),
                            progress: Some(0.0),
                        })
                        .collect();
                    store
                        .add_task(
                            "冒烟测试便签",
                            "校验正文与外链 https://example.com/demo",
                            None,
                            "medium",
                            steps,
                            None,
                            None,
                            None,
                        )
                        .map(|it| it.id)
                        .unwrap_or_default()
                };
                broadcast_state(&handle);
                let h = handle.clone();
                let td = smoke_temp_dir.clone();
                thread::spawn(move || run_smoke_suite(h, PathBuf::from(out_path), seeded_id, td));
                return Ok(());
            }

            // 首次启动展示 3 秒后自动隐藏（若未钉住）
            show_bar(&handle, false);
            if !handle.state::<AppState>().store.lock().unwrap().settings.is_pinned {
                handle.state::<AppState>().ui.lock().unwrap().auto_hide_deadline =
                    Some(Instant::now() + Duration::from_secs(3));
            }
            broadcast_state(&handle);
            start_background_workers(handle);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("启动 ClipLine 失败")
        .run(|_app, event| {
            // 关闭所有独立详情窗后保持驻留系统托盘，仅在主动调用 app.exit(0) 时退出
            if let tauri::RunEvent::ExitRequested { api, code, .. } = event {
                if code.is_none() {
                    api.prevent_exit();
                }
            }
        });
}

#[cfg(test)]
mod windows_guardrails {
    /// 防止在同步 #[tauri::command] 内建窗或开原生文件弹窗导致 Windows WebView2 死锁白屏（wry#583）
    #[test]
    fn test_window_and_dialog_commands_must_be_async() {
        let src = include_str!("main.rs");
        let prod_src = src.split("#[cfg(test)]").next().unwrap_or(src);
        let dangerous = [
            "open_note_window_impl",
            "open_sticky_note_impl",
            "WebviewWindowBuilder::new",
            "rfd::FileDialog",
            "export_backup_interactive",
            "import_backup_interactive",
        ];
        let mut rest = prod_src;
        while let Some(pos) = rest.find("\n#[tauri::command]\n") {
            rest = &rest[pos + "\n#[tauri::command]\n".len()..];
            let trimmed = rest.trim_start();
            // 仅截取到当前顶层函数结束符 `\n}`，避免末条命令误扫到后续 main() 源码
            let fn_end = trimmed.find("\n}\n").map(|i| i + 2).unwrap_or(trimmed.len());
            let block = &trimmed[..fn_end];
            let first_line = block.lines().next().unwrap_or("");
            for pat in dangerous {
                if block.contains(pat) {
                    assert!(
                        first_line.trim_start().starts_with("async fn "),
                        "Tauri 命令 `{}` 调用了 `{}`，必须声明为 `async fn` 避免 Windows WebView2 死锁！",
                        first_line,
                        pat
                    );
                }
            }
        }
    }

    /// 防止仅调 tao bar.hide()/win.hide() 而遗漏 Win32 SW_HIDE 导致悬停唤出后无法隐藏
    #[test]
    fn test_hide_bar_and_hint_use_native_sw_hide() {
        let src = include_str!("main.rs");
        for fn_sig in ["fn hide_bar(", "fn sync_hint_visibility("] {
            let start = src.find(fn_sig).expect(fn_sig);
            let end = src[start + fn_sig.len()..]
                .find("\nfn ")
                .map(|i| start + fn_sig.len() + i)
                .unwrap_or(src.len());
            let body = &src[start..end];
            assert!(
                body.contains("win_platform::hide_window("),
                "{} 必须调用 win_platform::hide_window 以绕过 tao VISIBLE 缓存",
                fn_sig
            );
        }
    }

    /// 确保隐藏态桌面小挂件窗口在 setup 阶段预创建，避免运行期在同步事件中动态建窗
    #[test]
    fn test_hint_window_precreated_in_setup() {
        let src = include_str!("main.rs");
        let setup_start = src.find(".setup(move |app|").expect("setup hook");
        assert!(
            src[setup_start..].contains("ensure_hint_window(&handle)"),
            "必须在 setup 钩子内预创建 hint 窗口"
        );
    }
}
