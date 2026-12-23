use chrono::{DateTime, Local, Utc};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use uuid::Uuid;

// 面板高度边界与默认值（与 macOS 版保持一致）
pub const MIN_PANEL_HEIGHT: i32 = 196;
pub const MAX_PANEL_HEIGHT: i32 = 460;
pub const DEFAULT_PANEL_HEIGHT: i32 = 204;

pub const DOCK_EDGES: &[(&str, &str, &str)] = &[
    ("top", "顶部（默认）", "顶部"),
    ("bottom", "底部", "底部"),
    ("left", "左侧", "左侧"),
    ("right", "右侧", "右侧"),
];

pub const HOVER_EDGES: &[(&str, &str)] = &[
    ("followDock", "跟随显示位置（默认）"),
    ("top", "屏幕顶边"),
    ("bottom", "屏幕底边"),
    ("left", "屏幕左边"),
    ("right", "屏幕右边"),
];

pub const TOP_HOVER_MODES: &[(&str, &str)] = &[
    ("safeCenter", "居中触发（避开关闭按钮，推荐）"),
    ("full", "整边触发（顶边自动避开关闭按钮）"),
    ("leftHalf", "前半区触发（左半/上半）"),
    ("rightHalf", "后半区触发（右半/下半）"),
    ("disabled", "关闭悬停（仅 Ctrl+Alt+N / 小挂件唤出）"),
];

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayInfo {
    pub id: String,
    pub name: String,
    pub is_primary: bool,
    pub width: i32,
    pub height: i32,
    pub bounds: Rect,
    pub work_area: Rect,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChecklistItem {
    #[serde(default = "new_uuid")]
    pub id: String,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub progress: i32,
    #[serde(default)]
    pub is_done: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RawChecklistItem {
    pub id: Option<String>,
    pub text: Option<String>,
    pub progress: Option<f64>,
    pub is_done: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskItem {
    pub id: String,
    pub title: String,
    pub body: String,
    pub image_file_name: Option<String>,
    pub priority: String,
    pub checklist: Vec<ChecklistItem>,
    pub sort_order: f64,
    pub created_at: String,
    pub completed_at: Option<String>,
    pub reminder_at: Option<String>,
    pub reminder_fired: bool,
    pub tilt_angle: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawTaskItem {
    id: Option<String>,
    title: Option<String>,
    body: Option<String>,
    image_file_name: Option<String>,
    priority: Option<String>,
    checklist: Option<Vec<RawChecklistItem>>,
    sort_order: Option<f64>,
    created_at: Option<String>,
    completed_at: Option<String>,
    reminder_at: Option<String>,
    reminder_fired: Option<bool>,
    tilt_angle: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnrichedTaskItem {
    #[serde(flatten)]
    pub base: TaskItem,
    pub is_completed: bool,
    pub image_path: Option<String>,
    pub created_time_text: Option<String>,
    pub created_full_time_text: Option<String>,
    pub completed_time_text: Option<String>,
    pub completed_full_time_text: Option<String>,
    pub reminder_exact_time_text: Option<String>,
    pub reminder_text: Option<String>,
    pub is_reminder_due: bool,
    pub checklist_progress_ratio: Option<f64>,
    pub checklist_progress_percent: Option<i32>,
    pub checklist_progress_text: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default)]
    pub is_pinned: bool,
    #[serde(default)]
    pub is_wrap_mode: bool,
    #[serde(default = "default_dock_edge")]
    pub dock_edge: String,
    #[serde(default = "default_hover_edge")]
    pub hover_edge: String,
    #[serde(default = "default_top_hover_mode")]
    pub top_hover_mode: String,
    #[serde(default = "default_true")]
    pub show_desktop_hint: bool,
    #[serde(default)]
    pub preferred_display_id: Option<String>,
    #[serde(default)]
    pub preferred_display_name: Option<String>,
    #[serde(default = "default_panel_height")]
    pub panel_height: i32,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            is_pinned: false,
            is_wrap_mode: false,
            dock_edge: default_dock_edge(),
            hover_edge: default_hover_edge(),
            top_hover_mode: default_top_hover_mode(),
            show_desktop_hint: true,
            preferred_display_id: None,
            preferred_display_name: None,
            panel_height: DEFAULT_PANEL_HEIGHT,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotSettings {
    #[serde(flatten)]
    pub base: AppSettings,
    pub card_height: i32,
    pub card_width: i32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub items: Vec<EnrichedTaskItem>,
    pub all_active_count: usize,
    pub all_completed_count: usize,
    pub settings: SnapshotSettings,
    pub now: String,
}

#[derive(Debug, Clone, Default)]
pub struct ViewContext {
    pub is_searching: bool,
    pub showing_history: bool,
    pub search_query: String,
}

fn new_uuid() -> String {
    Uuid::new_v4().to_string()
}

fn default_dock_edge() -> String {
    "top".to_string()
}

fn default_hover_edge() -> String {
    "followDock".to_string()
}

fn default_top_hover_mode() -> String {
    "safeCenter".to_string()
}

fn default_true() -> bool {
    true
}

fn default_panel_height() -> i32 {
    DEFAULT_PANEL_HEIGHT
}

pub fn is_valid_priority(p: &str) -> bool {
    matches!(p, "normal" | "medium" | "urgent")
}

pub fn next_priority(p: &str) -> &'static str {
    match p {
        "normal" => "medium",
        "medium" => "urgent",
        "urgent" => "normal",
        _ => "medium",
    }
}

pub fn compute_tilt_angle(id: &str) -> f64 {
    let seed: u32 = id.encode_utf16().map(|u| u as u32).sum();
    let bucket = (seed % 7) as i32 - 3;
    (bucket as f64) * 0.52
}

pub fn parse_iso_datetime(raw: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(raw)
        .ok()
        .map(|dt| dt.with_timezone(&Utc))
}

pub fn format_short_time(raw: Option<&str>) -> Option<String> {
    let dt = parse_iso_datetime(raw?)?.with_timezone(&Local);
    Some(dt.format("%m-%d %H:%M:%S").to_string())
}

pub fn format_full_time(raw: Option<&str>) -> Option<String> {
    let dt = parse_iso_datetime(raw?)?.with_timezone(&Local);
    Some(dt.format("%Y-%m-%d %H:%M:%S").to_string())
}

pub fn format_reminder_exact_time(raw: Option<&str>) -> Option<String> {
    let dt = parse_iso_datetime(raw?)?.with_timezone(&Local);
    Some(dt.format("%m-%d %H:%M").to_string())
}

pub fn normalize_checklist_item(raw: RawChecklistItem) -> ChecklistItem {
    let id = raw
        .id
        .filter(|s| !s.is_empty())
        .unwrap_or_else(new_uuid);
    let text = raw.text.unwrap_or_default();
    let progress = match raw.progress {
        Some(v) if v.is_finite() => v.round().clamp(0.0, 100.0) as i32,
        _ => {
            if raw.is_done.unwrap_or(false) {
                100
            } else {
                0
            }
        }
    };
    ChecklistItem {
        id,
        text,
        progress,
        is_done: progress >= 100,
    }
}

fn normalize_task_item(raw: RawTaskItem) -> TaskItem {
    let id = raw
        .id
        .filter(|s| !s.is_empty())
        .unwrap_or_else(new_uuid);
    let created_dt = raw
        .created_at
        .as_deref()
        .and_then(parse_iso_datetime)
        .unwrap_or_else(Utc::now);
    let created_at = created_dt.to_rfc3339();
    let created_epoch = created_dt.timestamp_millis() as f64 / 1000.0;
    let priority = raw
        .priority
        .filter(|p| is_valid_priority(p))
        .unwrap_or_else(|| "normal".to_string());
    let checklist = raw
        .checklist
        .unwrap_or_default()
        .into_iter()
        .map(normalize_checklist_item)
        .collect();
    let sort_order = match raw.sort_order {
        Some(v) if v.is_finite() => v,
        _ => -created_epoch,
    };
    let completed_at = raw
        .completed_at
        .as_deref()
        .and_then(parse_iso_datetime)
        .map(|d| d.to_rfc3339());
    let reminder_at = raw
        .reminder_at
        .as_deref()
        .and_then(parse_iso_datetime)
        .map(|d| d.to_rfc3339());
    let tilt_angle = match raw.tilt_angle {
        Some(v) if v.is_finite() => v,
        _ => compute_tilt_angle(&id),
    };

    TaskItem {
        id,
        title: raw.title.unwrap_or_default(),
        body: raw.body.unwrap_or_default(),
        image_file_name: raw.image_file_name.filter(|s| !s.is_empty()),
        priority,
        checklist,
        sort_order,
        created_at,
        completed_at,
        reminder_at,
        reminder_fired: raw.reminder_fired.unwrap_or(false),
        tilt_angle,
    }
}

pub fn get_checklist_progress(item: &TaskItem) -> (Option<f64>, Option<i32>, Option<String>) {
    if item.checklist.is_empty() {
        return (None, None, None);
    }
    let total: i32 = item.checklist.iter().map(|s| s.progress).sum();
    let ratio = (total as f64) / ((item.checklist.len() as f64) * 100.0);
    let percent = (ratio * 100.0).round() as i32;
    let done_count = item.checklist.iter().filter(|s| s.is_done).count();
    let text = format!("{}/{} · {}%", done_count, item.checklist.len(), percent);
    (Some(ratio), Some(percent), Some(text))
}

pub fn task_matches_query(item: &TaskItem, query: &str) -> bool {
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return true;
    }
    if item.title.to_lowercase().contains(&q) || item.body.to_lowercase().contains(&q) {
        return true;
    }
    item.checklist
        .iter()
        .any(|s| s.text.to_lowercase().contains(&q))
}

pub fn is_task_reminder_due(item: &TaskItem, now: DateTime<Utc>) -> bool {
    if item.completed_at.is_some() {
        return false;
    }
    match item.reminder_at.as_deref().and_then(parse_iso_datetime) {
        Some(dt) => dt.timestamp_millis() <= now.timestamp_millis(),
        None => false,
    }
}

pub fn get_reminder_text(item: &TaskItem, now: DateTime<Utc>) -> Option<String> {
    if item.completed_at.is_some() {
        return None;
    }
    let dt = parse_iso_datetime(item.reminder_at.as_deref()?)?;
    let remaining = (dt.timestamp_millis() - now.timestamp_millis()) / 1000;
    if remaining <= 0 {
        return Some("已到期".to_string());
    }
    let minutes = (remaining + 59) / 60;
    if minutes < 60 {
        return Some(format!("剩 {} 分", minutes));
    }
    let hours = minutes / 60;
    if hours < 24 {
        let rem_min = minutes % 60;
        return Some(if rem_min == 0 {
            format!("剩 {} 小时", hours)
        } else {
            format!("剩 {}h{}m", hours, rem_min)
        });
    }
    let days = hours / 24;
    let rem_hours = hours % 24;
    Some(if rem_hours == 0 {
        format!("剩 {}天", days)
    } else {
        format!("剩 {}天{}h", days, rem_hours)
    })
}

pub fn get_notification_summary(item: &TaskItem) -> String {
    if !item.title.is_empty() {
        return item.title.clone();
    }
    if !item.body.is_empty() {
        return item.body.clone();
    }
    if let Some(first) = item.checklist.first() {
        if !first.text.is_empty() {
            return first.text.clone();
        }
    }
    "有一张待处理的图片便签已到期".to_string()
}

pub fn parse_checklist_lines(raw_text: &str) -> Vec<String> {
    raw_text
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .split('\n')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

pub fn resolve_preferred_display_index(
    preferred_id: Option<&str>,
    preferred_name: Option<&str>,
    displays: &[DisplayInfo],
) -> Option<usize> {
    let pid = preferred_id?;
    if let Some(idx) = displays.iter().position(|d| d.id == pid) {
        return Some(idx);
    }
    if let Some(pname) = preferred_name {
        if let Some(idx) = displays.iter().position(|d| d.name == pname) {
            return Some(idx);
        }
    }
    None
}

/// 评估光标是否命中四边悬停热区（Windows 顶边自动避开浏览器右上角 165px 关闭按钮区）
pub fn matches_hover_zone(
    mouse_x: i32,
    mouse_y: i32,
    screen_bounds: Rect,
    dock_edge: &str,
    hover_edge: &str,
    mode: &str,
    is_windows: bool,
) -> bool {
    if mode == "disabled" {
        return false;
    }
    let edge = if hover_edge == "followDock" {
        dock_edge
    } else {
        hover_edge
    };
    let threshold = 4;
    let progress = match edge {
        "top" => {
            if mouse_x < screen_bounds.x
                || mouse_x > screen_bounds.x + screen_bounds.width
                || mouse_y > screen_bounds.y + threshold
            {
                return false;
            }
            if is_windows && mouse_x >= screen_bounds.x + screen_bounds.width - 165 {
                return false;
            }
            (mouse_x - screen_bounds.x) as f64 / (screen_bounds.width.max(1) as f64)
        }
        "bottom" => {
            if mouse_x < screen_bounds.x
                || mouse_x > screen_bounds.x + screen_bounds.width
                || mouse_y < screen_bounds.y + screen_bounds.height - threshold
            {
                return false;
            }
            (mouse_x - screen_bounds.x) as f64 / (screen_bounds.width.max(1) as f64)
        }
        "left" => {
            if mouse_y < screen_bounds.y
                || mouse_y > screen_bounds.y + screen_bounds.height
                || mouse_x > screen_bounds.x + threshold
            {
                return false;
            }
            (mouse_y - screen_bounds.y) as f64 / (screen_bounds.height.max(1) as f64)
        }
        "right" => {
            if mouse_y < screen_bounds.y
                || mouse_y > screen_bounds.y + screen_bounds.height
                || mouse_x < screen_bounds.x + screen_bounds.width - threshold
            {
                return false;
            }
            (mouse_y - screen_bounds.y) as f64 / (screen_bounds.height.max(1) as f64)
        }
        _ => return false,
    };

    match mode {
        "safeCenter" => (0.18..=0.80).contains(&progress),
        "full" => true,
        "leftHalf" => progress < 0.5,
        "rightHalf" => progress >= 0.5,
        _ => false,
    }
}

fn atomic_write_file(file_path: &Path, content: &[u8]) -> std::io::Result<()> {
    let file_name = file_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("data");
    let temp_path = file_path.with_file_name(format!(
        "{}.{}.{}.tmp",
        file_name,
        std::process::id(),
        Utc::now().timestamp_nanos_opt().unwrap_or(0)
    ));
    fs::write(&temp_path, content)?;
    // Windows 上 rename 覆盖已有目标前需先确保替换成功，失败时回退覆盖写
    if fs::rename(&temp_path, file_path).is_err() {
        let _ = fs::remove_file(file_path);
        if fs::rename(&temp_path, file_path).is_err() {
            let _ = fs::remove_file(&temp_path);
            fs::write(file_path, content)?;
        }
    }
    Ok(())
}

pub struct TaskStore {
    #[allow(dead_code)]
    pub storage_directory: PathBuf,
    pub tasks_file_path: PathBuf,
    pub settings_file_path: PathBuf,
    pub images_directory: PathBuf,
    pub items: Vec<TaskItem>,
    pub settings: AppSettings,
}

impl TaskStore {
    pub fn new(storage_directory: PathBuf) -> Self {
        let tasks_file_path = storage_directory.join("tasks.json");
        let settings_file_path = storage_directory.join("settings.json");
        let images_directory = storage_directory.join("images");
        let _ = fs::create_dir_all(&images_directory);

        let mut store = Self {
            storage_directory,
            tasks_file_path,
            settings_file_path,
            images_directory,
            items: Vec::new(),
            settings: AppSettings::default(),
        };
        store.load_settings();
        store.load_tasks();
        store
    }

    pub fn get_item(&self, id: &str) -> Option<&TaskItem> {
        self.items.iter().find(|it| it.id == id)
    }

    pub fn get_active_items(&self, search_query: &str) -> Vec<&TaskItem> {
        let mut list: Vec<&TaskItem> = self
            .items
            .iter()
            .filter(|it| it.completed_at.is_none() && task_matches_query(it, search_query))
            .collect();
        list.sort_by(|a, b| a.sort_order.total_cmp(&b.sort_order));
        list
    }

    pub fn get_completed_items(&self, search_query: &str) -> Vec<&TaskItem> {
        let mut list: Vec<&TaskItem> = self
            .items
            .iter()
            .filter(|it| it.completed_at.is_some() && task_matches_query(it, search_query))
            .collect();
        list.sort_by(|a, b| {
            let ta = a
                .completed_at
                .as_deref()
                .or(Some(a.created_at.as_str()))
                .and_then(parse_iso_datetime)
                .map(|d| d.timestamp_millis())
                .unwrap_or(0);
            let tb = b
                .completed_at
                .as_deref()
                .or(Some(b.created_at.as_str()))
                .and_then(parse_iso_datetime)
                .map(|d| d.timestamp_millis())
                .unwrap_or(0);
            tb.cmp(&ta)
        });
        list
    }

    pub fn get_all_active_count(&self) -> usize {
        self.items.iter().filter(|it| it.completed_at.is_none()).count()
    }

    pub fn get_all_completed_count(&self) -> usize {
        self.items.iter().filter(|it| it.completed_at.is_some()).count()
    }

    pub fn get_image_file_path(&self, item: &TaskItem) -> Option<PathBuf> {
        let fname = item.image_file_name.as_deref()?;
        let full = self.images_directory.join(fname);
        if full.exists() {
            Some(full)
        } else {
            None
        }
    }

    pub fn get_image_url(&self, item: &TaskItem) -> Option<String> {
        let fname = item.image_file_name.as_deref()?;
        if self.images_directory.join(fname).exists() {
            Some(format!("http://clipimg.localhost/{}", fname))
        } else {
            None
        }
    }

    pub fn get_snapshot(&self, now: DateTime<Utc>) -> Snapshot {
        let items = self
            .items
            .iter()
            .map(|item| {
                let (ratio, percent, text) = get_checklist_progress(item);
                EnrichedTaskItem {
                    base: item.clone(),
                    is_completed: item.completed_at.is_some(),
                    image_path: self.get_image_url(item),
                    created_time_text: format_short_time(Some(&item.created_at)),
                    created_full_time_text: format_full_time(Some(&item.created_at)),
                    completed_time_text: format_short_time(item.completed_at.as_deref()),
                    completed_full_time_text: format_full_time(item.completed_at.as_deref()),
                    reminder_exact_time_text: format_reminder_exact_time(item.reminder_at.as_deref()),
                    reminder_text: get_reminder_text(item, now),
                    is_reminder_due: is_task_reminder_due(item, now),
                    checklist_progress_ratio: ratio,
                    checklist_progress_percent: percent,
                    checklist_progress_text: text,
                }
            })
            .collect();

        let card_height = 154.max(self.settings.panel_height - 36);
        let card_width = 310.min(((card_height as f64) * 1.08).round() as i32);

        Snapshot {
            items,
            all_active_count: self.get_all_active_count(),
            all_completed_count: self.get_all_completed_count(),
            settings: SnapshotSettings {
                base: self.settings.clone(),
                card_height,
                card_width,
            },
            now: now.to_rfc3339(),
        }
    }

    // MARK: - 偏好设置

    pub fn set_pinned(&mut self, pinned: bool) {
        self.settings.is_pinned = pinned;
        self.save_settings();
    }

    pub fn set_wrap_mode(&mut self, wrap: bool) {
        self.settings.is_wrap_mode = wrap;
        self.save_settings();
    }

    pub fn set_dock_edge(&mut self, edge: &str) {
        if DOCK_EDGES.iter().any(|(v, _, _)| *v == edge) {
            self.settings.dock_edge = edge.to_string();
            self.save_settings();
        }
    }

    pub fn set_hover_edge(&mut self, edge: &str) {
        if HOVER_EDGES.iter().any(|(v, _)| *v == edge) {
            self.settings.hover_edge = edge.to_string();
            self.save_settings();
        }
    }

    pub fn set_show_desktop_hint(&mut self, show: bool) {
        self.settings.show_desktop_hint = show;
        self.save_settings();
    }

    pub fn set_top_hover_mode(&mut self, mode: &str) {
        if TOP_HOVER_MODES.iter().any(|(v, _)| *v == mode) {
            self.settings.top_hover_mode = mode.to_string();
            self.save_settings();
        }
    }

    pub fn select_display(&mut self, id: Option<String>, name: Option<String>) {
        match id {
            Some(v) => {
                self.settings.preferred_display_id = Some(v);
                self.settings.preferred_display_name =
                    Some(name.unwrap_or_else(|| "外接屏".to_string()));
            }
            None => {
                self.settings.preferred_display_id = None;
                self.settings.preferred_display_name = None;
            }
        }
        self.save_settings();
    }

    pub fn set_panel_height(&mut self, height: i32) -> i32 {
        let clamped = height.clamp(MIN_PANEL_HEIGHT, MAX_PANEL_HEIGHT);
        if clamped != self.settings.panel_height {
            self.settings.panel_height = clamped;
            self.save_settings();
        }
        clamped
    }

    pub fn wrap_columns(&self, available_width: i32) -> i32 {
        let card_height = 154.max(self.settings.panel_height - 36);
        let card_width = 310.min(((card_height as f64) * 1.08).round() as i32);
        let spacing = 14;
        1.max((available_width + spacing) / (card_width + spacing))
    }

    pub fn effective_panel_height(
        &self,
        screen_width: i32,
        max_visible_height: i32,
        ctx: &ViewContext,
    ) -> i32 {
        if !self.settings.is_wrap_mode {
            return self.settings.panel_height;
        }
        let card_height = 154.max(self.settings.panel_height - 36);
        let card_width = 310.min(((card_height as f64) * 1.08).round() as i32);
        let menu_width = if ctx.is_searching { 132 } else { 96 };
        let available_width = card_width.max(screen_width - 16 - menu_width - 14 - 18);
        let cols = self.wrap_columns(available_width) as usize;
        let list_len = if ctx.showing_history {
            self.get_completed_items(&ctx.search_query).len()
        } else {
            self.get_active_items(&ctx.search_query).len()
        };
        let displayed = 1.max(list_len);
        let rows = (displayed + cols - 1) / cols;
        if rows <= 1 {
            return self.settings.panel_height;
        }
        let row_height = card_height + 10;
        let row_spacing = 12;
        let needed = (rows as i32) * row_height + ((rows as i32) - 1) * row_spacing + 26;
        let cap = self
            .settings
            .panel_height
            .max(((max_visible_height as f64) * 0.78).floor() as i32);
        needed.min(cap)
    }

    pub fn effective_panel_size(
        &self,
        screen_width: i32,
        max_visible_height: i32,
        ctx: &ViewContext,
    ) -> (i32, i32) {
        let is_vertical =
            self.settings.dock_edge == "left" || self.settings.dock_edge == "right";
        if is_vertical {
            let card_height = 154.max(self.settings.panel_height - 36);
            let card_width = 310.min(((card_height as f64) * 1.08).round() as i32);
            let base_w = 230.max(card_width + 34);
            if !self.settings.is_wrap_mode {
                return (base_w, max_visible_height);
            }
            let menu_h = if ctx.is_searching { 120 } else { 94 };
            let avail_h = (card_height + 10).max(max_visible_height - menu_h - 36);
            let rows_per_col = 1.max((avail_h + 12) / (card_height + 22)) as usize;
            let list_len = if ctx.showing_history {
                self.get_completed_items(&ctx.search_query).len()
            } else {
                self.get_active_items(&ctx.search_query).len()
            };
            let cols = (1.max(list_len) + rows_per_col - 1) / rows_per_col;
            if cols <= 1 {
                return (base_w, max_visible_height);
            }
            let needed_w = (cols as i32) * card_width + ((cols as i32) - 1) * 14 + 34;
            let cap_w = base_w.max(((screen_width as f64) * 0.72).floor() as i32);
            return (needed_w.min(cap_w), max_visible_height);
        }
        let h = self.effective_panel_height(screen_width, max_visible_height, ctx);
        (screen_width, h)
    }

    // MARK: - 任务增删改查

    #[allow(clippy::too_many_arguments)]
    pub fn add_task(
        &mut self,
        title: &str,
        body: &str,
        image_bytes: Option<&[u8]>,
        priority: &str,
        checklist: Vec<RawChecklistItem>,
        reminder_minutes: Option<f64>,
        reminder_date: Option<&str>,
    ) -> Option<TaskItem> {
        let clean_title = title.trim().to_string();
        let clean_body = body.trim().to_string();
        let normalized_checklist: Vec<ChecklistItem> = checklist
            .into_iter()
            .map(normalize_checklist_item)
            .collect();
        let has_img = image_bytes.map(|b| !b.is_empty()).unwrap_or(false);

        if clean_title.is_empty()
            && clean_body.is_empty()
            && !has_img
            && normalized_checklist.is_empty()
        {
            return None;
        }

        let id = new_uuid();
        let image_file_name = image_bytes
            .filter(|b| !b.is_empty())
            .and_then(|bytes| self.save_image_bytes(bytes, &id));

        let reminder_at = if let Some(date_str) = reminder_date {
            parse_iso_datetime(date_str).map(|d| d.to_rfc3339())
        } else if let Some(mins) = reminder_minutes {
            if mins > 0.0 {
                Some((Utc::now() + chrono::Duration::milliseconds((mins * 60_000.0) as i64)).to_rfc3339())
            } else {
                None
            }
        } else {
            None
        };

        let max_order = self
            .items
            .iter()
            .filter(|it| it.completed_at.is_none())
            .map(|it| it.sort_order)
            .fold(0.0_f64, f64::max);

        let item = TaskItem {
            tilt_angle: compute_tilt_angle(&id),
            id,
            title: clean_title,
            body: clean_body,
            image_file_name,
            priority: if is_valid_priority(priority) {
                priority.to_string()
            } else {
                "normal".to_string()
            },
            checklist: normalized_checklist,
            sort_order: max_order + 1.0,
            created_at: Utc::now().to_rfc3339(),
            completed_at: None,
            reminder_at,
            reminder_fired: false,
        };

        self.items.push(item.clone());
        self.save_tasks();
        Some(item)
    }

    pub fn update_task(&mut self, id: &str, title: &str, body: &str) -> bool {
        if let Some(it) = self.items.iter_mut().find(|it| it.id == id) {
            it.title = title.trim().to_string();
            it.body = body.trim().to_string();
            self.save_tasks();
            true
        } else {
            false
        }
    }

    pub fn move_active_task(&mut self, from_id: &str, to_id: &str) -> bool {
        if from_id.is_empty() || to_id.is_empty() || from_id == to_id {
            return false;
        }
        let mut ordered_ids: Vec<String> = self
            .get_active_items("")
            .into_iter()
            .map(|it| it.id.clone())
            .collect();
        let Some(from_idx) = ordered_ids.iter().position(|x| x == from_id) else {
            return false;
        };
        let Some(to_idx) = ordered_ids.iter().position(|x| x == to_id) else {
            return false;
        };
        let moved = ordered_ids.remove(from_idx);
        ordered_ids.insert(to_idx, moved);

        for (offset, entry_id) in ordered_ids.iter().enumerate() {
            if let Some(it) = self.items.iter_mut().find(|x| &x.id == entry_id) {
                it.sort_order = offset as f64;
            }
        }
        self.save_tasks();
        true
    }

    // MARK: - 子步骤清单（支持多行批量新增与拖拽排序）

    pub fn add_checklist_items(&mut self, task_id: &str, raw_text: &str) -> Vec<ChecklistItem> {
        let lines = parse_checklist_lines(raw_text);
        if lines.is_empty() {
            return Vec::new();
        }
        let Some(it) = self.items.iter_mut().find(|x| x.id == task_id) else {
            return Vec::new();
        };
        let created: Vec<ChecklistItem> = lines
            .into_iter()
            .map(|text| ChecklistItem {
                id: new_uuid(),
                text,
                progress: 0,
                is_done: false,
            })
            .collect();
        it.checklist.extend(created.clone());
        self.save_tasks();
        created
    }

    pub fn toggle_checklist_item(&mut self, task_id: &str, step_id: &str) -> bool {
        let Some(it) = self.items.iter_mut().find(|x| x.id == task_id) else {
            return false;
        };
        let Some(step) = it.checklist.iter_mut().find(|s| s.id == step_id) else {
            return false;
        };
        step.progress = if step.is_done { 0 } else { 100 };
        step.is_done = step.progress >= 100;
        self.save_tasks();
        true
    }

    pub fn set_checklist_item_progress(&mut self, task_id: &str, step_id: &str, progress: i32) -> bool {
        let Some(it) = self.items.iter_mut().find(|x| x.id == task_id) else {
            return false;
        };
        let Some(step) = it.checklist.iter_mut().find(|s| s.id == step_id) else {
            return false;
        };
        let clamped = progress.clamp(0, 100);
        step.progress = clamped;
        step.is_done = clamped >= 100;
        self.save_tasks();
        true
    }

    pub fn delete_checklist_item(&mut self, task_id: &str, step_id: &str) -> bool {
        let Some(it) = self.items.iter_mut().find(|x| x.id == task_id) else {
            return false;
        };
        it.checklist.retain(|s| s.id != step_id);
        self.save_tasks();
        true
    }

    pub fn move_checklist_item(&mut self, task_id: &str, from_id: &str, to_id: &str) -> bool {
        if from_id.is_empty() || to_id.is_empty() || from_id == to_id {
            return false;
        }
        let Some(it) = self.items.iter_mut().find(|x| x.id == task_id) else {
            return false;
        };
        let Some(from_idx) = it.checklist.iter().position(|s| s.id == from_id) else {
            return false;
        };
        let Some(to_idx) = it.checklist.iter().position(|s| s.id == to_id) else {
            return false;
        };
        let moved = it.checklist.remove(from_idx);
        it.checklist.insert(to_idx, moved);
        self.save_tasks();
        true
    }

    // MARK: - 图片、优先级与提醒

    pub fn attach_image_bytes(&mut self, id: &str, png_bytes: &[u8]) -> bool {
        if png_bytes.is_empty() {
            return false;
        }
        let Some(idx) = self.items.iter().position(|it| it.id == id) else {
            return false;
        };
        if let Some(old) = self.items[idx].image_file_name.clone() {
            self.remove_image_file(&old);
        }
        let img_id = new_uuid();
        let Some(file_name) = self.save_image_bytes(png_bytes, &img_id) else {
            return false;
        };
        self.items[idx].image_file_name = Some(file_name);
        self.save_tasks();
        true
    }

    pub fn remove_image(&mut self, id: &str) -> bool {
        let Some(idx) = self.items.iter().position(|it| it.id == id) else {
            return false;
        };
        let Some(old) = self.items[idx].image_file_name.take() else {
            return false;
        };
        self.remove_image_file(&old);
        self.save_tasks();
        true
    }

    pub fn cycle_priority(&mut self, id: &str) -> Option<String> {
        let it = self.items.iter_mut().find(|x| x.id == id)?;
        let next = next_priority(&it.priority).to_string();
        it.priority = next.clone();
        self.save_tasks();
        Some(next)
    }

    pub fn set_reminder_minutes(&mut self, id: &str, minutes: Option<f64>) -> Option<String> {
        let it = self.items.iter_mut().find(|x| x.id == id)?;
        if let Some(m) = minutes.filter(|&v| v > 0.0) {
            it.reminder_at =
                Some((Utc::now() + chrono::Duration::milliseconds((m * 60_000.0) as i64)).to_rfc3339());
            it.reminder_fired = false;
            self.save_tasks();
            let mi = m.round() as i64;
            if mi % 1440 == 0 {
                Some(format!("已设置 {} 天后提醒", mi / 1440))
            } else if mi % 60 == 0 {
                Some(format!("已设置 {} 小时后提醒", mi / 60))
            } else {
                Some(format!("已设置 {} 分钟后提醒", mi))
            }
        } else {
            it.reminder_at = None;
            it.reminder_fired = false;
            self.save_tasks();
            Some("已取消提醒".to_string())
        }
    }

    pub fn set_reminder_date(&mut self, id: &str, iso_date: Option<&str>) -> Option<String> {
        let it = self.items.iter_mut().find(|x| x.id == id)?;
        if let Some(raw) = iso_date {
            let dt = parse_iso_datetime(raw)?;
            let iso = dt.to_rfc3339();
            let label = format_reminder_exact_time(Some(&iso)).unwrap_or_default();
            it.reminder_at = Some(iso);
            it.reminder_fired = false;
            self.save_tasks();
            Some(format!("已设提醒：{}", label))
        } else {
            it.reminder_at = None;
            it.reminder_fired = false;
            self.save_tasks();
            Some("已取消提醒".to_string())
        }
    }

    pub fn complete_task(&mut self, id: &str) -> bool {
        if let Some(it) = self.items.iter_mut().find(|x| x.id == id) {
            it.completed_at = Some(Utc::now().to_rfc3339());
            self.save_tasks();
            true
        } else {
            false
        }
    }

    pub fn restore_task(&mut self, id: &str) -> bool {
        let min_order = self
            .items
            .iter()
            .filter(|it| it.completed_at.is_none())
            .map(|it| it.sort_order)
            .fold(0.0_f64, f64::min);
        if let Some(it) = self.items.iter_mut().find(|x| x.id == id) {
            it.completed_at = None;
            it.reminder_fired = false;
            it.sort_order = min_order - 1.0;
            self.save_tasks();
            true
        } else {
            false
        }
    }

    pub fn delete_task(&mut self, id: &str) -> bool {
        let Some(idx) = self.items.iter().position(|x| x.id == id) else {
            return false;
        };
        if let Some(old) = self.items[idx].image_file_name.clone() {
            self.remove_image_file(&old);
        }
        self.items.remove(idx);
        self.save_tasks();
        true
    }

    pub fn clear_completed(&mut self) -> usize {
        let to_remove: Vec<Option<String>> = self
            .items
            .iter()
            .filter(|it| it.completed_at.is_some())
            .map(|it| it.image_file_name.clone())
            .collect();
        let count = to_remove.len();
        for fname in to_remove.into_iter().flatten() {
            self.remove_image_file(&fname);
        }
        self.items.retain(|it| it.completed_at.is_none());
        self.save_tasks();
        count
    }

    pub fn check_reminders(&mut self, now: DateTime<Utc>) -> Vec<(TaskItem, String)> {
        let mut mutated = false;
        let mut triggered = Vec::new();
        for it in &mut self.items {
            if it.completed_at.is_some() || it.reminder_fired {
                continue;
            }
            if let Some(dt) = it.reminder_at.as_deref().and_then(parse_iso_datetime) {
                if dt.timestamp_millis() <= now.timestamp_millis() {
                    it.reminder_fired = true;
                    mutated = true;
                    let summary = get_notification_summary(it);
                    triggered.push((it.clone(), summary));
                }
            }
        }
        if mutated {
            self.save_tasks();
        }
        triggered
    }

    // MARK: - 持久化

    fn save_image_bytes(&self, bytes: &[u8], id: &str) -> Option<String> {
        let file_name = format!("{}.png", id);
        let path = self.images_directory.join(&file_name);
        atomic_write_file(&path, bytes).ok()?;
        Some(file_name)
    }

    fn remove_image_file(&self, file_name: &str) {
        let path = self.images_directory.join(file_name);
        let _ = fs::remove_file(path);
    }

    pub fn save_tasks(&self) {
        if let Ok(json) = serde_json::to_vec_pretty(&self.items) {
            let _ = atomic_write_file(&self.tasks_file_path, &json);
        }
    }

    pub fn load_tasks(&mut self) {
        let Ok(content) = fs::read_to_string(&self.tasks_file_path) else {
            return;
        };
        if let Ok(raw_list) = serde_json::from_str::<Vec<RawTaskItem>>(&content) {
            self.items = raw_list.into_iter().map(normalize_task_item).collect();
        }
    }

    pub fn save_settings(&self) {
        if let Ok(json) = serde_json::to_vec_pretty(&self.settings) {
            let _ = atomic_write_file(&self.settings_file_path, &json);
        }
    }

    pub fn load_settings(&mut self) {
        let Ok(content) = fs::read_to_string(&self.settings_file_path) else {
            return;
        };
        if let Ok(mut saved) = serde_json::from_str::<AppSettings>(&content) {
            if !DOCK_EDGES.iter().any(|(v, _, _)| *v == saved.dock_edge) {
                saved.dock_edge = default_dock_edge();
            }
            if !HOVER_EDGES.iter().any(|(v, _)| *v == saved.hover_edge) {
                saved.hover_edge = default_hover_edge();
            }
            if !TOP_HOVER_MODES.iter().any(|(v, _)| *v == saved.top_hover_mode) {
                saved.top_hover_mode = default_top_hover_mode();
            }
            saved.panel_height = saved.panel_height.clamp(MIN_PANEL_HEIGHT, MAX_PANEL_HEIGHT);
            self.settings = saved;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("clipline-test-{}-{}", tag, Uuid::new_v4()));
        let _ = fs::create_dir_all(&dir);
        dir
    }

    #[test]
    fn test_task_lifecycle_and_templates() {
        let dir = temp_dir("lifecycle");
        let mut store = TaskStore::new(dir.clone());
        let req_steps = vec![
            RawChecklistItem { id: None, text: Some("设计评审".into()), progress: Some(0.0), is_done: Some(false) },
            RawChecklistItem { id: None, text: Some("开发".into()), progress: Some(0.0), is_done: Some(false) },
            RawChecklistItem { id: None, text: Some("代码评审".into()), progress: Some(0.0), is_done: Some(false) },
        ];
        let task = store
            .add_task("登录改版需求", "测试正文", None, "medium", req_steps, None, None)
            .expect("should create task");
        assert_eq!(task.checklist.len(), 3);
        assert_eq!(task.priority, "medium");

        let s0 = task.checklist[0].id.clone();
        let s2 = task.checklist[2].id.clone();
        assert!(store.move_checklist_item(&task.id, &s2, &s0));
        let reloaded = TaskStore::new(dir.clone());
        assert_eq!(reloaded.get_item(&task.id).unwrap().checklist[0].text, "代码评审");

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn test_multiline_checklist_batch_add() {
        let dir = temp_dir("multiline");
        let mut store = TaskStore::new(dir.clone());
        let task = store
            .add_task("多行测试", "", None, "normal", vec![], None, None)
            .unwrap();
        let added = store.add_checklist_items(&task.id, "  接口联调 \r\n\n 灰度验证 \r 自测回归  ");
        assert_eq!(added.len(), 3);
        assert_eq!(added[0].text, "接口联调");
        assert_eq!(added[1].text, "灰度验证");
        assert_eq!(added[2].text, "自测回归");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn test_wrap_mode_and_four_edge_hover() {
        let dir = temp_dir("hover");
        let mut store = TaskStore::new(dir.clone());
        for i in 0..10 {
            store.add_task(&format!("任务 {}", i), "", None, "normal", vec![], None, None);
        }
        let ctx = ViewContext::default();
        assert_eq!(store.effective_panel_height(1280, 800, &ctx), DEFAULT_PANEL_HEIGHT);
        store.set_wrap_mode(true);
        assert!(store.effective_panel_height(1280, 800, &ctx) > DEFAULT_PANEL_HEIGHT);

        let screen = Rect { x: 0, y: 0, width: 1920, height: 1080 };
        // Windows 顶边右上角 165px 强制避开关闭按钮（即便在 full / rightHalf 模式）
        assert!(!matches_hover_zone(1900, 1, screen, "top", "followDock", "full", true));
        assert!(!matches_hover_zone(1800, 1, screen, "top", "followDock", "rightHalf", true));
        // 顶部居中区域可正常触发
        assert!(matches_hover_zone(960, 1, screen, "top", "followDock", "safeCenter", true));
        // 自由选择左侧/底部/右侧四边触发
        assert!(matches_hover_zone(1, 540, screen, "top", "left", "safeCenter", true));
        assert!(matches_hover_zone(960, 1079, screen, "bottom", "followDock", "safeCenter", true));
        assert!(matches_hover_zone(1919, 540, screen, "right", "followDock", "safeCenter", true));

        let _ = fs::remove_dir_all(dir);
    }
}
