import AppKit
import SwiftUI
import Foundation

/// 可选显示器快照（供菜单栏与左侧快捷菜单展示）
struct DisplayOption: Identifiable, Equatable {
    let id: UInt32
    let name: String
    let isPrimary: Bool
    let width: Int
    let height: Int

    var label: String {
        let suffix = isPrimary ? " · 主屏" : ""
        return "\(name) (\(width)×\(height))\(suffix)"
    }
}

extension NSScreen {
    /// 获取系统显示器唯一标识（CGDirectDisplayID）
    var displayID: UInt32 {
        (deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value ?? 0
    }
}

/// 便签栏停靠显示位置（支持屏幕四边任意区域）
enum DockEdge: String, Codable, CaseIterable {
    case top
    case bottom
    case left
    case right

    var label: String {
        switch self {
        case .top: return "顶部（默认）"
        case .bottom: return "底部"
        case .left: return "左侧"
        case .right: return "右侧"
        }
    }

    var shortLabel: String {
        switch self {
        case .top: return "顶部"
        case .bottom: return "底部"
        case .left: return "左侧"
        case .right: return "右侧"
        }
    }

    var isVertical: Bool {
        self == .left || self == .right
    }
}

/// 鼠标悬停触发边缘（默认跟随显示位置，也可自由指定任意一边）
enum HoverEdge: String, Codable, CaseIterable {
    case followDock
    case top
    case bottom
    case left
    case right

    var label: String {
        switch self {
        case .followDock: return "跟随显示位置（默认）"
        case .top: return "屏幕顶边"
        case .bottom: return "屏幕底边"
        case .left: return "屏幕左边"
        case .right: return "屏幕右边"
        }
    }

    func resolved(with dockEdge: DockEdge) -> DockEdge {
        switch self {
        case .followDock: return dockEdge
        case .top: return .top
        case .bottom: return .bottom
        case .left: return .left
        case .right: return .right
        }
    }
}

/// 边缘鼠标悬停触发热区范围（支持避开角落关闭按钮与多工具防冲突）
enum TopHoverMode: String, CaseIterable {
    case safeCenter
    case full
    case leftHalf
    case rightHalf
    case disabled

    var label: String {
        switch self {
        case .safeCenter: return "居中触发（避开角落按钮）"
        case .full: return "整边全宽触发"
        case .leftHalf: return "前半区触发（左半/上半）"
        case .rightHalf: return "后半区触发（右半/下半）"
        case .disabled: return "关闭悬停（仅 ⌃⌥N / 小挂件唤出）"
        }
    }
}

/// 任务优先级，决定木夹子颜色
enum TaskPriority: String, Codable, CaseIterable {
    case normal
    case medium
    case urgent

    var label: String {
        switch self {
        case .normal: return "普通"
        case .medium: return "重要"
        case .urgent: return "紧急"
        }
    }

    var next: TaskPriority {
        switch self {
        case .normal: return .medium
        case .medium: return .urgent
        case .urgent: return .normal
        }
    }

    var clipColor: Color {
        switch self {
        case .normal: return Color(red: 0.78, green: 0.61, blue: 0.43)
        case .medium: return Color(red: 0.92, green: 0.60, blue: 0.22)
        case .urgent: return Color(red: 0.89, green: 0.31, blue: 0.29)
        }
    }

    var clipShadowColor: Color {
        switch self {
        case .normal: return Color(red: 0.56, green: 0.41, blue: 0.26)
        case .medium: return Color(red: 0.68, green: 0.40, blue: 0.11)
        case .urgent: return Color(red: 0.63, green: 0.17, blue: 0.16)
        }
    }

    var accentStripe: Color? {
        switch self {
        case .normal: return nil
        case .medium: return Color(red: 0.95, green: 0.66, blue: 0.25)
        case .urgent: return Color(red: 0.94, green: 0.33, blue: 0.31)
        }
    }
}

/// 提醒重复周期（支持单次、每天与每个工作日）
enum ReminderRepeat: String, Codable, CaseIterable, Identifiable {
    case none
    case daily
    case weekdays

    var id: String { rawValue }

    var label: String {
        switch self {
        case .none: return "不重复"
        case .daily: return "每天"
        case .weekdays: return "工作日"
        }
    }

    var shortBadge: String? {
        switch self {
        case .none: return nil
        case .daily: return "每天"
        case .weekdays: return "工作日"
        }
    }

    /// 计算下一次触发时间（保留原时分；工作日自动跳过周六与周日）
    func nextTriggerDate(from base: Date, now: Date = Date(), calendar: Calendar = .current) -> Date? {
        guard self != .none else { return nil }
        var candidate = base
        for _ in 0..<14 {
            guard let next = calendar.date(byAdding: .day, value: 1, to: candidate) else { return nil }
            candidate = next
            if candidate <= now { continue }
            if self == .weekdays {
                let wd = calendar.component(.weekday, from: candidate)
                if wd == 1 || wd == 7 { continue }
            }
            return candidate
        }
        return nil
    }
}

/// 外观主题模式（深色毛玻璃 / 浅色便利贴 / 跟随系统）
enum ThemeMode: String, Codable, CaseIterable {
    case dark
    case light
    case system

    var label: String {
        switch self {
        case .dark: return "深色毛玻璃（默认）"
        case .light: return "浅色便利贴"
        case .system: return "跟随系统"
        }
    }

    /// 解析当前是否应呈现浅色主题
    func resolvedIsLight(effectiveAppearance: NSAppearance? = NSApp?.effectiveAppearance) -> Bool {
        switch self {
        case .dark: return false
        case .light: return true
        case .system:
            guard let match = effectiveAppearance?.bestMatch(from: [.darkAqua, .aqua]) else { return false }
            return match == .aqua
        }
    }
}

/// 全局呼出快捷键预设（支持安全切换与关闭，避免与其他工具热键冲突）
enum HotKeyPreset: String, Codable, CaseIterable {
    case ctrlOptN = "ctrl_opt_n"
    case ctrlOptC = "ctrl_opt_c"
    case optSpace = "opt_space"
    case cmdShiftN = "cmd_shift_n"
    case disabled = "disabled"

    var label: String {
        switch self {
        case .ctrlOptN: return "⌃⌥N（默认）"
        case .ctrlOptC: return "⌃⌥C"
        case .optSpace: return "⌥Space"
        case .cmdShiftN: return "⌘⇧N"
        case .disabled: return "关闭全局快捷键"
        }
    }

    var shortDisplay: String {
        switch self {
        case .ctrlOptN: return "⌃⌥N"
        case .ctrlOptC: return "⌃⌥C"
        case .optSpace: return "⌥Space"
        case .cmdShiftN: return "⌘⇧N"
        case .disabled: return "已关闭"
        }
    }
}

/// 可自定义的新建便签模板（含默认「需求 / 事项」与用户自建模板）
struct CustomTemplate: Identifiable, Codable, Equatable {
    var id: String
    var name: String
    var steps: [String]

    static let defaults: [CustomTemplate] = [
        CustomTemplate(id: "requirement", name: "需求", steps: ["设计评审", "开发", "代码评审"]),
        CustomTemplate(id: "matter", name: "事项", steps: [])
    ]

    var checklistItems: [ChecklistItem] {
        steps
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .map { ChecklistItem(text: $0) }
    }
}

/// 新建便签类型模板（保留旧枚举别名以兼容自测与外部调用）
enum TaskTemplate: String, CaseIterable, Identifiable {
    case requirement = "需求"
    case matter = "事项"

    var id: String { rawValue }

    var defaultChecklist: [ChecklistItem] {
        switch self {
        case .requirement:
            return ["设计评审", "开发", "代码评审"].map { ChecklistItem(text: $0) }
        case .matter:
            return []
        }
    }
}

/// 便签内的极简子待办步骤（支持单步 0%~100% 进度）
struct ChecklistItem: Identifiable, Codable, Equatable {
    var id: UUID
    var text: String
    var progress: Int

    var isDone: Bool {
        get { progress >= 100 }
        set { progress = newValue ? 100 : 0 }
    }

    enum CodingKeys: String, CodingKey {
        case id, text, progress, isDone
    }

    init(id: UUID = UUID(), text: String, isDone: Bool = false, progress: Int? = nil) {
        self.id = id
        self.text = text
        let raw = progress ?? (isDone ? 100 : 0)
        self.progress = min(max(raw, 0), 100)
    }

    // 兼容旧版只有 isDone 字段的 tasks.json
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(UUID.self, forKey: .id)
        text = try c.decode(String.self, forKey: .text)
        if let savedProgress = try c.decodeIfPresent(Int.self, forKey: .progress) {
            progress = min(max(savedProgress, 0), 100)
        } else {
            let done = try c.decodeIfPresent(Bool.self, forKey: .isDone) ?? false
            progress = done ? 100 : 0
        }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(text, forKey: .text)
        try c.encode(progress, forKey: .progress)
        try c.encode(isDone, forKey: .isDone)
    }
}

/// 单条临时任务便签数据模型（支持标题 + 正文 + 图片 + 子清单 + 拖拽排序 + 精确时间）
struct TaskItem: Identifiable, Codable, Equatable {
    var id: UUID
    var title: String
    var body: String
    var imageFileName: String?
    var priority: TaskPriority
    var checklist: [ChecklistItem]
    var sortOrder: Double
    var createdAt: Date
    var completedAt: Date?
    var reminderAt: Date?
    var reminderRepeat: ReminderRepeat
    var reminderFired: Bool
    var tiltAngle: Double

    enum CodingKeys: String, CodingKey {
        case id, title, body, imageFileName, priority, checklist, sortOrder, createdAt, completedAt, reminderAt, reminderRepeat, reminderFired, tiltAngle
    }

    init(
        id: UUID = UUID(),
        title: String = "",
        body: String = "",
        imageFileName: String? = nil,
        priority: TaskPriority = .normal,
        checklist: [ChecklistItem] = [],
        sortOrder: Double? = nil,
        createdAt: Date = Date(),
        completedAt: Date? = nil,
        reminderAt: Date? = nil,
        reminderRepeat: ReminderRepeat = .none,
        reminderFired: Bool = false,
        tiltAngle: Double? = nil
    ) {
        self.id = id
        self.title = title
        self.body = body
        self.imageFileName = imageFileName
        self.priority = priority
        self.checklist = checklist
        self.sortOrder = sortOrder ?? -createdAt.timeIntervalSince1970
        self.createdAt = createdAt
        self.completedAt = completedAt
        self.reminderAt = reminderAt
        self.reminderRepeat = reminderRepeat
        self.reminderFired = reminderFired
        if let tiltAngle {
            self.tiltAngle = tiltAngle
        } else {
            let seed = Int(id.uuidString.unicodeScalars.reduce(0) { $0 + Int($1.value) })
            let bucket = (seed % 7) - 3
            self.tiltAngle = Double(bucket) * 0.52
        }
    }

    // 兼容旧版缺少 body / checklist / sortOrder 字段的 tasks.json
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(UUID.self, forKey: .id)
        title = try c.decodeIfPresent(String.self, forKey: .title) ?? ""
        body = try c.decodeIfPresent(String.self, forKey: .body) ?? ""
        imageFileName = try c.decodeIfPresent(String.self, forKey: .imageFileName)
        priority = try c.decodeIfPresent(TaskPriority.self, forKey: .priority) ?? .normal
        checklist = try c.decodeIfPresent([ChecklistItem].self, forKey: .checklist) ?? []
        let created = try c.decodeIfPresent(Date.self, forKey: .createdAt) ?? Date()
        createdAt = created
        sortOrder = try c.decodeIfPresent(Double.self, forKey: .sortOrder) ?? -created.timeIntervalSince1970
        completedAt = try c.decodeIfPresent(Date.self, forKey: .completedAt)
        reminderAt = try c.decodeIfPresent(Date.self, forKey: .reminderAt)
        reminderRepeat = try c.decodeIfPresent(ReminderRepeat.self, forKey: .reminderRepeat) ?? .none
        reminderFired = try c.decodeIfPresent(Bool.self, forKey: .reminderFired) ?? false
        tiltAngle = try c.decodeIfPresent(Double.self, forKey: .tiltAngle) ?? 0
    }

    var isCompleted: Bool {
        completedAt != nil
    }

    var checklistProgressRatio: Double? {
        guard !checklist.isEmpty else { return nil }
        let total = checklist.reduce(0) { $0 + $1.progress }
        return Double(total) / Double(checklist.count * 100)
    }

    var checklistProgressPercent: Int? {
        guard let ratio = checklistProgressRatio else { return nil }
        return Int((ratio * 100).rounded())
    }

    var checklistProgressText: String? {
        guard let percent = checklistProgressPercent else { return nil }
        let done = checklist.filter(\.isDone).count
        return "\(done)/\(checklist.count) · \(percent)%"
    }

    var notificationSummary: String {
        if !title.isEmpty { return title }
        if !body.isEmpty { return body }
        if let firstStep = checklist.first?.text { return firstStep }
        return "有一张待处理的图片便签已到期"
    }

    func matches(query: String) -> Bool {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return true }
        if title.lowercased().contains(q) || body.lowercased().contains(q) {
            return true
        }
        return checklist.contains { $0.text.lowercased().contains(q) }
    }

    func isReminderDue(now: Date) -> Bool {
        guard let reminderAt, !isCompleted else { return false }
        return reminderAt <= now
    }

    private static let shortTimeFormatter: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "MM-dd HH:mm:ss"
        return f
    }()

    private static let fullTimeFormatter: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd HH:mm:ss"
        return f
    }()

    private static let reminderDateFormatter: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "MM-dd HH:mm"
        return f
    }()

    var createdTimeText: String {
        Self.shortTimeFormatter.string(from: createdAt)
    }

    var createdFullTimeText: String {
        Self.fullTimeFormatter.string(from: createdAt)
    }

    var completedTimeText: String? {
        guard let completedAt else { return nil }
        return Self.shortTimeFormatter.string(from: completedAt)
    }

    var completedFullTimeText: String? {
        guard let completedAt else { return nil }
        return Self.fullTimeFormatter.string(from: completedAt)
    }

    var reminderExactTimeText: String? {
        guard let reminderAt else { return nil }
        return Self.reminderDateFormatter.string(from: reminderAt)
    }

    func relativeTimeText(now: Date) -> String {
        let reference = completedAt ?? createdAt
        let seconds = max(0, Int(now.timeIntervalSince(reference)))
        if seconds < 60 { return "刚刚" }
        let minutes = seconds / 60
        if minutes < 60 { return "\(minutes) 分钟前" }
        let hours = minutes / 60
        if hours < 24 { return "\(hours) 小时前" }
        let days = hours / 24
        return "\(days) 天前"
    }

    func reminderText(now: Date) -> String? {
        guard let reminderAt, !isCompleted else { return nil }
        let suffix = reminderRepeat.shortBadge.map { " · \($0)" } ?? ""
        let remaining = Int(reminderAt.timeIntervalSince(now))
        if remaining <= 0 { return "已到期\(suffix)" }
        let minutes = (remaining + 59) / 60
        if minutes < 60 { return "剩 \(minutes) 分\(suffix)" }
        let hours = minutes / 60
        if hours < 24 {
            let remMin = minutes % 60
            return remMin == 0 ? "剩 \(hours) 小时\(suffix)" : "剩 \(hours)h\(remMin)m\(suffix)"
        }
        let days = hours / 24
        let remHours = hours % 24
        return remHours == 0 ? "剩 \(days)天\(suffix)" : "剩 \(days)天\(remHours)h\(suffix)"
    }
}

/// 根据浅色/深色主题提供统一调色板（确保深色毛玻璃与浅色便利贴均具清晰对比度）
struct ClipPalette {
    let isLight: Bool

    var cardBg: Color { isLight ? Color(red: 1.0, green: 0.985, blue: 0.935) : Color(red: 0.135, green: 0.145, blue: 0.168) }
    var cardBorder: Color { isLight ? Color(red: 0.68, green: 0.56, blue: 0.36).opacity(0.32) : Color.white.opacity(0.08) }
    var cardHoverBorder: Color { isLight ? Color(red: 0.62, green: 0.48, blue: 0.28).opacity(0.55) : Color.white.opacity(0.18) }
    var menuBg: Color { isLight ? Color(red: 0.99, green: 0.975, blue: 0.935).opacity(0.97) : Color(red: 0.135, green: 0.145, blue: 0.168).opacity(0.96) }
    var menuItemBg: Color { isLight ? Color.black.opacity(0.045) : Color.white.opacity(0.05) }
    var primaryText: Color { isLight ? Color(red: 0.14, green: 0.15, blue: 0.18) : Color(red: 0.93, green: 0.94, blue: 0.96) }
    var secondaryText: Color { isLight ? Color(red: 0.36, green: 0.38, blue: 0.43) : Color(red: 0.68, green: 0.71, blue: 0.76) }
    var mutedText: Color { isLight ? Color(red: 0.50, green: 0.50, blue: 0.52) : Color(white: 0.48) }
    var subtleFill: Color { isLight ? Color.black.opacity(0.055) : Color.white.opacity(0.07) }
    var detailBg: Color { isLight ? Color(red: 0.985, green: 0.97, blue: 0.93).opacity(0.94) : Color(red: 0.11, green: 0.12, blue: 0.15).opacity(0.84) }
    var divider: Color { isLight ? Color.black.opacity(0.10) : Color.white.opacity(0.08) }
    var resizePill: Color { isLight ? Color.black.opacity(0.28) : Color.white.opacity(0.22) }
    var resizePillActive: Color { isLight ? Color.black.opacity(0.58) : Color.white.opacity(0.65) }
    var actionCircleBg: Color { isLight ? Color.white.opacity(0.88) : Color.black.opacity(0.55) }
    var actionCircleBorder: Color { isLight ? Color.black.opacity(0.12) : Color.white.opacity(0.12) }
}
