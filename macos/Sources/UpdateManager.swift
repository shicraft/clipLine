import AppKit
import Foundation

/// GitHub Release 响应模型（仅解析自动更新所需字段）
struct GitHubRelease: Decodable {
    struct Asset: Decodable {
        let name: String
        let browserDownloadURL: String
        let size: Int

        enum CodingKeys: String, CodingKey {
            case name
            case browserDownloadURL = "browser_download_url"
            case size
        }
    }

    let tagName: String
    let htmlURL: String
    let body: String?
    let assets: [Asset]

    enum CodingKeys: String, CodingKey {
        case tagName = "tag_name"
        case htmlURL = "html_url"
        case body
        case assets
    }
}

/// 基于 GitHub Releases 的应用内一键更新管理器（支持启动静默检查、弹窗确认、下载校验、原地替换并自动重启）
@MainActor
final class UpdateManager {
    static let latestReleaseAPI = URL(string: "https://api.github.com/repos/shicraft/clipLine/releases/latest")!
    static let releasesPageURL = URL(string: "https://github.com/shicraft/clipLine/releases")!

    private let onToast: (String) -> Void
    private let onStatusTextChanged: ((String?) -> Void)?
    private var isChecking = false
    private var isUpdating = false

    init(onToast: @escaping (String) -> Void, onStatusTextChanged: ((String?) -> Void)? = nil) {
        self.onToast = onToast
        self.onStatusTextChanged = onStatusTextChanged
    }

    /// 读取当前 App 版本号（来源于 Info.plist CFBundleShortVersionString）
    static var currentVersion: String {
        (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? "1.0.0"
    }

    /// 解析语义化版本元组（忽略前缀 v/V 与预发布后缀）
    static func parseVersion(_ raw: String) -> [Int] {
        let cleaned = raw
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: #"^[vV]"#, with: "", options: .regularExpression)
            .split(separator: "-", maxSplits: 1)
            .first
            .map(String.init) ?? ""
        let parts = cleaned.split(separator: ".").map { Int($0) ?? 0 }
        return parts.isEmpty ? [0] : parts
    }

    /// 判断 latest 是否严格高于 current
    static func isVersionNewer(_ latest: String, than current: String) -> Bool {
        let a = parseVersion(latest)
        let b = parseVersion(current)
        let count = max(a.count, b.count)
        for i in 0..<count {
            let av = i < a.count ? a[i] : 0
            let bv = i < b.count ? b[i] : 0
            if av != bv { return av > bv }
        }
        return false
    }

    /// 从 Release 附件中挑选 macOS 安装包（.zip 且名称包含 macos）
    static func pickMacAsset(from assets: [GitHubRelease.Asset]) -> GitHubRelease.Asset? {
        assets.first { asset in
            let lower = asset.name.lowercased()
            return lower.hasSuffix(".zip") && lower.contains("macos")
        }
    }

    /// 校验下载的压缩包头部是否为有效 ZIP（PK\x03\x04）
    static func isValidZipFile(at url: URL) -> Bool {
        guard let handle = try? FileHandle(forReadingFrom: url) else { return false }
        defer { try? handle.close() }
        let header = handle.readData(ofLength: 4)
        return header.count == 4 && header[0] == 0x50 && header[1] == 0x4B && header[2] == 0x03 && header[3] == 0x04
    }

    /// 检查更新（silent=true 时无更新或断网保持静默；silent=false 时展示明确反馈）
    func checkForUpdates(silent: Bool) {
        guard !isChecking && !isUpdating else {
            if !silent { onToast("正在检查或下载更新，请稍候...") }
            return
        }
        isChecking = true
        if !silent {
            onStatusTextChanged?("正在检查更新...")
            onToast("正在检查更新...")
        }

        Task {
            defer {
                self.isChecking = false
                if !self.isUpdating {
                    self.onStatusTextChanged?(nil)
                }
            }

            do {
                let (data, response) = try await self.fetchLatestReleaseDataWithRetry()
                guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
                    let code = (response as? HTTPURLResponse)?.statusCode ?? 0
                    throw NSError(domain: "ClipLine.Update", code: code, userInfo: [
                        NSLocalizedDescriptionKey: "GitHub 接口返回异常状态码（\(code)）"
                    ])
                }

                let release = try JSONDecoder().decode(GitHubRelease.self, from: data)
                let current = Self.currentVersion
                guard Self.isVersionNewer(release.tagName, than: current) else {
                    if !silent {
                        self.presentUpToDateAlert(currentVersion: current)
                    }
                    return
                }

                self.presentUpdatePrompt(release: release, currentVersion: current)
            } catch {
                if !silent {
                    self.presentFailureAlert(
                        title: "检查更新失败",
                        message: "无法连接 GitHub 获取最新版本：\(error.localizedDescription)\n若开启了代理可稍后重试，或直接打开浏览器手动查看。"
                    )
                }
            }
        }
    }

    /// 使用独立 ephemeral 会话请求最新 Release（避免系统休眠或代理重启后 URLSession.shared 复用失效 TLS 连接），并在瞬时网络/TLS 抖动时自动重试一次
    private func fetchLatestReleaseDataWithRetry() async throws -> (Data, URLResponse) {
        let retryableCodes: Set<Int> = [
            NSURLErrorSecureConnectionFailed,
            NSURLErrorNetworkConnectionLost,
            NSURLErrorCannotConnectToHost,
            NSURLErrorTimedOut
        ]

        var lastError: Error?
        for attempt in 0..<2 {
            let config = URLSessionConfiguration.ephemeral
            config.timeoutIntervalForRequest = 15
            config.timeoutIntervalForResource = 20
            config.requestCachePolicy = .reloadIgnoringLocalCacheData
            config.urlCache = nil
            let session = URLSession(configuration: config)
            defer { session.finishTasksAndInvalidate() }

            var req = URLRequest(url: Self.latestReleaseAPI, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
            req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
            req.setValue("ClipLine/\(Self.currentVersion)", forHTTPHeaderField: "User-Agent")

            do {
                return try await session.data(for: req)
            } catch {
                lastError = error
                let code = (error as NSError).code
                if attempt == 0 && retryableCodes.contains(code) {
                    try? await Task.sleep(nanoseconds: 600_000_000)
                    continue
                }
                throw error
            }
        }
        throw lastError ?? NSError(domain: "ClipLine.Update", code: -1, userInfo: [NSLocalizedDescriptionKey: "网络连接失败"])
    }

    /// 提取并清洗 GitHub Release 更新说明（优先仅截取「更新内容」小节，过滤下载模板与 Markdown 符号）
    static func formatReleaseNotes(_ rawBody: String?, maxLength: Int = 800) -> String {
        let normalized = (rawBody ?? "")
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !normalized.isEmpty else { return "" }

        let allLines = normalized.components(separatedBy: "\n")
        var sectionLines: [String] = []
        var capturing = false
        for line in allLines {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("#") {
                let heading = trimmed.drop(while: { $0 == "#" }).trimmingCharacters(in: .whitespaces).lowercased()
                if capturing {
                    break
                }
                if heading.contains("更新内容") || heading.contains("更新日志") || heading.contains("what's new") || heading.contains("changelog") {
                    capturing = true
                    continue
                }
            } else if capturing {
                sectionLines.append(line)
            }
        }

        let targetLines = capturing ? sectionLines : allLines
        var cleaned: [String] = []
        for rawLine in targetLines {
            var line = rawLine.trimmingCharacters(in: .whitespaces)
            if line.isEmpty {
                if let last = cleaned.last, !last.isEmpty { cleaned.append("") }
                continue
            }
            if line.hasPrefix("#") {
                line = String(line.drop(while: { $0 == "#" })).trimmingCharacters(in: .whitespaces)
            } else if line.hasPrefix("- ") || line.hasPrefix("* ") {
                line = "• " + String(line.dropFirst(2)).trimmingCharacters(in: .whitespaces)
            } else if line.hasPrefix("> ") {
                line = String(line.dropFirst(2)).trimmingCharacters(in: .whitespaces)
            }
            line = line
                .replacingOccurrences(of: "**", with: "")
                .replacingOccurrences(of: "`", with: "")
            if !line.isEmpty {
                cleaned.append(line)
            }
        }
        while cleaned.last == "" { cleaned.removeLast() }
        let joined = cleaned.joined(separator: "\n")
        if joined.count > maxLength {
            return String(joined.prefix(maxLength)) + "..."
        }
        return joined
    }

    private func presentUpdatePrompt(release: GitHubRelease, currentVersion: String) {
        let asset = Self.pickMacAsset(from: release.assets)
        let canAutoInstall = asset != nil && Bundle.main.bundleURL.pathExtension == "app"

        let alert = NSAlert()
        alert.alertStyle = .informational
        alert.messageText = "发现新版本 \(release.tagName)"
        let notes = Self.formatReleaseNotes(release.body)
        let notesBlock = notes.isEmpty ? "本次更新包含体验优化与问题修复。" : notes
        alert.informativeText = "当前版本：v\(currentVersion) → 最新版本：\(release.tagName)\n\n本次更新内容：\n\(notesBlock)"

        if canAutoInstall {
            alert.addButton(withTitle: "立即更新并重启")
            alert.addButton(withTitle: "打开下载页")
            alert.addButton(withTitle: "稍后")
        } else {
            alert.addButton(withTitle: "打开下载页")
            alert.addButton(withTitle: "稍后")
        }

        NSApp.activate(ignoringOtherApps: true)
        let response = alert.runModal()
        if canAutoInstall {
            if response == .alertFirstButtonReturn, let asset {
                downloadAndInstall(asset: asset, versionLabel: release.tagName)
            } else if response == .alertSecondButtonReturn {
                openReleasePage(release.htmlURL)
            }
        } else if response == .alertFirstButtonReturn {
            openReleasePage(release.htmlURL)
        }
    }

    private func downloadAndInstall(asset: GitHubRelease.Asset, versionLabel: String) {
        guard let downloadURL = URL(string: asset.browserDownloadURL),
              downloadURL.scheme?.lowercased() == "https" else {
            presentFailureAlert(title: "更新地址无效", message: "未找到有效的 HTTPS 下载地址，请前往下载页手动获取。")
            return
        }

        let targetAppURL = Bundle.main.bundleURL
        let parentDir = targetAppURL.deletingLastPathComponent()
        guard FileManager.default.isWritableFile(atPath: parentDir.path) else {
            presentFailureAlert(
                title: "当前目录无写入权限",
                message: "无法直接替换 \(targetAppURL.path)，请打开下载页手动下载并覆盖安装。"
            )
            return
        }

        isUpdating = true
        onStatusTextChanged?("正在下载更新 \(versionLabel)...")
        onToast("正在下载 \(versionLabel)...")

        Task {
            do {
                let config = URLSessionConfiguration.ephemeral
                config.timeoutIntervalForRequest = 30
                config.timeoutIntervalForResource = 180
                config.requestCachePolicy = .reloadIgnoringLocalCacheData
                config.urlCache = nil
                let session = URLSession(configuration: config)
                defer { session.finishTasksAndInvalidate() }
                var req = URLRequest(url: downloadURL)
                req.setValue("ClipLine/\(Self.currentVersion)", forHTTPHeaderField: "User-Agent")

                let (tempZipURL, response) = try await session.download(for: req)
                guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
                    throw NSError(domain: "ClipLine.Update", code: -1, userInfo: [
                        NSLocalizedDescriptionKey: "下载安装包失败"
                    ])
                }
                guard Self.isValidZipFile(at: tempZipURL) else {
                    throw NSError(domain: "ClipLine.Update", code: -2, userInfo: [
                        NSLocalizedDescriptionKey: "下载的文件校验失败（非有效 ZIP 压缩包）"
                    ])
                }

                let stageDir = FileManager.default.temporaryDirectory
                    .appendingPathComponent("ClipLine-Update-\(UUID().uuidString)", isDirectory: true)
                try FileManager.default.createDirectory(at: stageDir, withIntermediateDirectories: true)

                let zipCopy = stageDir.appendingPathComponent("update.zip")
                try FileManager.default.moveItem(at: tempZipURL, to: zipCopy)

                // 使用系统 ditto 解压以完整保留 .app 签名结构与可执行权限
                let extractDir = stageDir.appendingPathComponent("extracted", isDirectory: true)
                try FileManager.default.createDirectory(at: extractDir, withIntermediateDirectories: true)
                let ditto = Process()
                ditto.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
                ditto.arguments = ["-x", "-k", zipCopy.path, extractDir.path]
                try ditto.run()
                ditto.waitUntilExit()
                guard ditto.terminationStatus == 0 else {
                    throw NSError(domain: "ClipLine.Update", code: -3, userInfo: [
                        NSLocalizedDescriptionKey: "解压更新包失败"
                    ])
                }

                guard let newAppURL = findAppBundle(in: extractDir) else {
                    throw NSError(domain: "ClipLine.Update", code: -4, userInfo: [
                        NSLocalizedDescriptionKey: "更新包中未找到 ClipLine.app"
                    ])
                }

                try launchReplaceAndRelaunchScript(
                    stagedApp: newAppURL,
                    targetApp: targetAppURL,
                    stageRoot: stageDir
                )
                self.onToast("更新已就绪，正在重启...")
                NSApp.terminate(nil)
            } catch {
                self.isUpdating = false
                self.onStatusTextChanged?(nil)
                self.presentFailureAlert(
                    title: "自动更新失败",
                    message: "\(error.localizedDescription)\n可点击「打开下载页」手动下载覆盖安装。"
                )
            }
        }
    }

    private func findAppBundle(in directory: URL) -> URL? {
        let items = (try? FileManager.default.contentsOfDirectory(
            at: directory,
            includingPropertiesForKeys: nil,
            options: [.skipsHiddenFiles]
        )) ?? []
        return items.first { $0.pathExtension.lowercased() == "app" }
    }

    /// 写入脱离主进程的更新脚本：等待旧进程退出 → 备份并替换 .app（失败自动回滚）→ 重启新版
    private func launchReplaceAndRelaunchScript(stagedApp: URL, targetApp: URL, stageRoot: URL) throws {
        let scriptURL = stageRoot.appendingPathComponent("apply_update.sh")
        let pid = ProcessInfo.processInfo.processIdentifier
        let script = """
        #!/bin/sh
        PID="$1"
        STAGED="$2"
        TARGET="$3"
        STAGE_ROOT="$4"
        BACKUP="${TARGET}.clipline-backup"

        i=0
        while kill -0 "$PID" 2>/dev/null && [ "$i" -lt 30 ]; do
          sleep 0.5
          i=$((i + 1))
        done

        rm -rf "$BACKUP"
        if [ -e "$TARGET" ]; then
          mv "$TARGET" "$BACKUP" || exit 1
        fi

        if mv "$STAGED" "$TARGET"; then
          rm -rf "$BACKUP"
          rm -rf "$STAGE_ROOT"
          open -a "$TARGET"
        else
          if [ -e "$BACKUP" ]; then
            mv "$BACKUP" "$TARGET"
          fi
          rm -rf "$STAGE_ROOT"
          exit 1
        fi
        """
        try script.write(to: scriptURL, atomically: true, encoding: .utf8)
        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: scriptURL.path)

        let helper = Process()
        helper.executableURL = URL(fileURLWithPath: "/bin/sh")
        helper.arguments = [scriptURL.path, String(pid), stagedApp.path, targetApp.path, stageRoot.path]
        helper.standardOutput = FileHandle.nullDevice
        helper.standardError = FileHandle.nullDevice
        try helper.run()
    }

    private func openReleasePage(_ urlString: String) {
        let url = URL(string: urlString) ?? Self.releasesPageURL
        NSWorkspace.shared.open(url)
    }

    private func presentUpToDateAlert(currentVersion: String) {
        let alert = NSAlert()
        alert.alertStyle = .informational
        alert.messageText = "当前已是最新版本"
        alert.informativeText = "ClipLine v\(currentVersion) 已是最新版本，无需更新。"
        alert.addButton(withTitle: "好")
        NSApp.activate(ignoringOtherApps: true)
        alert.runModal()
    }

    private func presentFailureAlert(title: String, message: String) {
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = title
        alert.informativeText = message
        alert.addButton(withTitle: "打开下载页")
        alert.addButton(withTitle: "关闭")
        NSApp.activate(ignoringOtherApps: true)
        if alert.runModal() == .alertFirstButtonReturn {
            NSWorkspace.shared.open(Self.releasesPageURL)
        }
    }
}
