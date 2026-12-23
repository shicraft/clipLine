import AppKit
import Combine
import Foundation
import UserNotifications

/// 管理用户级 LaunchAgent 开机自启（无需公证签名即可稳定生效）
enum LaunchAtLoginManager {
    private static let label = "com.local.clipline"

    private static var plistURL: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/LaunchAgents/\(label).plist")
    }

    static var isEnabled: Bool {
        FileManager.default.fileExists(atPath: plistURL.path)
    }

    static func setEnabled(_ enabled: Bool) {
        if enabled {
            let appPath = Bundle.main.bundleURL.pathExtension == "app"
                ? Bundle.main.bundlePath
                : "/Applications/ClipLine.app"
            let dict: [String: Any] = [
                "Label": label,
                "ProgramArguments": ["/usr/bin/open", "-a", appPath],
                "RunAtLoad": true,
                "KeepAlive": false
            ]
            try? FileManager.default.createDirectory(
                at: plistURL.deletingLastPathComponent(),
                withIntermediateDirectories: true
            )
            if let data = try? PropertyListSerialization.data(fromPropertyList: dict, format: .xml, options: 0) {
                try? data.write(to: plistURL, options: .atomic)
            }
        } else {
            try? FileManager.default.removeItem(at: plistURL)
        }
    }
}

/// 应用代理：管理菜单栏图标、开机自启、顶边热区设置、指定显示器、系统通知与悬浮面板
@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate, UNUserNotificationCenterDelegate {
    private var statusItem: NSStatusItem!
    private var store: TaskStore!
    private var panelController: FloatingPanelController!
    private var cancellables = Set<AnyCancellable>()
    private var launchAtLoginMenuItem: NSMenuItem?
    private var desktopHintMenuItem: NSMenuItem?
    private var checkUpdateMenuItem: NSMenuItem?
    private var updateStatusBadge: String?
    private var updateManager: UpdateManager!
    private var dockEdgeMenuItems: [DockEdge: NSMenuItem] = [:]
    private var hoverEdgeMenuItems: [HoverEdge: NSMenuItem] = [:]
    private var hoverModeMenuItems: [TopHoverMode: NSMenuItem] = [:]
    private var themeMenuItems: [ThemeMode: NSMenuItem] = [:]
    private var hotKeyMenuItems: [HotKeyPreset: NSMenuItem] = [:]
    private var toggleBarMenuItem: NSMenuItem?
    private var displaySubmenu: NSMenu?

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)
        setupMainMenu()

        if Bundle.main.bundleURL.pathExtension == "app" {
            let center = UNUserNotificationCenter.current()
            center.delegate = self
            center.requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
        }

        store = TaskStore()
        panelController = FloatingPanelController(store: store)
        updateManager = UpdateManager(
            onToast: { [weak self] msg in self?.store.showToast(msg) },
            onStatusTextChanged: { [weak self] statusText in
                guard let self else { return }
                self.checkUpdateMenuItem?.title = statusText ?? "检查更新（当前 v\(UpdateManager.currentVersion)）"
                if let statusText {
                    self.updateStatusBadge = statusText.contains("下载") ? " 更新中..." : " 检查中..."
                } else {
                    self.updateStatusBadge = nil
                }
                self.updateStatusButtonTitle()
            }
        )
        setupStatusItem()

        // 启动 4 秒后静默检查一次 GitHub Release 更新，不阻塞启动速度
        DispatchQueue.main.asyncAfter(deadline: .now() + 4.0) { [weak self] in
            self?.updateManager.checkForUpdates(silent: true)
        }

        store.$items
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in
                self?.updateStatusButtonTitle()
            }
            .store(in: &cancellables)
    }

    /// 补齐标准编辑菜单，使所有输入框支持原生 ⌘C / ⌘V / ⌘X / ⌘A / ⌘Z
    private func setupMainMenu() {
        let mainMenu = NSMenu()
        let editMenuItem = NSMenuItem()
        let editMenu = NSMenu(title: "编辑")
        editMenu.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        let redoItem = editMenu.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "z")
        redoItem.keyEquivalentModifierMask = [.command, .shift]
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenuItem.submenu = editMenu
        mainMenu.addItem(editMenuItem)
        NSApp.mainMenu = mainMenu
    }

    private func setupStatusItem() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        updateStatusButtonTitle()

        let menu = NSMenu()
        let toggleItem = NSMenuItem(
            title: "显示 / 新建任务 (\(store.hotKeyPreset.shortDisplay))",
            action: #selector(toggleBar),
            keyEquivalent: ""
        )
        menu.addItem(toggleItem)
        toggleBarMenuItem = toggleItem
        menu.addItem(NSMenuItem(title: "搜索便签 (⌘F)", action: #selector(openSearch), keyEquivalent: ""))
        menu.addItem(NSMenuItem(title: "切换钉住常驻 / 自动隐藏", action: #selector(togglePin), keyEquivalent: ""))
        menu.addItem(NSMenuItem(title: "查看已完成历史", action: #selector(openHistory), keyEquivalent: ""))
        menu.addItem(NSMenuItem(title: "一键复制本周周报 (Markdown)", action: #selector(copyWeeklyReport), keyEquivalent: ""))
        menu.addItem(.separator())

        // 显示位置（屏幕四边停靠）子菜单
        let dockMenu = NSMenu()
        for edge in DockEdge.allCases {
            let item = NSMenuItem(title: edge.label, action: #selector(selectDockEdge(_:)), keyEquivalent: "")
            item.representedObject = edge.rawValue
            item.target = self
            item.state = (store.dockEdge == edge) ? .on : .off
            dockMenu.addItem(item)
            dockEdgeMenuItems[edge] = item
        }
        let dockParent = NSMenuItem(title: "显示位置（停靠边）", action: nil, keyEquivalent: "")
        dockParent.submenu = dockMenu
        menu.addItem(dockParent)

        // 悬停触发边缘（支持自由选择四边）子菜单
        let hoverEdgeMenu = NSMenu()
        for edge in HoverEdge.allCases {
            let item = NSMenuItem(title: edge.label, action: #selector(selectHoverEdge(_:)), keyEquivalent: "")
            item.representedObject = edge.rawValue
            item.target = self
            item.state = (store.hoverEdge == edge) ? .on : .off
            hoverEdgeMenu.addItem(item)
            hoverEdgeMenuItems[edge] = item
        }
        let hoverEdgeParent = NSMenuItem(title: "悬停触发边缘", action: nil, keyEquivalent: "")
        hoverEdgeParent.submenu = hoverEdgeMenu
        menu.addItem(hoverEdgeParent)

        // 悬停触发热区范围子菜单（避开角落按钮与多工具防冲突）
        let hoverMenu = NSMenu()
        for mode in TopHoverMode.allCases {
            let item = NSMenuItem(title: mode.label, action: #selector(selectHoverMode(_:)), keyEquivalent: "")
            item.representedObject = mode.rawValue
            item.target = self
            item.state = (store.topHoverMode == mode) ? .on : .off
            hoverMenu.addItem(item)
            hoverModeMenuItems[mode] = item
        }
        let hoverParent = NSMenuItem(title: "悬停触发范围", action: nil, keyEquivalent: "")
        hoverParent.submenu = hoverMenu
        menu.addItem(hoverParent)

        // 隐藏时显示可爱桌面小挂件开关
        let hintItem = NSMenuItem(title: "隐藏时显示桌面小挂件", action: #selector(toggleDesktopHint), keyEquivalent: "")
        hintItem.state = store.showDesktopHint ? .on : .off
        menu.addItem(hintItem)
        desktopHintMenuItem = hintItem

        // 外观主题子菜单（深色毛玻璃 / 浅色便利贴 / 跟随系统）
        let themeMenu = NSMenu()
        for mode in ThemeMode.allCases {
            let item = NSMenuItem(title: mode.label, action: #selector(selectThemeMode(_:)), keyEquivalent: "")
            item.representedObject = mode.rawValue
            item.target = self
            item.state = (store.themeMode == mode) ? .on : .off
            themeMenu.addItem(item)
            themeMenuItems[mode] = item
        }
        let themeParent = NSMenuItem(title: "外观主题", action: nil, keyEquivalent: "")
        themeParent.submenu = themeMenu
        menu.addItem(themeParent)

        // 呼出快捷键子菜单
        let hotKeyMenu = NSMenu()
        for preset in HotKeyPreset.allCases {
            let item = NSMenuItem(title: preset.label, action: #selector(selectHotKeyPreset(_:)), keyEquivalent: "")
            item.representedObject = preset.rawValue
            item.target = self
            item.state = (store.hotKeyPreset == preset) ? .on : .off
            hotKeyMenu.addItem(item)
            hotKeyMenuItems[preset] = item
        }
        let hotKeyParent = NSMenuItem(title: "呼出快捷键", action: nil, keyEquivalent: "")
        hotKeyParent.submenu = hotKeyMenu
        menu.addItem(hotKeyParent)

        // 指定显示器子菜单（每次展开时动态刷新当前连接的屏幕）
        let displayMenu = NSMenu()
        displayMenu.delegate = self
        let displayParent = NSMenuItem(title: "显示屏幕", action: nil, keyEquivalent: "")
        displayParent.submenu = displayMenu
        menu.addItem(displayParent)
        displaySubmenu = displayMenu

        // 本地备份导入导出（跨 macOS / Windows 兼容）
        menu.addItem(NSMenuItem(title: "导出数据备份...", action: #selector(exportBackup), keyEquivalent: ""))
        menu.addItem(NSMenuItem(title: "导入数据备份...", action: #selector(importBackup), keyEquivalent: ""))

        // 开机自启开关
        let loginItem = NSMenuItem(title: "开机自启", action: #selector(toggleLaunchAtLogin), keyEquivalent: "")
        loginItem.state = LaunchAtLoginManager.isEnabled ? .on : .off
        menu.addItem(loginItem)
        launchAtLoginMenuItem = loginItem

        // 检查更新入口
        let updateItem = NSMenuItem(
            title: "检查更新（当前 v\(UpdateManager.currentVersion)）",
            action: #selector(checkForUpdates),
            keyEquivalent: ""
        )
        menu.addItem(updateItem)
        checkUpdateMenuItem = updateItem

        menu.addItem(.separator())
        menu.addItem(NSMenuItem(title: "退出 ClipLine", action: #selector(quitApp), keyEquivalent: "q"))

        for item in menu.items where item.submenu == nil {
            item.target = self
        }
        statusItem.menu = menu
    }

    private func updateStatusButtonTitle() {
        guard let button = statusItem?.button else { return }
        let count = store.allActiveCount
        if let symbol = NSImage(systemSymbolName: "paperclip", accessibilityDescription: "ClipLine") {
            symbol.isTemplate = true
            button.image = symbol
        }
        if let badge = updateStatusBadge {
            button.title = badge
        } else {
            button.title = count > 0 ? " \(count)" : ""
        }
    }

    @objc private func toggleBar() {
        panelController.togglePanelFromHotKey()
    }

    @objc private func openSearch() {
        panelController.showPanel(activate: true)
        store.isSearching = true
    }

    @objc private func togglePin() {
        store.isPinned.toggle()
        if store.isPinned {
            panelController.showPanel(activate: false)
        } else {
            panelController.hidePanel(force: true)
        }
    }

    @objc private func openHistory() {
        store.showingHistory = true
        panelController.showPanel(activate: true)
    }

    @objc private func copyWeeklyReport() {
        store.copyWeeklyReportMarkdown()
    }

    @objc private func exportBackup() {
        store.exportBackupInteractive()
    }

    @objc private func importBackup() {
        store.importBackupInteractive()
    }

    @objc private func selectThemeMode(_ sender: NSMenuItem) {
        guard let raw = sender.representedObject as? String,
              let mode = ThemeMode(rawValue: raw) else { return }
        store.themeMode = mode
        for (m, item) in themeMenuItems {
            item.state = (m == mode) ? .on : .off
        }
        store.showToast("主题已切换：\(mode.label)")
    }

    @objc private func selectHotKeyPreset(_ sender: NSMenuItem) {
        guard let raw = sender.representedObject as? String,
              let preset = HotKeyPreset(rawValue: raw) else { return }
        store.hotKeyPreset = preset
        for (p, item) in hotKeyMenuItems {
            item.state = (p == preset) ? .on : .off
        }
        toggleBarMenuItem?.title = "显示 / 新建任务 (\(preset.shortDisplay))"
        store.showToast("呼出快捷键已切换：\(preset.label)")
    }

    @objc private func selectDockEdge(_ sender: NSMenuItem) {
        guard let raw = sender.representedObject as? String,
              let edge = DockEdge(rawValue: raw) else { return }
        store.dockEdge = edge
        for (e, item) in dockEdgeMenuItems {
            item.state = (e == edge) ? .on : .off
        }
        panelController.showPanel(activate: false)
        store.showToast("显示位置已切换：\(edge.shortLabel)")
    }

    @objc private func selectHoverEdge(_ sender: NSMenuItem) {
        guard let raw = sender.representedObject as? String,
              let edge = HoverEdge(rawValue: raw) else { return }
        store.hoverEdge = edge
        for (e, item) in hoverEdgeMenuItems {
            item.state = (e == edge) ? .on : .off
        }
        store.showToast("触发边缘已切换：\(edge.label)")
    }

    @objc private func toggleDesktopHint() {
        store.showDesktopHint.toggle()
        desktopHintMenuItem?.state = store.showDesktopHint ? .on : .off
        store.showToast(store.showDesktopHint ? "已开启隐藏态桌面小挂件" : "已隐藏桌面小挂件")
    }

    @objc private func selectHoverMode(_ sender: NSMenuItem) {
        guard let raw = sender.representedObject as? String,
              let mode = TopHoverMode(rawValue: raw) else { return }
        store.topHoverMode = mode
        for (m, item) in hoverModeMenuItems {
            item.state = (m == mode) ? .on : .off
        }
        store.showToast("已切换：\(mode.label)")
    }

    @objc private func toggleLaunchAtLogin() {
        let next = !LaunchAtLoginManager.isEnabled
        LaunchAtLoginManager.setEnabled(next)
        launchAtLoginMenuItem?.state = LaunchAtLoginManager.isEnabled ? .on : .off
        store.showToast(next ? "已开启开机自启" : "已关闭开机自启")
    }

    @objc private func checkForUpdates() {
        updateManager.checkForUpdates(silent: false)
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        guard menu === displaySubmenu else { return }
        menu.removeAllItems()

        let followItem = NSMenuItem(title: "跟随鼠标所在屏幕（默认）", action: #selector(selectDisplay(_:)), keyEquivalent: "")
        followItem.target = self
        followItem.representedObject = nil
        followItem.state = (store.preferredDisplayID == nil) ? .on : .off
        menu.addItem(followItem)

        let displays = TaskStore.availableDisplays()
        guard !displays.isEmpty else { return }
        menu.addItem(.separator())

        let activeIdx = TaskStore.resolvePreferredDisplayIndex(
            preferredID: store.preferredDisplayID,
            preferredName: store.preferredDisplayName,
            displays: displays
        )
        for (idx, display) in displays.enumerated() {
            let item = NSMenuItem(title: display.label, action: #selector(selectDisplay(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = display
            item.state = (activeIdx == idx) ? .on : .off
            menu.addItem(item)
        }
    }

    @objc private func selectDisplay(_ sender: NSMenuItem) {
        if let display = sender.representedObject as? DisplayOption {
            store.selectDisplay(id: display.id, name: display.name)
        } else {
            store.selectDisplay(id: nil, name: nil)
        }
    }

    @objc private func quitApp() {
        NSApp.terminate(nil)
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .sound])
    }
}

/// 轻量自检：验证任务增改查、拖拽排序、子清单、搜索、精确时间点提醒与持久化
@MainActor
func runSelfTests() {
    let tempDir = FileManager.default.temporaryDirectory
        .appendingPathComponent("ClipLineSelfTest-\(UUID().uuidString)", isDirectory: true)
    defer { try? FileManager.default.removeItem(at: tempDir) }

    let store = TaskStore(storageDirectory: tempDir, enableTimer: false)
    guard let t1 = store.addTask(title: "  登录需求  ", body: "修复首页弹窗", priority: .normal, reminderMinutes: 15),
          let t2 = store.addTask(title: "支付联调", body: "确认回调签名") else {
        fatalError("addTask failed")
    }
    assert(t1.title == "登录需求")
    assert(store.activeItems.map(\.id) == [t1.id, t2.id])

    // 新建模板默认子步骤验证（需求：设计评审/开发/代码评审；事项：空）
    assert(TaskTemplate.requirement.defaultChecklist.map(\.text) == ["设计评审", "开发", "代码评审"])
    assert(TaskTemplate.matter.defaultChecklist.isEmpty)

    // 拖拽排序验证：将 t2 移到 t1 前面
    store.moveActiveTask(fromID: t2.id, toID: t1.id)
    assert(store.activeItems.map(\.id) == [t2.id, t1.id])

    // 子清单增删改与单步/总体进度百分比验证
    store.addChecklistItem(taskID: t1.id, text: "改接口")
    store.addChecklistItem(taskID: t1.id, text: "提测")
    assert(store.item(for: t1.id)?.checklistProgressPercent == 0)
    let stepID = store.item(for: t1.id)!.checklist[0].id
    let step2ID = store.item(for: t1.id)!.checklist[1].id
    store.toggleChecklistItem(taskID: t1.id, stepID: stepID)
    assert(store.item(for: t1.id)?.checklistProgressPercent == 50)
    assert(store.item(for: t1.id)?.checklistProgressText == "1/2 · 50%")
    // 单步设置 40% 后，总进度应为 (100 + 40) / 200 = 70%
    store.setChecklistItemProgress(taskID: t1.id, stepID: step2ID, progress: 40)
    assert(store.item(for: t1.id)?.checklist[1].progress == 40)
    assert(store.item(for: t1.id)?.checklist[1].isDone == false)
    assert(store.item(for: t1.id)?.checklistProgressPercent == 70)
    assert(store.item(for: t1.id)?.checklistProgressText == "1/2 · 70%")
    // 子步骤拖拽排序验证：将 step2 移到 step1 前面
    store.moveChecklistItem(taskID: t1.id, fromID: step2ID, toID: stepID)
    assert(store.item(for: t1.id)?.checklist.map(\.id) == [step2ID, stepID])

    // 多行换行批量新增子步骤验证（忽略空行与首尾空格）
    let batchAdded = store.addChecklistItems(taskID: t2.id, rawText: "  步骤A \n\n步骤B\r\n  步骤C  \n")
    assert(batchAdded.map(\.text) == ["步骤A", "步骤B", "步骤C"])
    assert(store.item(for: t2.id)?.checklist.map(\.text) == ["步骤A", "步骤B", "步骤C"])
    assert(store.addChecklistItems(taskID: t2.id, rawText: "  \n \r\n ").isEmpty)

    // 搜索过滤（支持标题、正文、子清单）
    store.searchQuery = "提测"
    assert(store.activeItems.map(\.id) == [t1.id])
    store.searchQuery = ""

    // 指定具体时间点提醒验证
    let exact = Date().addingTimeInterval(2 * 86400)
    store.setReminder(id: t1.id, exactDate: exact)
    assert(store.item(for: t1.id)?.reminderText(now: Date()) == "剩 2天")

    // 完成与恢复（含精确到秒的创建/完成时间）
    assert(t1.createdTimeText.count == 14)
    assert(t1.createdFullTimeText.count == 19)
    store.completeTask(id: t1.id)
    assert(store.completedItems.first?.completedTimeText?.count == 14)
    store.restoreTask(id: t1.id)

    // 持久化重载验证
    let reloaded = TaskStore(storageDirectory: tempDir, enableTimer: false)
    assert(reloaded.activeItems.count == 2)
    assert(reloaded.item(for: t1.id)?.checklist.map(\.id) == [step2ID, stepID])

    // 指定显示器匹配逻辑验证（精确 ID、同名兜底、断开降级、跟随鼠标）
    let mockDisplays = [
        DisplayOption(id: 101, name: "Built-in Retina Display", isPrimary: true, width: 1512, height: 982),
        DisplayOption(id: 202, name: "DELL U2720Q", isPrimary: false, width: 2560, height: 1440)
    ]
    assert(TaskStore.resolvePreferredDisplayIndex(preferredID: nil, preferredName: nil, displays: mockDisplays) == nil)
    assert(TaskStore.resolvePreferredDisplayIndex(preferredID: 202, preferredName: "DELL U2720Q", displays: mockDisplays) == 1)
    assert(TaskStore.resolvePreferredDisplayIndex(preferredID: 999, preferredName: "DELL U2720Q", displays: mockDisplays) == 1)
    assert(TaskStore.resolvePreferredDisplayIndex(preferredID: 999, preferredName: "Disconnected", displays: mockDisplays) == nil)

    // 单行 / 换行面板高度计算验证（注意：测试完毕后还原 UserDefaults）
    let savedWrap = UserDefaults.standard.bool(forKey: "ClipLine.isWrapMode")
    defer { UserDefaults.standard.set(savedWrap, forKey: "ClipLine.isWrapMode") }
    store.isWrapMode = false
    assert(store.effectivePanelHeight(forScreenWidth: 500, maxVisibleHeight: 900) == store.panelHeight)
    store.isWrapMode = true
    let twoRowHeight = store.effectivePanelHeight(forScreenWidth: 400, maxVisibleHeight: 900)
    assert(twoRowHeight > store.panelHeight)
    assert(twoRowHeight <= floor(900 * 0.78))

    // 四边悬停触发热区与居中避角验证
    let mockScreen = NSRect(x: 0, y: 0, width: 1600, height: 1000)
    assert(TaskStore.matchesHoverZone(mouse: NSPoint(x: 800, y: 998), screenFrame: mockScreen, dockEdge: .top, hoverEdge: .followDock, mode: .safeCenter))
    assert(!TaskStore.matchesHoverZone(mouse: NSPoint(x: 1580, y: 998), screenFrame: mockScreen, dockEdge: .top, hoverEdge: .followDock, mode: .safeCenter))
    assert(TaskStore.matchesHoverZone(mouse: NSPoint(x: 800, y: 2), screenFrame: mockScreen, dockEdge: .top, hoverEdge: .bottom, mode: .full))
    assert(TaskStore.matchesHoverZone(mouse: NSPoint(x: 2, y: 500), screenFrame: mockScreen, dockEdge: .left, hoverEdge: .followDock, mode: .full))
    assert(TaskStore.matchesHoverZone(mouse: NSPoint(x: 1598, y: 500), screenFrame: mockScreen, dockEdge: .right, hoverEdge: .followDock, mode: .safeCenter))

    // 自动更新版本号比较与 macOS 附件匹配验证
    assert(UpdateManager.isVersionNewer("v1.0.2", than: "1.0.1"))
    assert(UpdateManager.isVersionNewer("v1.0.10", than: "1.0.2"))
    assert(!UpdateManager.isVersionNewer("v1.0.1", than: "1.0.1"))
    assert(!UpdateManager.isVersionNewer("v1.0.0", than: "1.0.1"))
    let mockAssets = [
        GitHubRelease.Asset(name: "ClipLine-1.0.2-win-x64.exe", browserDownloadURL: "https://example.com/a.exe", size: 100),
        GitHubRelease.Asset(name: "ClipLine-v1.0.2-macos-arm64.zip", browserDownloadURL: "https://example.com/a.zip", size: 100)
    ]
    assert(UpdateManager.pickMacAsset(from: mockAssets)?.name == "ClipLine-v1.0.2-macos-arm64.zip")
    let sampleReleaseBody = """
    ## ClipLine v1.0.5

    ### 更新内容
    - **Windows 体积缩小 93%**：切换 `Tauri 2` 后仅 4.5MB
    - 弹窗展示本次更新说明

    ### 下载说明
    - 下载 zip 解压即可
    """
    let formattedNotes = UpdateManager.formatReleaseNotes(sampleReleaseBody)
    assert(formattedNotes.contains("• Windows 体积缩小 93%：切换 Tauri 2 后仅 4.5MB"))
    assert(formattedNotes.contains("• 弹窗展示本次更新说明"))
    assert(!formattedNotes.contains("下载说明"))

    // 误删可撤销、子步骤原地改字、自定义模板、周期提醒、推迟与 Markdown 周报验证
    store.updateChecklistItemText(taskID: t1.id, stepID: step2ID, text: "提测并回归")
    assert(store.item(for: t1.id)?.checklist.first(where: { $0.id == step2ID })?.text == "提测并回归")

    let countBeforeDel = store.items.count
    store.deleteTask(id: t2.id)
    assert(store.items.count == countBeforeDel - 1)
    assert(store.canUndoDelete)
    assert(store.undoDelete())
    assert(store.items.count == countBeforeDel)
    assert(!store.canUndoDelete)

    let savedTpls = store.templates
    defer { store.templates = savedTpls }
    if let addedTpl = store.addTemplate(name: "Bug修复", steps: ["复现", "修复", "验证"]) {
        assert(addedTpl.checklistItems.map(\.text) == ["复现", "修复", "验证"])
        store.deleteTemplate(id: addedTpl.id)
    }

    // 周期提醒工作日跳过周末验证（2026-12-25 为周五 -> 下一个工作日应为周一 2026-12-28）
    var utcCal = Calendar(identifier: .gregorian)
    utcCal.timeZone = TimeZone(secondsFromGMT: 0)!
    let friday = utcCal.date(from: DateComponents(year: 2026, month: 12, day: 25, hour: 9, minute: 30))!
    let nextWorkday = ReminderRepeat.weekdays.nextTriggerDate(from: friday, now: friday, calendar: utcCal)!
    assert(utcCal.component(.weekday, from: nextWorkday) == 2)
    assert(utcCal.component(.day, from: nextWorkday) == 28)

    // 推迟提醒与 Markdown 周报导出验证
    store.snoozeReminder(id: t1.id, minutes: 10)
    assert(store.item(for: t1.id)?.reminderFired == false)
    let taskMd = TaskStore.formatTaskMarkdown(store.item(for: t1.id)!)
    assert(taskMd.contains("**登录需求**"))
    assert(taskMd.contains("提测并回归"))
    let weeklyMd = TaskStore.formatWeeklyReportMarkdown(items: store.items, now: Date())
    assert(weeklyMd.contains("本周已完成"))

    // 自然语言中文提醒解析验证
    let baseNow = utcCal.date(from: DateComponents(year: 2026, month: 12, day: 23, hour: 10, minute: 0))!
    let parsedRel = NaturalReminderParser.parse("30分钟后 核对接口", now: baseNow, calendar: utcCal)!
    assert(Int(parsedRel.date.timeIntervalSince(baseNow)) == 1800)
    let parsedTmr = NaturalReminderParser.parse("明天下午3点半 需求评审", now: baseNow, calendar: utcCal)!
    assert(utcCal.component(.day, from: parsedTmr.date) == 24)
    assert(utcCal.component(.hour, from: parsedTmr.date) == 15)
    assert(utcCal.component(.minute, from: parsedTmr.date) == 30)

    // 链接提取、分享图渲染与备份导出导入闭环验证
    let urls = LinkExtractor.extractURLs(from: ["查看文档 https://github.com/shicraft/clipLine 谢谢"])
    assert(urls.count == 1 && urls[0].host == "github.com")
    let shareImg = ShareCardRenderer.renderImage(for: store.item(for: t1.id)!, cardImage: nil, isLight: true, now: baseNow)
    assert(shareImg != nil && shareImg!.size.width > 400)

    let backupURL = tempDir.appendingPathComponent("test.clipline.json")
    try! BackupManager.exportBackup(store: store, to: backupURL)
    let importDir = tempDir.appendingPathComponent("imported", isDirectory: true)
    let importStore = TaskStore(storageDirectory: importDir, enableTimer: false)
    let importedCount = try! BackupManager.importBackup(from: backupURL, into: importStore)
    assert(importedCount == store.items.count)

    print("ClipLine self-tests passed!")
}

// MARK: - 入口
if CommandLine.arguments.contains("--self-test") {
    MainActor.assumeIsolated {
        runSelfTests()
    }
    exit(0)
}

let app = NSApplication.shared
let delegate = MainActor.assumeIsolated { AppDelegate() }
app.delegate = delegate
app.run()
