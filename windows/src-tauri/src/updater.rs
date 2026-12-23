// 基于 GitHub Releases 的 Windows 便携单文件一键更新器（支持静默检查、系统代理、PE 校验、原地替换并重启）
use crate::win_platform::{self, DialogChoice};
use serde::Deserialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const LATEST_RELEASE_API: &str = "https://api.github.com/repos/shicraft/clipLine/releases/latest";
pub const RELEASES_PAGE_URL: &str = "https://github.com/shicraft/clipLine/releases";

#[derive(Debug, Clone, Deserialize)]
pub struct ReleaseAsset {
    pub name: String,
    pub browser_download_url: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GithubRelease {
    pub tag_name: String,
    pub html_url: Option<String>,
    pub body: Option<String>,
    #[serde(default)]
    pub assets: Vec<ReleaseAsset>,
}

pub fn parse_version(raw: &str) -> Vec<u32> {
    let cleaned = raw
        .trim()
        .trim_start_matches(['v', 'V'])
        .split('-')
        .next()
        .unwrap_or("");
    let parts: Vec<u32> = cleaned
        .split('.')
        .filter(|s| !s.is_empty())
        .map(|s| s.parse::<u32>().unwrap_or(0))
        .collect();
    if parts.is_empty() {
        vec![0]
    } else {
        parts
    }
}

pub fn is_version_newer(latest: &str, current: &str) -> bool {
    let a = parse_version(latest);
    let b = parse_version(current);
    let len = a.len().max(b.len());
    for i in 0..len {
        let av = *a.get(i).unwrap_or(&0);
        let bv = *b.get(i).unwrap_or(&0);
        if av != bv {
            return av > bv;
        }
    }
    false
}

pub fn pick_windows_asset(assets: &[ReleaseAsset]) -> Option<ReleaseAsset> {
    assets
        .iter()
        .find(|a| {
            let lower = a.name.to_lowercase();
            lower.ends_with(".exe") && lower.contains("win")
        })
        .cloned()
}

pub fn is_valid_pe_bytes(bytes: &[u8]) -> bool {
    bytes.len() >= 2 && bytes[0] == 0x4d && bytes[1] == 0x5a
}

/// 提取并清洗 GitHub Release 更新说明（优先仅截取「更新内容」小节，过滤下载模板与 Markdown 符号）
pub fn format_release_notes(raw_body: Option<&str>, max_chars: usize) -> String {
    let normalized = raw_body
        .unwrap_or("")
        .replace("\r\n", "\n")
        .replace('\r', "\n");
    let normalized = normalized.trim();
    if normalized.is_empty() {
        return String::new();
    }

    let all_lines: Vec<&str> = normalized.lines().collect();
    let mut section_lines: Vec<&str> = Vec::new();
    let mut capturing = false;
    for &line in &all_lines {
        let trimmed = line.trim();
        if trimmed.starts_with('#') {
            let heading = trimmed.trim_start_matches('#').trim().to_lowercase();
            if capturing {
                break;
            }
            if heading.contains("更新内容")
                || heading.contains("更新日志")
                || heading.contains("what's new")
                || heading.contains("changelog")
            {
                capturing = true;
                continue;
            }
        } else if capturing {
            section_lines.push(line);
        }
    }

    let target = if capturing {
        section_lines.as_slice()
    } else {
        all_lines.as_slice()
    };

    let mut cleaned: Vec<String> = Vec::new();
    for &raw_line in target {
        let mut line = raw_line.trim().to_string();
        if line.is_empty() {
            if cleaned.last().map(|s| !s.is_empty()).unwrap_or(false) {
                cleaned.push(String::new());
            }
            continue;
        }
        if line.starts_with('#') {
            line = line.trim_start_matches('#').trim().to_string();
        } else if let Some(rest) = line.strip_prefix("- ").or_else(|| line.strip_prefix("* ")) {
            line = format!("• {}", rest.trim());
        } else if let Some(rest) = line.strip_prefix("> ") {
            line = rest.trim().to_string();
        }
        line = line.replace("**", "").replace('`', "");
        if !line.is_empty() {
            cleaned.push(line);
        }
    }
    while cleaned.last().map(|s| s.is_empty()).unwrap_or(false) {
        cleaned.pop();
    }

    let joined = cleaned.join("\n");
    let count = joined.chars().count();
    if count > max_chars {
        format!("{}...", joined.chars().take(max_chars).collect::<String>())
    } else {
        joined
    }
}

#[cfg(windows)]
fn escape_batch_path(path: &Path) -> String {
    path.to_string_lossy().replace('%', "%%")
}

#[cfg(windows)]
fn spawn_replace_and_relaunch(staged_exe: &Path, target_exe: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let script_path = std::env::temp_dir().join(format!("clipline-update-{}.cmd", ts));
    let safe_staged = escape_batch_path(staged_exe);
    let safe_target = escape_batch_path(target_exe);
    let content = [
        "@echo off",
        "chcp 65001 >nul",
        "setlocal",
        &format!("set \"STAGED={}\"", safe_staged),
        &format!("set \"TARGET={}\"", safe_target),
        "set /a RETRY=0",
        ":waitloop",
        "timeout /t 1 /nobreak >nul",
        "move /Y \"%STAGED%\" \"%TARGET%\" >nul 2>&1",
        "if not errorlevel 1 goto launch",
        "set /a RETRY+=1",
        "if %RETRY% LSS 30 goto waitloop",
        "exit /b 1",
        ":launch",
        "start \"\" \"%TARGET%\"",
        "del \"%~f0\" >nul 2>&1",
    ]
    .join("\r\n")
        + "\r\n";

    fs::write(&script_path, content).map_err(|e| format!("写入更新脚本失败：{}", e))?;
    Command::new("cmd.exe")
        .args(["/c", &script_path.to_string_lossy()])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("启动更新脚本失败：{}", e))?;
    Ok(())
}

#[cfg(not(windows))]
fn spawn_replace_and_relaunch(_staged: &Path, _target: &Path) -> Result<(), String> {
    Err("仅支持 Windows 平台".into())
}

#[derive(Default)]
struct UpdaterInner {
    is_checking: bool,
    is_updating: bool,
    status_text: Option<String>,
}

#[derive(Clone, Default)]
pub struct UpdateManager {
    inner: Arc<Mutex<UpdaterInner>>,
}

impl UpdateManager {
    pub fn get_status_text(&self) -> Option<String> {
        self.inner.lock().ok()?.status_text.clone()
    }

    pub fn check_for_updates<FToast, FStatus, FExit>(
        &self,
        current_version: String,
        silent: bool,
        on_toast: FToast,
        on_status: FStatus,
        on_exit: FExit,
    ) where
        FToast: Fn(String) + Send + Sync + 'static,
        FStatus: Fn() + Send + Sync + 'static,
        FExit: Fn() + Send + Sync + 'static,
    {
        {
            let mut guard = self.inner.lock().unwrap();
            if guard.is_checking || guard.is_updating {
                if !silent {
                    on_toast("正在检查或下载更新，请稍候...".into());
                }
                return;
            }
            guard.is_checking = true;
            if !silent {
                guard.status_text = Some("正在检查更新...".into());
            }
        }
        if !silent {
            on_status();
            on_toast("正在检查更新...".into());
        }

        let inner = self.inner.clone();
        thread::spawn(move || {
            let ua = format!("ClipLine/{}", current_version);
            let mut resp: Option<(u32, Vec<u8>)> = None;
            let mut last_err: Option<String> = None;

            for attempt in 0..2 {
                match win_platform::http_get_bytes(
                    LATEST_RELEASE_API,
                    &ua,
                    Some("application/vnd.github+json"),
                    15_000,
                ) {
                    Ok(r) => {
                        resp = Some(r);
                        last_err = None;
                        break;
                    }
                    Err(e) => {
                        last_err = Some(e);
                        if attempt == 0 {
                            thread::sleep(Duration::from_millis(600));
                        }
                    }
                }
            }

            let result: Result<GithubRelease, String> = match resp {
                Some((status, body)) if (200..300).contains(&status) => {
                    serde_json::from_slice::<GithubRelease>(&body)
                        .map_err(|_| "解析 GitHub 版本信息失败".into())
                }
                Some((status, _)) => Err(format!("GitHub 接口返回异常状态码（{}）", status)),
                None => Err(last_err.unwrap_or_else(|| "网络异常".into())),
            };

            match result {
                Err(msg) => {
                    {
                        let mut g = inner.lock().unwrap();
                        g.is_checking = false;
                        g.status_text = None;
                    }
                    on_status();
                    if !silent {
                        let open = win_platform::show_warning_open_or_close(
                            "检查更新失败",
                            &format!(
                                "无法连接 GitHub 获取最新版本：{}\n你也可以直接打开浏览器手动查看。",
                                msg
                            ),
                        );
                        if open {
                            win_platform::open_external_url(RELEASES_PAGE_URL);
                        }
                    }
                }
                Ok(release) => {
                    if !is_version_newer(&release.tag_name, &current_version) {
                        {
                            let mut g = inner.lock().unwrap();
                            g.is_checking = false;
                            g.status_text = None;
                        }
                        on_status();
                        if !silent {
                            win_platform::show_info_ok(
                                "当前已是最新版本",
                                &format!("ClipLine v{} 已是最新版本，无需更新。", current_version),
                            );
                        }
                        return;
                    }

                    let page_url = release
                        .html_url
                        .clone()
                        .unwrap_or_else(|| RELEASES_PAGE_URL.to_string());
                    let asset = pick_windows_asset(&release.assets);
                    let notes = format_release_notes(release.body.as_deref(), 800);
                    let notes_block = if notes.is_empty() {
                        "本次更新包含体验优化与问题修复。".to_string()
                    } else {
                        notes
                    };
                    let detail = format!(
                        "当前版本：v{} → 最新版本：{}\n\n本次更新内容：\n{}",
                        current_version, release.tag_name, notes_block
                    );

                    {
                        let mut g = inner.lock().unwrap();
                        g.is_checking = false;
                        g.status_text = None;
                    }
                    on_status();

                    match win_platform::show_update_prompt(
                        &format!("发现新版本 {}", release.tag_name),
                        &detail,
                    ) {
                        DialogChoice::Primary => {
                            let Some(asset) = asset else {
                                win_platform::open_external_url(&page_url);
                                return;
                            };
                            download_and_install(
                                &inner,
                                &current_version,
                                &asset,
                                &release.tag_name,
                                &page_url,
                                &on_toast,
                                &on_status,
                                &on_exit,
                            );
                        }
                        DialogChoice::Secondary => {
                            win_platform::open_external_url(&page_url);
                        }
                        DialogChoice::Cancel => {}
                    }
                }
            }
        });
    }
}

#[allow(clippy::too_many_arguments)]
fn download_and_install<FToast, FStatus, FExit>(
    inner: &Arc<Mutex<UpdaterInner>>,
    current_version: &str,
    asset: &ReleaseAsset,
    tag_name: &str,
    page_url: &str,
    on_toast: &FToast,
    on_status: &FStatus,
    on_exit: &FExit,
) where
    FToast: Fn(String),
    FStatus: Fn(),
    FExit: Fn(),
{
    if !asset
        .browser_download_url
        .to_lowercase()
        .starts_with("https://")
    {
        if win_platform::show_warning_open_or_close(
            "更新地址无效",
            "未获取到有效的 HTTPS 安装包地址。",
        ) {
            win_platform::open_external_url(page_url);
        }
        return;
    }

    let Ok(target_exe) = std::env::current_exe() else {
        win_platform::open_external_url(page_url);
        return;
    };
    let target_dir = target_exe
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."));

    // 校验当前目录写权限
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let staged_exe = target_dir.join(format!("ClipLine-update-{}.tmp.exe", ts));
    if fs::write(&staged_exe, b"").is_err() {
        if win_platform::show_warning_open_or_close(
            "当前目录无写入权限",
            &format!(
                "无法直接覆盖 {}，请手动下载替换。",
                target_exe.display()
            ),
        ) {
            win_platform::open_external_url(page_url);
        }
        return;
    }
    let _ = fs::remove_file(&staged_exe);

    {
        let mut g = inner.lock().unwrap();
        g.is_updating = true;
        g.status_text = Some(format!("正在下载更新 {}...", tag_name));
    }
    on_status();
    on_toast(format!("正在下载 {}...", tag_name));

    let ua = format!("ClipLine/{}", current_version);
    let download_res = win_platform::http_get_bytes(&asset.browser_download_url, &ua, None, 180_000)
        .and_then(|(status, bytes)| {
            if !(200..300).contains(&status) {
                return Err(format!("下载失败（HTTP {}）", status));
            }
            // Tauri 轻量化 exe 约 3~8 MB，校验 > 512 KB 且具有有效 MZ PE 魔数
            if bytes.len() < 512 * 1024 || !is_valid_pe_bytes(&bytes) {
                return Err("安装包校验失败（非有效 Windows 可执行文件）".into());
            }
            fs::write(&staged_exe, &bytes).map_err(|e| format!("写入更新包失败：{}", e))?;
            spawn_replace_and_relaunch(&staged_exe, &target_exe)?;
            Ok(())
        });

    match download_res {
        Ok(()) => {
            on_toast("更新已就绪，正在重启...".into());
            on_exit();
        }
        Err(err) => {
            let _ = fs::remove_file(&staged_exe);
            {
                let mut g = inner.lock().unwrap();
                g.is_updating = false;
                g.status_text = None;
            }
            on_status();
            if win_platform::show_warning_open_or_close(
                "自动更新失败",
                &format!("{}\n可手动下载最新便携版。", err),
            ) {
                win_platform::open_external_url(page_url);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_semver_and_asset_matching() {
        assert!(is_version_newer("v1.0.5", "1.0.4"));
        assert!(!is_version_newer("v1.0.4", "1.0.4"));
        assert!(!is_version_newer("1.0.3", "1.0.4"));
        let assets = vec![
            ReleaseAsset {
                name: "ClipLine-v1.0.5-macos-arm64.zip".into(),
                browser_download_url: "https://example.com/mac.zip".into(),
            },
            ReleaseAsset {
                name: "ClipLine-1.0.5-win-x64.exe".into(),
                browser_download_url: "https://example.com/win.exe".into(),
            },
        ];
        let picked = pick_windows_asset(&assets).unwrap();
        assert_eq!(picked.name, "ClipLine-1.0.5-win-x64.exe");
        assert!(is_valid_pe_bytes(b"MZ\x90\x00"));
        assert!(!is_valid_pe_bytes(b"<html>error</html>"));

        let body = "## ClipLine v1.0.5\n\n### 更新内容\n- **Windows 体积缩小 93%**：切换 `Tauri 2` 后仅 4.5MB\n- 弹窗展示本次更新说明\n\n### 下载说明\n- 下载 exe 即可";
        let notes = format_release_notes(Some(body), 800);
        assert!(notes.contains("• Windows 体积缩小 93%：切换 Tauri 2 后仅 4.5MB"));
        assert!(notes.contains("• 弹窗展示本次更新说明"));
        assert!(!notes.contains("下载说明"));
    }
}
