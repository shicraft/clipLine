// Windows 原生系统能力封装（多显示器、屏幕光标、置顶不抢焦、鼠标穿透、开机自启、系统代理 HTTPS、原生弹窗与单实例锁）
// 非 Windows 平台提供轻量桩实现，以便在 macOS 上直接执行 `cargo test`
use crate::task_store::{DisplayInfo, Rect};

#[allow(dead_code)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DialogChoice {
    Primary,
    Secondary,
    Cancel,
}

#[cfg(windows)]
mod imp {
    use super::*;
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS, HWND, POINT, RECT};
    use windows_sys::Win32::Graphics::Gdi::{
        EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFOEXW,
    };
    use windows_sys::Win32::Networking::WinHttp::{
        WinHttpCloseHandle, WinHttpConnect, WinHttpCrackUrl, WinHttpGetIEProxyConfigForCurrentUser,
        WinHttpOpen, WinHttpOpenRequest, WinHttpQueryDataAvailable, WinHttpQueryHeaders,
        WinHttpReadData, WinHttpReceiveResponse, WinHttpSendRequest, WinHttpSetOption,
        WinHttpSetTimeouts, URL_COMPONENTS, WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
        WINHTTP_ACCESS_TYPE_NAMED_PROXY, WINHTTP_CURRENT_USER_IE_PROXY_CONFIG, WINHTTP_FLAG_SECURE,
        WINHTTP_OPTION_PROXY, WINHTTP_OPTION_REDIRECT_POLICY,
        WINHTTP_OPTION_REDIRECT_POLICY_ALWAYS, WINHTTP_PROXY_INFO, WINHTTP_QUERY_FLAG_NUMBER,
        WINHTTP_QUERY_STATUS_CODE,
    };
    const INTERNET_SCHEME_HTTPS: i32 = 2;
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY,
        HKEY_CURRENT_USER, KEY_READ, KEY_WRITE, REG_SZ,
    };
    use windows_sys::Win32::System::Threading::CreateMutexW;
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetCursorPos, GetWindowLongW, IsWindowVisible, MessageBoxW, SetWindowLongW, SetWindowPos,
        ShowWindow, GWL_EXSTYLE, HWND_TOPMOST, IDCANCEL, IDNO, IDYES, MB_ICONINFORMATION,
        MB_ICONWARNING, MB_OK, MB_TOPMOST, MB_YESNO, MB_YESNOCANCEL, SWP_NOACTIVATE, SWP_NOMOVE,
        SWP_NOSIZE, SWP_SHOWWINDOW, SW_HIDE, SW_SHOW, SW_SHOWNOACTIVATE, WS_EX_LAYERED,
        WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
    };

    const RUN_KEY_PATH: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
    const RUN_VALUE_NAME: &str = "ClipLine";

    fn to_wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
    }

    pub fn acquire_single_instance_lock() -> bool {
        let name = to_wide("Local\\ClipLineSingleInstanceMutex");
        unsafe {
            let handle = CreateMutexW(null(), 1, name.as_ptr());
            if handle.is_null() {
                return true;
            }
            GetLastError() != ERROR_ALREADY_EXISTS
        }
    }

    pub fn get_cursor_pos() -> (i32, i32) {
        let mut pt = POINT { x: 0, y: 0 };
        unsafe {
            let _ = GetCursorPos(&mut pt);
        }
        (pt.x, pt.y)
    }

    pub fn get_all_displays() -> Vec<DisplayInfo> {
        unsafe extern "system" fn enum_proc(
            hmon: HMONITOR,
            _hdc: HDC,
            _rect: *mut RECT,
            lparam: isize,
        ) -> i32 {
            let list = &mut *(lparam as *mut Vec<DisplayInfo>);
            let mut info: MONITORINFOEXW = std::mem::zeroed();
            info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
            if GetMonitorInfoW(hmon, &mut info.monitorInfo) != 0 {
                let is_primary = (info.monitorInfo.dwFlags & 1) != 0;
                let r = info.monitorInfo.rcMonitor;
                let wa = info.monitorInfo.rcWork;
                let width = r.right - r.left;
                let height = r.bottom - r.top;
                let idx = list.len() + 1;
                let name = format!("显示器 {}", idx);
                let suffix = if is_primary { " · 主屏" } else { "" };
                let label = format!("{} ({}×{}){}", name, width, height, suffix);
                // 使用稳定显示设备名作为 ID，保证重启后能匹配回同一块屏
                let dev_len = info
                    .szDevice
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(info.szDevice.len());
                let id = String::from_utf16_lossy(&info.szDevice[..dev_len]);
                list.push(DisplayInfo {
                    id: if id.is_empty() { format!("{}", idx) } else { id },
                    name,
                    is_primary,
                    width,
                    height,
                    bounds: Rect {
                        x: r.left,
                        y: r.top,
                        width,
                        height,
                    },
                    work_area: Rect {
                        x: wa.left,
                        y: wa.top,
                        width: wa.right - wa.left,
                        height: wa.bottom - wa.top,
                    },
                    label,
                });
            }
            1
        }

        let mut list: Vec<DisplayInfo> = Vec::new();
        unsafe {
            EnumDisplayMonitors(
                null_mut(),
                null(),
                Some(enum_proc),
                (&mut list as *mut Vec<DisplayInfo>) as isize,
            );
        }
        if list.is_empty() {
            list.push(DisplayInfo {
                id: "primary".into(),
                name: "显示器 1".into(),
                is_primary: true,
                width: 1920,
                height: 1080,
                bounds: Rect { x: 0, y: 0, width: 1920, height: 1080 },
                work_area: Rect { x: 0, y: 0, width: 1920, height: 1040 },
                label: "显示器 1 (1920×1080) · 主屏".into(),
            });
        }
        list
    }

    pub fn set_window_bounds_topmost(hwnd_raw: isize, r: Rect, show_no_activate: bool) {
        let hwnd = hwnd_raw as HWND;
        let mut flags = SWP_NOACTIVATE;
        if show_no_activate {
            flags |= SWP_SHOWWINDOW;
        }
        unsafe {
            if show_no_activate {
                ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            }
            SetWindowPos(hwnd, HWND_TOPMOST, r.x, r.y, r.width, r.height, flags);
        }
    }

    // 直接调用 Win32 SW_HIDE：悬停无焦点显示走 SW_SHOWNOACTIVATE 时，tao 内部 VISIBLE 仍为 false 会跳过 bar.hide()
    pub fn hide_window(hwnd_raw: isize) {
        let hwnd = hwnd_raw as HWND;
        unsafe {
            ShowWindow(hwnd, SW_HIDE);
        }
    }

    // 查询 Win32 原生窗口真实可见态（用于 Windows 真机冒烟测试验证显示/隐藏结果）
    pub fn is_window_visible(hwnd_raw: isize) -> bool {
        let hwnd = hwnd_raw as HWND;
        unsafe { IsWindowVisible(hwnd) != 0 }
    }

    pub fn set_window_tool_style(hwnd_raw: isize) {
        let hwnd = hwnd_raw as HWND;
        unsafe {
            let ex = GetWindowLongW(hwnd, GWL_EXSTYLE);
            SetWindowLongW(hwnd, GWL_EXSTYLE, ex | (WS_EX_TOOLWINDOW as i32));
        }
    }

    pub fn set_window_click_through(hwnd_raw: isize, ignore: bool) {
        let hwnd = hwnd_raw as HWND;
        unsafe {
            let ex = GetWindowLongW(hwnd, GWL_EXSTYLE);
            let next = if ignore {
                ex | (WS_EX_LAYERED as i32) | (WS_EX_TRANSPARENT as i32)
            } else {
                ex & !(WS_EX_TRANSPARENT as i32)
            };
            if next != ex {
                SetWindowLongW(hwnd, GWL_EXSTYLE, next);
                SetWindowPos(
                    hwnd,
                    HWND_TOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );
            }
        }
    }

    pub fn is_launch_at_login_enabled() -> bool {
        let subkey = to_wide(RUN_KEY_PATH);
        let value = to_wide(RUN_VALUE_NAME);
        unsafe {
            let mut hkey: HKEY = null_mut();
            if RegOpenKeyExW(HKEY_CURRENT_USER, subkey.as_ptr(), 0, KEY_READ, &mut hkey) != 0 {
                return false;
            }
            let mut size: u32 = 0;
            let ok = RegQueryValueExW(
                hkey,
                value.as_ptr(),
                null_mut(),
                null_mut(),
                null_mut(),
                &mut size,
            ) == 0;
            RegCloseKey(hkey);
            ok && size > 0
        }
    }

    pub fn set_launch_at_login_enabled(enabled: bool) -> bool {
        let subkey = to_wide(RUN_KEY_PATH);
        let value = to_wide(RUN_VALUE_NAME);
        unsafe {
            let mut hkey: HKEY = null_mut();
            if RegOpenKeyExW(HKEY_CURRENT_USER, subkey.as_ptr(), 0, KEY_WRITE, &mut hkey) != 0 {
                return false;
            }
            let ok = if enabled {
                if let Ok(exe) = std::env::current_exe() {
                    let cmd = format!("\"{}\"", exe.display());
                    let wide = to_wide(&cmd);
                    RegSetValueExW(
                        hkey,
                        value.as_ptr(),
                        0,
                        REG_SZ,
                        wide.as_ptr() as *const u8,
                        (wide.len() * 2) as u32,
                    ) == 0
                } else {
                    false
                }
            } else {
                let res = RegDeleteValueW(hkey, value.as_ptr());
                res == 0 || res == 2
            };
            RegCloseKey(hkey);
            ok
        }
    }

    pub fn open_external_url(url: &str) {
        let verb = to_wide("open");
        let target = to_wide(url);
        unsafe {
            ShellExecuteW(
                null_mut(),
                verb.as_ptr(),
                target.as_ptr(),
                null(),
                null(),
                SW_SHOW,
            );
        }
    }

    pub fn show_info_ok(title: &str, message: &str) {
        let t = to_wide(title);
        let m = to_wide(message);
        unsafe {
            MessageBoxW(null_mut(), m.as_ptr(), t.as_ptr(), MB_OK | MB_ICONINFORMATION | MB_TOPMOST);
        }
    }

    pub fn show_warning_open_or_close(title: &str, message: &str) -> bool {
        let t = to_wide(title);
        let m = to_wide(&format!("{}\n\n点击「是」打开下载页，点击「否」关闭。", message));
        unsafe {
            MessageBoxW(null_mut(), m.as_ptr(), t.as_ptr(), MB_YESNO | MB_ICONWARNING | MB_TOPMOST)
                == IDYES
        }
    }

    pub fn show_update_prompt(title: &str, message: &str) -> DialogChoice {
        let t = to_wide(title);
        let m = to_wide(&format!(
            "{}\n\n• 是(Y)：立即更新并重启\n• 否(N)：打开下载页\n• 取消：稍后再说",
            message
        ));
        unsafe {
            match MessageBoxW(
                null_mut(),
                m.as_ptr(),
                t.as_ptr(),
                MB_YESNOCANCEL | MB_ICONINFORMATION | MB_TOPMOST,
            ) {
                IDYES => DialogChoice::Primary,
                IDNO => DialogChoice::Secondary,
                IDCANCEL | _ => DialogChoice::Cancel,
            }
        }
    }

    /// 使用 Windows 原生 WinHttp 发起 HTTPS GET（自动继承 Windows 系统代理/Clash 代理与系统证书链，零额外依赖体积）
    pub fn http_get_bytes(url: &str, user_agent: &str, accept: Option<&str>, timeout_ms: i32) -> Result<(u32, Vec<u8>), String> {
        let url_wide = to_wide(url);
        let mut host_buf = vec![0u16; 256];
        let mut path_buf = vec![0u16; 2048];
        let mut extra_buf = vec![0u16; 1024];
        let mut comps: URL_COMPONENTS = unsafe { std::mem::zeroed() };
        comps.dwStructSize = std::mem::size_of::<URL_COMPONENTS>() as u32;
        comps.lpszHostName = host_buf.as_mut_ptr();
        comps.dwHostNameLength = host_buf.len() as u32;
        comps.lpszUrlPath = path_buf.as_mut_ptr();
        comps.dwUrlPathLength = path_buf.len() as u32;
        comps.lpszExtraInfo = extra_buf.as_mut_ptr();
        comps.dwExtraInfoLength = extra_buf.len() as u32;

        unsafe {
            if WinHttpCrackUrl(url_wide.as_ptr(), 0, 0, &mut comps) == 0 {
                return Err("解析下载地址失败".into());
            }

            let host = String::from_utf16_lossy(&host_buf[..comps.dwHostNameLength as usize]);
            let mut full_path = String::from_utf16_lossy(&path_buf[..comps.dwUrlPathLength as usize]);
            if comps.dwExtraInfoLength > 0 {
                full_path.push_str(&String::from_utf16_lossy(
                    &extra_buf[..comps.dwExtraInfoLength as usize],
                ));
            }
            if full_path.is_empty() {
                full_path.push('/');
            }

            // 读取当前 Windows 用户的系统代理配置（兼容 Clash Party / 系统手动代理）
            let mut ie_cfg: WINHTTP_CURRENT_USER_IE_PROXY_CONFIG = std::mem::zeroed();
            let mut proxy_string: Option<Vec<u16>> = None;
            let mut bypass_string: Option<Vec<u16>> = None;
            if WinHttpGetIEProxyConfigForCurrentUser(&mut ie_cfg) != 0 {
                if !ie_cfg.lpszProxy.is_null() {
                    let mut len = 0usize;
                    while *ie_cfg.lpszProxy.add(len) != 0 {
                        len += 1;
                    }
                    if len > 0 {
                        proxy_string = Some(std::slice::from_raw_parts(ie_cfg.lpszProxy, len + 1).to_vec());
                    }
                }
                if !ie_cfg.lpszProxyBypass.is_null() {
                    let mut len = 0usize;
                    while *ie_cfg.lpszProxyBypass.add(len) != 0 {
                        len += 1;
                    }
                    if len > 0 {
                        bypass_string = Some(std::slice::from_raw_parts(ie_cfg.lpszProxyBypass, len + 1).to_vec());
                    }
                }
            }

            let ua_wide = to_wide(user_agent);
            let session = WinHttpOpen(
                ua_wide.as_ptr(),
                WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                null(),
                null(),
                0,
            );
            if session.is_null() {
                return Err("初始化 Windows 网络会话失败".into());
            }

            // 显式注入系统代理（若用户开启了系统 HTTP/HTTPS 代理）
            if let Some(ref p) = proxy_string {
                let proxy_info = WINHTTP_PROXY_INFO {
                    dwAccessType: WINHTTP_ACCESS_TYPE_NAMED_PROXY,
                    lpszProxy: p.as_ptr() as *mut u16,
                    lpszProxyBypass: bypass_string
                        .as_ref()
                        .map(|b| b.as_ptr() as *mut u16)
                        .unwrap_or(null_mut()),
                };
                let _ = WinHttpSetOption(
                    session,
                    WINHTTP_OPTION_PROXY,
                    (&proxy_info as *const WINHTTP_PROXY_INFO) as *const _,
                    std::mem::size_of::<WINHTTP_PROXY_INFO>() as u32,
                );
            }

            let _ = WinHttpSetTimeouts(session, 10_000, 15_000, 15_000, timeout_ms);

            let host_w = to_wide(&host);
            let connect = WinHttpConnect(session, host_w.as_ptr(), comps.nPort, 0);
            if connect.is_null() {
                WinHttpCloseHandle(session);
                return Err("连接服务器失败".into());
            }

            let method_w = to_wide("GET");
            let path_w = to_wide(&full_path);
            let flags = if comps.nScheme == INTERNET_SCHEME_HTTPS {
                WINHTTP_FLAG_SECURE
            } else {
                0
            };
            let req = WinHttpOpenRequest(
                connect,
                method_w.as_ptr(),
                path_w.as_ptr(),
                null(),
                null(),
                null_mut(),
                flags,
            );
            if req.is_null() {
                WinHttpCloseHandle(connect);
                WinHttpCloseHandle(session);
                return Err("创建网络请求失败".into());
            }

            // 允许跨域名重定向（GitHub Release 附件会 302 跳转到 objects.githubusercontent.com）
            let redirect_policy = WINHTTP_OPTION_REDIRECT_POLICY_ALWAYS;
            let _ = WinHttpSetOption(
                req,
                WINHTTP_OPTION_REDIRECT_POLICY,
                (&redirect_policy as *const u32) as *const _,
                std::mem::size_of::<u32>() as u32,
            );

            let extra_headers = accept.map(|a| to_wide(&format!("Accept: {}\r\n", a)));
            let (hdr_ptr, hdr_len) = match &extra_headers {
                Some(w) => (w.as_ptr(), (w.len() - 1) as u32),
                None => (null(), 0),
            };

            if WinHttpSendRequest(req, hdr_ptr, hdr_len, null(), 0, 0, 0) == 0
                || WinHttpReceiveResponse(req, null_mut()) == 0
            {
                let code = GetLastError();
                WinHttpCloseHandle(req);
                WinHttpCloseHandle(connect);
                WinHttpCloseHandle(session);
                return Err(format!("网络请求失败（WinHttp 错误码 {}）", code));
            }

            let mut status: u32 = 0;
            let mut status_len = std::mem::size_of::<u32>() as u32;
            let _ = WinHttpQueryHeaders(
                req,
                WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                null(),
                (&mut status as *mut u32) as *mut _,
                &mut status_len,
                null_mut(),
            );

            let mut body = Vec::new();
            loop {
                let mut avail: u32 = 0;
                if WinHttpQueryDataAvailable(req, &mut avail) == 0 {
                    WinHttpCloseHandle(req);
                    WinHttpCloseHandle(connect);
                    WinHttpCloseHandle(session);
                    return Err("读取响应流失败".into());
                }
                if avail == 0 {
                    break;
                }
                let mut chunk = vec![0u8; avail as usize];
                let mut read: u32 = 0;
                if WinHttpReadData(req, chunk.as_mut_ptr() as *mut _, avail, &mut read) == 0 {
                    WinHttpCloseHandle(req);
                    WinHttpCloseHandle(connect);
                    WinHttpCloseHandle(session);
                    return Err("读取响应数据失败".into());
                }
                chunk.truncate(read as usize);
                body.extend_from_slice(&chunk);
            }

            WinHttpCloseHandle(req);
            WinHttpCloseHandle(connect);
            WinHttpCloseHandle(session);
            Ok((status, body))
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;

    pub fn acquire_single_instance_lock() -> bool {
        true
    }
    pub fn get_cursor_pos() -> (i32, i32) {
        (0, 0)
    }
    pub fn get_all_displays() -> Vec<DisplayInfo> {
        vec![DisplayInfo {
            id: "primary".into(),
            name: "显示器 1".into(),
            is_primary: true,
            width: 1920,
            height: 1080,
            bounds: Rect { x: 0, y: 0, width: 1920, height: 1080 },
            work_area: Rect { x: 0, y: 0, width: 1920, height: 1040 },
            label: "显示器 1 (1920×1080) · 主屏".into(),
        }]
    }
    pub fn set_window_bounds_topmost(_hwnd: isize, _r: Rect, _show_no_activate: bool) {}
    pub fn hide_window(_hwnd: isize) {}
    pub fn is_window_visible(_hwnd: isize) -> bool {
        false
    }
    pub fn set_window_tool_style(_hwnd: isize) {}
    pub fn set_window_click_through(_hwnd: isize, _ignore: bool) {}
    pub fn is_launch_at_login_enabled() -> bool {
        false
    }
    pub fn set_launch_at_login_enabled(_enabled: bool) -> bool {
        false
    }
    pub fn open_external_url(_url: &str) {}
    pub fn show_info_ok(_title: &str, _message: &str) {}
    pub fn show_warning_open_or_close(_title: &str, _message: &str) -> bool {
        false
    }
    pub fn show_update_prompt(_title: &str, _message: &str) -> DialogChoice {
        DialogChoice::Cancel
    }
    pub fn http_get_bytes(
        _url: &str,
        _user_agent: &str,
        _accept: Option<&str>,
        _timeout_ms: i32,
    ) -> Result<(u32, Vec<u8>), String> {
        Err("仅支持 Windows 平台".into())
    }
}

pub use imp::*;
