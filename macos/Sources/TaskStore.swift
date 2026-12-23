import AppKit
import Foundation
import UniformTypeIdentifiers
import UserNotifications

/// 管理任务列表、子清单、拖拽排序、搜索、本地持久化与定时提醒调度
@MainActor
final class TaskStore: ObservableObject {
    static let minPanelHeight: CGFloat = 196
    static let maxPanelHeight: CGFloat = 460

    @Published var items: [TaskItem] = [] {
        didSet {
            if isWrapMode {
                onLayoutChanged?()
            }
        }
    }
    @Published var isPinned: Bool {
        didSet {
            UserDefaults.standard.set(isPinned, forKey: "ClipLine.isPinned")
            onPinStateChanged?(isPinned)
        }
    }
    @Published var isWrapMode: Bool {
        didSet {
            UserDefaults.standard.set(isWrapMode, forKey: "ClipLine.isWrapMode")
            onLayoutChanged?()
        }
    }
    @Published var dockEdge: DockEdge {
        didSet {
            UserDefaults.standard.set(dockEdge.rawValue, forKey: "ClipLine.dockEdge")
            onLayoutChanged?()
        }
    }
    @Published var hoverEdge: HoverEdge {
        didSet {
            UserDefaults.standard.set(hoverEdge.rawValue, forKey: "ClipLine.hoverEdge")
        }
    }
    @Published var showDesktopHint: Bool {
        didSet {
            UserDefaults.standard.set(showDesktopHint, forKey: "ClipLine.showDesktopHint")
            onDesktopHintChanged?(showDesktopHint)
        }
    }
    @Published var topHoverMode: TopHoverMode {
        didSet {
            UserDefaults.standard.set(topHoverMode.rawValue, forKey: "ClipLine.topHoverMode")
        }
    }
    @Published var preferredDisplayID: UInt32?
    @Published var preferredDisplayName: String?
    @Published var panelHeight: CGFloat {
        didSet {
            let clamped = min(max(panelHeight, Self.minPanelHeight), Self.maxPanelHeight)
            if clamped != panelHeight {
                panelHeight = clamped
                return
            }
            UserDefaults.standard.set(Double(clamped), forKey: "ClipLine.panelHeight")
            onPanelHeightChanged?(clamped)
        }
    }
    @Published var showingHistory: Bool = false {
        didSet {
            if isWrapMode { onLayoutChanged?() }
        }
    }
    @Published var searchQuery: String = "" {
        didSet {
            if isWrapMode { onLayoutChanged?() }
        }
    }
    @Published var isSearching: Bool = false {
        didSet {
            if isWrapMode { onLayoutChanged?() }
        }
    }
    @Published var now: Date = Date()
    @Published var isQuickAdding: Bool = false
    @Published var activePopoverCount: Int = 0
    @Published var isResizingBar: Bool = false
    @Published var draggingTaskID: UUID? = nil
    @Published var toastMessage: String? = nil

    var onPinStateChanged: ((Bool) -> Void)?
    var onPanelHeightChanged: ((CGFloat) -> Void)?
    var onLayoutChanged: (() -> Void)?
    var onDesktopHintChanged: ((Bool) -> Void)?
    var onDisplayPreferenceChanged: (() -> Void)?
    var onReminderTriggered: ((TaskItem) -> Void)?
    var onOpenNoteWindow: ((UUID) -> Void)?

    let storageDirectory: URL
    private let tasksFileURL: URL
    private let imagesDirectoryURL: URL
    private var tickTimer: Timer?
    private var imageCache: [String: NSImage] = [:]

    var hasActiveInteraction: Bool {
        isQuickAdding || activePopoverCount > 0 || isResizingBar || isSearching || draggingTaskID != nil
    }

    var cardHeight: CGFloat {
        max(154, panelHeight - 36)
    }

    var cardWidth: CGFloat {
        min(310, cardHeight * 1.08)
    }

    /// 计算在给定卡片区可用宽度下每行可容纳的列数
    func wrapColumns(forAvailableWidth availableWidth: CGFloat) -> Int {
        let spacing: CGFloat = 14
        return max(1, Int(floor((availableWidth + spacing) / (cardWidth + spacing))))
    }

    /// 计算当前布局与停靠边下的实际面板宽高（支持顶部/底部横向与左侧/右侧纵向）
    func effectivePanelSize(forVisibleFrame visible: NSRect) -> NSSize {
        if dockEdge.isVertical {
            let baseW = max(230, cardWidth + 34)
            guard isWrapMode else {
                return NSSize(width: baseW, height: visible.height)
            }
            let menuH: CGFloat = isSearching ? 116 : 92
            let availH = max(cardHeight + 10, visible.height - menuH - 36)
            let rowsPerCol = max(1, Int(floor((availH + 12) / (cardHeight + 22))))
            let displayedCount = max(1, showingHistory ? completedItems.count : activeItems.count)
            let cols = (displayedCount + rowsPerCol - 1) / rowsPerCol
            if cols <= 1 {
                return NSSize(width: baseW, height: visible.height)
            }
            let neededW = CGFloat(cols) * cardWidth + CGFloat(cols - 1) * 14 + 34
            let capW = max(baseW, floor(visible.width * 0.72))
            return NSSize(width: min(neededW, capW), height: visible.height)
        }
        let h = effectivePanelHeight(forScreenWidth: visible.width, maxVisibleHeight: visible.height)
        return NSSize(width: visible.width, height: h)
    }

    /// 评估光标是否命中当前配置的边缘悬停热区（支持四边触发与居中避角模式）
    static func matchesHoverZone(
        mouse: NSPoint,
        screenFrame: NSRect,
        dockEdge: DockEdge,
        hoverEdge: HoverEdge,
        mode: TopHoverMode
    ) -> Bool {
        guard mode != .disabled else { return false }
        let edge = hoverEdge.resolved(with: dockEdge)
        let threshold: CGFloat = 4
        let progress: CGFloat
        switch edge {
        case .top:
            guard mouse.x >= screenFrame.minX, mouse.x <= screenFrame.maxX,
                  mouse.y >= screenFrame.maxY - threshold else { return false }
            progress = (mouse.x - screenFrame.minX) / max(1, screenFrame.width)
        case .bottom:
            guard mouse.x >= screenFrame.minX, mouse.x <= screenFrame.maxX,
                  mouse.y <= screenFrame.minY + threshold else { return false }
            progress = (mouse.x - screenFrame.minX) / max(1, screenFrame.width)
        case .left:
            guard mouse.y >= screenFrame.minY, mouse.y <= screenFrame.maxY,
                  mouse.x <= screenFrame.minX + threshold else { return false }
            // macOS 坐标系原点在左下，翻转后 0=顶部、1=底部
            progress = 1.0 - (mouse.y - screenFrame.minY) / max(1, screenFrame.height)
        case .right:
            guard mouse.y >= screenFrame.minY, mouse.y <= screenFrame.maxY,
                  mouse.x >= screenFrame.maxX - threshold else { return false }
            progress = 1.0 - (mouse.y - screenFrame.minY) / max(1, screenFrame.height)
        }

        switch mode {
        case .safeCenter:
            return progress >= 0.18 && progress <= 0.80
        case .full:
            return true
        case .leftHalf:
            return progress < 0.5
        case .rightHalf:
            return progress >= 0.5
        case .disabled:
            return false
        }
    }

    /// 计算当前布局模式下的实际面板高度（单行为 panelHeight；换行按卡片行数自动撑高并限制上限）
    func effectivePanelHeight(forScreenWidth screenWidth: CGFloat, maxVisibleHeight: CGFloat) -> CGFloat {
        guard isWrapMode else { return panelHeight }
        let menuWidth: CGFloat = isSearching ? 124 : 96
        let availableWidth = max(cardWidth, screenWidth - 16 - menuWidth - 14 - 18)
        let cols = wrapColumns(forAvailableWidth: availableWidth)
        let displayedCount = max(1, showingHistory ? completedItems.count : activeItems.count)
        let rows = (displayedCount + cols - 1) / cols
        if rows <= 1 {
            return panelHeight
        }
        let rowHeight = cardHeight + 10
        let rowSpacing: CGFloat = 12
        let needed = CGFloat(rows) * rowHeight + CGFloat(rows - 1) * rowSpacing + 26
        let cap = max(panelHeight, floor(maxVisibleHeight * 0.78))
        return min(needed, cap)
    }

    var activeItems: [TaskItem] {
        items
            .filter { !$0.isCompleted && $0.matches(query: searchQuery) }
            .sorted { $0.sortOrder < $1.sortOrder }
    }

    var allActiveCount: Int {
        items.filter { !$0.isCompleted }.count
    }

    var completedItems: [TaskItem] {
        items
            .filter { $0.isCompleted && $0.matches(query: searchQuery) }
            .sorted { ($0.completedAt ?? $0.createdAt) > ($1.completedAt ?? $1.createdAt) }
    }

    var allCompletedCount: Int {
        items.filter { $0.isCompleted }.count
    }

    init(storageDirectory: URL? = nil, enableTimer: Bool = true) {
        let baseDir: URL
        if let storageDirectory {
            baseDir = storageDirectory
        } else {
            let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
            baseDir = appSupport.appendingPathComponent("ClipLine", isDirectory: true)
        }
        self.storageDirectory = baseDir
        self.tasksFileURL = baseDir.appendingPathComponent("tasks.json")
        self.imagesDirectoryURL = baseDir.appendingPathComponent("images", isDirectory: true)
        self.isPinned = UserDefaults.standard.bool(forKey: "ClipLine.isPinned")
        self.isWrapMode = UserDefaults.standard.bool(forKey: "ClipLine.isWrapMode")
        let savedDock = UserDefaults.standard.string(forKey: "ClipLine.dockEdge") ?? DockEdge.top.rawValue
        self.dockEdge = DockEdge(rawValue: savedDock) ?? .top
        let savedHoverEdge = UserDefaults.standard.string(forKey: "ClipLine.hoverEdge") ?? HoverEdge.followDock.rawValue
        self.hoverEdge = HoverEdge(rawValue: savedHoverEdge) ?? .followDock
        self.showDesktopHint = UserDefaults.standard.bool(forKey: "ClipLine.showDesktopHint")
        let savedHover = UserDefaults.standard.string(forKey: "ClipLine.topHoverMode") ?? TopHoverMode.full.rawValue
        self.topHoverMode = TopHoverMode(rawValue: savedHover) ?? .full
        let savedDisplayNum = UserDefaults.standard.object(forKey: "ClipLine.preferredDisplayID") as? NSNumber
        let savedDisplayID = savedDisplayNum?.uint32Value
        let resolvedDisplayID = (savedDisplayID ?? 0) > 0 ? savedDisplayID : nil
        self.preferredDisplayID = resolvedDisplayID
        self.preferredDisplayName = resolvedDisplayID == nil
            ? nil
            : UserDefaults.standard.string(forKey: "ClipLine.preferredDisplayName")
        let savedH = UserDefaults.standard.double(forKey: "ClipLine.panelHeight")
        self.panelHeight = savedH >= Double(Self.minPanelHeight)
            ? min(CGFloat(savedH), Self.maxPanelHeight)
            : 204

        try? FileManager.default.createDirectory(at: imagesDirectoryURL, withIntermediateDirectories: true)
        load()
        if enableTimer {
            startTicker()
        }
    }

    deinit {
        tickTimer?.invalidate()
    }

    // MARK: - 指定显示器偏好

    /// 获取当前所有已连接的显示器列表
    static func availableDisplays() -> [DisplayOption] {
        let primaryID = NSScreen.screens.first?.displayID
        return NSScreen.screens.map { screen in
            let id = screen.displayID
            return DisplayOption(
                id: id,
                name: screen.localizedName,
                isPrimary: id == primaryID,
                width: Int(screen.frame.width),
                height: Int(screen.frame.height)
            )
        }
    }

    /// 按用户偏好从候选列表中解析目标屏幕索引；nil 表示跟随鼠标或指定屏已断开
    static func resolvePreferredDisplayIndex(
        preferredID: UInt32?,
        preferredName: String?,
        displays: [DisplayOption]
    ) -> Int? {
        guard let preferredID else { return nil }
        if let exact = displays.firstIndex(where: { $0.id == preferredID }) {
            return exact
        }
        if let preferredName, !preferredName.isEmpty,
           let byName = displays.firstIndex(where: { $0.name == preferredName }) {
            return byName
        }
        return nil
    }

    /// 切换指定显示器（id 为 nil 表示跟随鼠标所在屏幕）
    func selectDisplay(id: UInt32?, name: String?) {
        preferredDisplayID = id
        preferredDisplayName = id == nil ? nil : name
        if let id {
            UserDefaults.standard.set(NSNumber(value: id), forKey: "ClipLine.preferredDisplayID")
            UserDefaults.standard.set(name, forKey: "ClipLine.preferredDisplayName")
            showToast("已指定显示器：\(name ?? "外接屏")")
        } else {
            UserDefaults.standard.removeObject(forKey: "ClipLine.preferredDisplayID")
            UserDefaults.standard.removeObject(forKey: "ClipLine.preferredDisplayName")
            showToast("已切换：跟随鼠标所在屏幕")
        }
        onDisplayPreferenceChanged?()
    }

    /// 解析当前应显示面板的目标 NSScreen（优先指定显示器，断开时自动降级跟随鼠标）
    func resolveTargetScreen(mouseLocation: NSPoint = NSEvent.mouseLocation) -> NSScreen {
        let screens = NSScreen.screens
        guard !screens.isEmpty else {
            return NSScreen.main!
        }
        let options = Self.availableDisplays()
        if let idx = Self.resolvePreferredDisplayIndex(
            preferredID: preferredDisplayID,
            preferredName: preferredDisplayName,
            displays: options
        ), screens.indices.contains(idx) {
            return screens[idx]
        }
        return screens.first(where: { NSMouseInRect(mouseLocation, $0.frame, false) })
            ?? NSScreen.main
            ?? screens[0]
    }

    // MARK: - CRUD

    func item(for id: UUID) -> TaskItem? {
        items.first(where: { $0.id == id })
    }

    @discardableResult
    func addTask(
        title: String = "",
        body: String = "",
        image: NSImage? = nil,
        priority: TaskPriority = .normal,
        checklist: [ChecklistItem] = [],
        reminderMinutes: Int? = nil,
        reminderDate: Date? = nil
    ) -> TaskItem? {
        let cleanTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanBody = body.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanTitle.isEmpty || !cleanBody.isEmpty || image != nil || !checklist.isEmpty else { return nil }

        let id = UUID()
        var savedFileName: String? = nil
        if let image {
            savedFileName = saveImage(image, id: id)
        }

        let targetReminder: Date?
        if let reminderDate {
            targetReminder = reminderDate
        } else if let mins = reminderMinutes, mins > 0 {
            targetReminder = Date().addingTimeInterval(TimeInterval(mins * 60))
        } else {
            targetReminder = nil
        }

        // 新建任务默认排在最右侧（最后）
        let maxOrder = items.filter { !$0.isCompleted }.map(\.sortOrder).max() ?? 0
        let item = TaskItem(
            id: id,
            title: cleanTitle,
            body: cleanBody,
            imageFileName: savedFileName,
            priority: priority,
            checklist: checklist,
            sortOrder: maxOrder + 1,
            createdAt: Date(),
            completedAt: nil,
            reminderAt: targetReminder,
            reminderFired: false
        )
        items.append(item)
        showingHistory = false
        save()
        return item
    }

    func updateTask(id: UUID, title: String, body: String) {
        guard let idx = items.firstIndex(where: { $0.id == id }) else { return }
        items[idx].title = title.trimmingCharacters(in: .whitespacesAndNewlines)
        items[idx].body = body.trimmingCharacters(in: .whitespacesAndNewlines)
        save()
    }

    // MARK: - 卡片拖拽排序

    func moveActiveTask(fromID: UUID, toID: UUID) {
        guard fromID != toID else { return }
        var ordered = items.filter { !$0.isCompleted }.sorted { $0.sortOrder < $1.sortOrder }
        guard let fromIdx = ordered.firstIndex(where: { $0.id == fromID }),
              let toIdx = ordered.firstIndex(where: { $0.id == toID }) else { return }

        let moved = ordered.remove(at: fromIdx)
        ordered.insert(moved, at: toIdx)

        for (offset, entry) in ordered.enumerated() {
            if let realIdx = items.firstIndex(where: { $0.id == entry.id }) {
                items[realIdx].sortOrder = Double(offset)
            }
        }
        save()
    }

    // MARK: - 子待办清单（Checklist）

    /// 按换行拆分多条子步骤文本（自动去除每行首尾空白并过滤空行）
    static func parseChecklistLines(_ rawText: String) -> [String] {
        rawText
            .components(separatedBy: .newlines)
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
    }

    /// 批量新增子步骤（单次持久化，兼容单行与多行换行输入）
    @discardableResult
    func addChecklistItems(taskID: UUID, rawText: String) -> [ChecklistItem] {
        let lines = Self.parseChecklistLines(rawText)
        guard !lines.isEmpty,
              let idx = items.firstIndex(where: { $0.id == taskID }) else { return [] }
        let created = lines.map { ChecklistItem(text: $0) }
        items[idx].checklist.append(contentsOf: created)
        save()
        return created
    }

    func addChecklistItem(taskID: UUID, text: String) {
        addChecklistItems(taskID: taskID, rawText: text)
    }

    func toggleChecklistItem(taskID: UUID, stepID: UUID) {
        guard let idx = items.firstIndex(where: { $0.id == taskID }),
              let stepIdx = items[idx].checklist.firstIndex(where: { $0.id == stepID }) else { return }
        items[idx].checklist[stepIdx].isDone.toggle()
        save()
    }

    /// 设置单个子步骤的完成百分比（0~100）
    func setChecklistItemProgress(taskID: UUID, stepID: UUID, progress: Int) {
        guard let idx = items.firstIndex(where: { $0.id == taskID }),
              let stepIdx = items[idx].checklist.firstIndex(where: { $0.id == stepID }) else { return }
        items[idx].checklist[stepIdx].progress = min(max(progress, 0), 100)
        save()
    }

    func deleteChecklistItem(taskID: UUID, stepID: UUID) {
        guard let idx = items.firstIndex(where: { $0.id == taskID }) else { return }
        items[idx].checklist.removeAll { $0.id == stepID }
        save()
    }

    /// 调整同一便签内子步骤的排列顺序并立即落盘
    func moveChecklistItem(taskID: UUID, fromID: UUID, toID: UUID) {
        guard fromID != toID,
              let idx = items.firstIndex(where: { $0.id == taskID }),
              let fromIdx = items[idx].checklist.firstIndex(where: { $0.id == fromID }),
              let toIdx = items[idx].checklist.firstIndex(where: { $0.id == toID }) else { return }
        let moved = items[idx].checklist.remove(at: fromIdx)
        items[idx].checklist.insert(moved, at: toIdx)
        save()
    }

    // MARK: - 图片与优先级

    func attachImage(id: UUID, image: NSImage) {
        guard let idx = items.firstIndex(where: { $0.id == id }) else { return }
        if let oldFile = items[idx].imageFileName {
            try? FileManager.default.removeItem(at: imagesDirectoryURL.appendingPathComponent(oldFile))
            imageCache.removeValue(forKey: oldFile)
        }
        if let fileName = saveImage(image, id: UUID()) {
            items[idx].imageFileName = fileName
            save()
            showToast("已添加图片到便签")
        }
    }

    func removeImage(id: UUID) {
        guard let idx = items.firstIndex(where: { $0.id == id }) else { return }
        if let oldFile = items[idx].imageFileName {
            try? FileManager.default.removeItem(at: imagesDirectoryURL.appendingPathComponent(oldFile))
            imageCache.removeValue(forKey: oldFile)
            items[idx].imageFileName = nil
            save()
            showToast("已移除便签图片")
        }
    }

    func cyclePriority(id: UUID) {
        guard let idx = items.firstIndex(where: { $0.id == id }) else { return }
        items[idx].priority = items[idx].priority.next
        save()
    }

    // MARK: - 提醒（相对倒计时 + 指定具体时间点）

    func setReminder(id: UUID, minutesFromNow: Int?) {
        guard let idx = items.firstIndex(where: { $0.id == id }) else { return }
        if let mins = minutesFromNow, mins > 0 {
            items[idx].reminderAt = Date().addingTimeInterval(TimeInterval(mins * 60))
            items[idx].reminderFired = false
            if mins % 1440 == 0 {
                showToast("已设置 \(mins / 1440) 天后提醒")
            } else if mins % 60 == 0 {
                showToast("已设置 \(mins / 60) 小时后提醒")
            } else {
                showToast("已设置 \(mins) 分钟后提醒")
            }
        } else {
            items[idx].reminderAt = nil
            items[idx].reminderFired = false
            showToast("已取消提醒")
        }
        save()
    }

    func setReminder(id: UUID, exactDate: Date?) {
        guard let idx = items.firstIndex(where: { $0.id == id }) else { return }
        if let exactDate {
            items[idx].reminderAt = exactDate
            items[idx].reminderFired = false
            let fmt = DateFormatter()
            fmt.dateFormat = "MM-dd HH:mm"
            showToast("已设提醒：\(fmt.string(from: exactDate))")
        } else {
            items[idx].reminderAt = nil
            items[idx].reminderFired = false
            showToast("已取消提醒")
        }
        save()
    }

    func completeTask(id: UUID) {
        guard let idx = items.firstIndex(where: { $0.id == id }) else { return }
        items[idx].completedAt = Date()
        save()
        showToast("已移入历史记录")
    }

    func restoreTask(id: UUID) {
        guard let idx = items.firstIndex(where: { $0.id == id }) else { return }
        let minOrder = items.filter { !$0.isCompleted }.map(\.sortOrder).min() ?? 0
        items[idx].completedAt = nil
        items[idx].reminderFired = false
        items[idx].sortOrder = minOrder - 1
        save()
        showToast("已恢复为待办")
    }

    func deleteTask(id: UUID) {
        guard let idx = items.firstIndex(where: { $0.id == id }) else { return }
        if let fileName = items[idx].imageFileName {
            let fileURL = imagesDirectoryURL.appendingPathComponent(fileName)
            try? FileManager.default.removeItem(at: fileURL)
            imageCache.removeValue(forKey: fileName)
        }
        items.remove(at: idx)
        save()
    }

    func clearCompleted() {
        let toDelete = items.filter { $0.isCompleted }
        for item in toDelete {
            if let fileName = item.imageFileName {
                let fileURL = imagesDirectoryURL.appendingPathComponent(fileName)
                try? FileManager.default.removeItem(at: fileURL)
                imageCache.removeValue(forKey: fileName)
            }
        }
        items.removeAll { $0.isCompleted }
        save()
        showToast("已清空已完成记录")
    }

    // MARK: - 剪贴板、选图与图片读写

    func clipboardImage() -> NSImage? {
        extractImage(from: NSPasteboard.general)
    }

    func pickImageFromDisk(completion: @escaping (NSImage) -> Void) {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.image]
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = false
        panel.message = "选择要放入便签的图片"
        NSApp.activate(ignoringOtherApps: true)
        if panel.runModal() == .OK, let url = panel.url, let img = NSImage(contentsOf: url) {
            completion(img)
        }
    }

    @discardableResult
    func pasteFromClipboard() -> Bool {
        let pb = NSPasteboard.general

        if let img = extractImage(from: pb) {
            addTask(title: "", body: "", image: img, priority: .normal)
            showToast("已粘贴截图便签")
            return true
        }

        if let str = pb.string(forType: .string) {
            let trimmed = str.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty {
                let lines = trimmed.components(separatedBy: .newlines)
                if lines.count > 1 {
                    let first = lines[0].trimmingCharacters(in: .whitespaces)
                    let rest = lines.dropFirst().joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
                    addTask(title: first, body: rest, image: nil, priority: .normal)
                } else {
                    addTask(title: trimmed, body: "", image: nil, priority: .normal)
                }
                showToast("已粘贴文字便签")
                return true
            }
        }

        showToast("剪贴板暂无文字或图片")
        return false
    }

    private func extractImage(from pasteboard: NSPasteboard) -> NSImage? {
        if let urls = pasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] {
            for url in urls {
                if let img = NSImage(contentsOf: url) {
                    return img
                }
            }
        }
        if let img = NSImage(pasteboard: pasteboard), img.isValid {
            return img
        }
        return nil
    }

    func loadImage(for item: TaskItem) -> NSImage? {
        guard let fileName = item.imageFileName else { return nil }
        if let cached = imageCache[fileName] {
            return cached
        }
        let url = imagesDirectoryURL.appendingPathComponent(fileName)
        guard let img = NSImage(contentsOf: url) else { return nil }
        imageCache[fileName] = img
        return img
    }

    private func saveImage(_ image: NSImage, id: UUID) -> String? {
        guard let tiff = image.tiffRepresentation,
              let bitmap = NSBitmapImageRep(data: tiff),
              let pngData = bitmap.representation(using: .png, properties: [:]) else {
            return nil
        }
        let fileName = "\(id.uuidString).png"
        let url = imagesDirectoryURL.appendingPathComponent(fileName)
        do {
            try pngData.write(to: url, options: .atomic)
            imageCache[fileName] = image
            return fileName
        } catch {
            return nil
        }
    }

    // MARK: - 持久化

    func save() {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        encoder.dateEncodingStrategy = .iso8601
        guard let data = try? encoder.encode(items) else { return }
        try? data.write(to: tasksFileURL, options: .atomic)
    }

    func load() {
        guard let data = try? Data(contentsOf: tasksFileURL) else { return }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        if let decoded = try? decoder.decode([TaskItem].self, from: data) {
            items = decoded
        }
    }

    // MARK: - 定时检查与通知

    private func startTicker() {
        tickTimer = Timer.scheduledTimer(withTimeInterval: 5.0, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.checkReminders(currentTime: Date())
            }
        }
    }

    func checkReminders(currentTime: Date = Date()) {
        now = currentTime
        var mutated = false
        for idx in items.indices {
            let item = items[idx]
            guard !item.isCompleted,
                  !item.reminderFired,
                  let reminderAt = item.reminderAt,
                  reminderAt <= currentTime else {
                continue
            }
            items[idx].reminderFired = true
            mutated = true
            let triggered = items[idx]
            sendSystemNotification(for: triggered)
            onReminderTriggered?(triggered)
        }
        if mutated {
            save()
        }
    }

    private func sendSystemNotification(for item: TaskItem) {
        guard Bundle.main.bundleIdentifier != nil,
              !CommandLine.arguments.contains("--self-test") else { return }
        NSSound(named: NSSound.Name("Glass"))?.play()
        let content = UNMutableNotificationContent()
        content.title = "ClipLine 临时任务提醒"
        content.body = item.notificationSummary
        content.sound = .default

        let request = UNNotificationRequest(
            identifier: "clipline-\(item.id.uuidString)",
            content: content,
            trigger: nil
        )
        UNUserNotificationCenter.current().add(request)
    }

    func showToast(_ message: String) {
        toastMessage = message
        Task { @MainActor in
            try? await Task.sleep(nanoseconds: 2_000_000_000)
            if toastMessage == message {
                toastMessage = nil
            }
        }
    }
}
