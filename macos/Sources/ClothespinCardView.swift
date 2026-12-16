import SwiftUI
import AppKit
import UniformTypeIdentifiers

/// 原生 macOS 毛玻璃背景封装
struct VisualEffectBlur: NSViewRepresentable {
    var material: NSVisualEffectView.Material = .hudWindow
    var blendingMode: NSVisualEffectView.BlendingMode = .behindWindow
    var state: NSVisualEffectView.State = .active

    func makeNSView(context: Context) -> NSVisualEffectView {
        let view = NSVisualEffectView()
        view.material = material
        view.blendingMode = blendingMode
        view.state = state
        return view
    }

    func updateNSView(_ nsView: NSVisualEffectView, context: Context) {
        nsView.material = material
        nsView.blendingMode = blendingMode
        nsView.state = state
    }
}

/// 还原 Tendedero 质感的木夹子（直接从屏幕顶边垂下，点击切换优先级）
struct ClothespinView: View {
    let priority: TaskPriority
    let onTap: () -> Void

    var body: some View {
        Button(action: onTap) {
            ZStack {
                RoundedRectangle(cornerRadius: 2.5, style: .continuous)
                    .fill(Color.black.opacity(0.45))
                    .frame(width: 11, height: 22)
                    .blur(radius: 2)
                    .offset(x: 0.5, y: 2)

                RoundedRectangle(cornerRadius: 2.2, style: .continuous)
                    .fill(
                        LinearGradient(
                            stops: [
                                .init(color: priority.clipColor, location: 0.0),
                                .init(color: priority.clipColor.opacity(0.92), location: 0.55),
                                .init(color: priority.clipShadowColor, location: 1.0)
                            ],
                            startPoint: .leading,
                            endPoint: .trailing
                        )
                    )
                    .frame(width: 11, height: 24)
                    .overlay(
                        RoundedRectangle(cornerRadius: 2.2, style: .continuous)
                            .stroke(Color.black.opacity(0.22), lineWidth: 0.5)
                    )

                Rectangle()
                    .fill(
                        LinearGradient(
                            colors: [Color.white.opacity(0.65), Color.black.opacity(0.35)],
                            startPoint: .top,
                            endPoint: .bottom
                        )
                    )
                    .frame(width: 11.4, height: 2.2)
                    .offset(y: -1)

                Rectangle()
                    .fill(Color.black.opacity(0.20))
                    .frame(width: 0.9, height: 9)
                    .offset(y: 6.5)
            }
        }
        .buttonStyle(.plain)
        .help("优先级：\(priority.label)（点击切换）")
    }
}

/// 极简哑光深灰悬浮卡片（对齐 Tendedero 美学，支持子清单进度、拖入图片、拖拽排序与精准提醒）
struct ClothespinCardView: View {
    @ObservedObject var store: TaskStore
    let item: TaskItem

    @State private var isHovering = false
    @State private var isDropTargeted = false
    @State private var showReminderPopover = false

    private var isDragging: Bool {
        store.draggingTaskID == item.id
    }

    private var isDue: Bool {
        item.isReminderDue(now: store.now)
    }

    private var cardImage: NSImage? {
        store.loadImage(for: item)
    }

    private var isImageFocused: Bool {
        cardImage != nil && item.body.isEmpty && item.checklist.isEmpty
    }

    var body: some View {
        ZStack(alignment: .top) {
            Group {
                if let img = cardImage, isImageFocused {
                    framedImageCard(img)
                } else {
                    matteTextCard
                }
            }
            .padding(.top, 10)

            ClothespinView(priority: item.priority) {
                store.cyclePriority(id: item.id)
            }
            .zIndex(3)
        }
        .rotationEffect(.degrees(isHovering || isDropTargeted || showReminderPopover || isDragging ? 0 : item.tiltAngle))
        .scaleEffect(isDragging ? 1.04 : (isHovering || isDropTargeted || showReminderPopover ? 1.02 : 1.0))
        .animation(.spring(response: 0.25, dampingFraction: 0.8), value: isHovering)
        .animation(.spring(response: 0.2, dampingFraction: 0.82), value: isDragging)
        .onHover { hovering in
            isHovering = hovering
        }
        .onChange(of: showReminderPopover) { _, newValue in
            store.activePopoverCount = max(0, store.activePopoverCount + (newValue ? 1 : -1))
            if newValue {
                NSApp.activate(ignoringOtherApps: true)
            }
        }
        .onDrop(of: [.fileURL, .image], isTargeted: $isDropTargeted) { providers in
            handleCardImageDrop(providers: providers)
        }
    }

    // MARK: - 窄黑边相框式图片卡

    private func framedImageCard(_ img: NSImage) -> some View {
        ZStack(alignment: .bottomLeading) {
            Image(nsImage: img)
                .resizable()
                .scaledToFill()
                .frame(width: store.cardWidth - 10, height: store.cardHeight - 10)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                .padding(5)

            LinearGradient(
                colors: [.clear, Color.black.opacity(0.76)],
                startPoint: .top,
                endPoint: .bottom
            )
            .frame(height: item.isCompleted ? 58 : 48)
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            .padding(5)

            HStack(alignment: .bottom, spacing: 4) {
                VStack(alignment: .leading, spacing: 1.5) {
                    if !item.title.isEmpty {
                        Text(item.title)
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundColor(.white)
                            .lineLimit(2)
                    }
                    if let doneTime = item.completedTimeText {
                        Text("建 \(item.createdTimeText)")
                            .font(.system(size: 9.5, design: .monospaced))
                            .foregroundColor(.white.opacity(0.68))
                        Text("完 \(doneTime)")
                            .font(.system(size: 9.5, design: .monospaced))
                            .foregroundColor(Color(red: 0.45, green: 0.90, blue: 0.60))
                    } else {
                        Text(item.createdTimeText)
                            .font(.system(size: 9.5, design: .monospaced))
                            .foregroundColor(.white.opacity(0.72))
                    }
                }
                Spacer(minLength: 0)
                if let remText = item.reminderText(now: store.now) {
                    reminderBadge(remText)
                }
            }
            .padding(.horizontal, 11)
            .padding(.bottom, 9)
        }
        .frame(width: store.cardWidth, height: store.cardHeight)
        .background(
            RoundedRectangle(cornerRadius: 13, style: .continuous)
                .fill(Color(red: 0.125, green: 0.133, blue: 0.153))
        )
        .overlay(cardBorder)
        .shadow(color: .black.opacity(0.28), radius: 2, x: 0, y: 1)
        .shadow(color: .black.opacity(isHovering ? 0.45 : 0.34), radius: isHovering ? 16 : 11, x: 0, y: isHovering ? 9 : 6)
        .contentShape(Rectangle())
        .onTapGesture {
            store.onOpenNoteWindow?(item.id)
        }
        .overlay(alignment: .topTrailing) {
            topRightActions
                .padding(.top, 10)
                .padding(.trailing, 10)
        }
    }

    // MARK: - 纯哑光深灰文字/图文/子清单卡

    private var matteTextCard: some View {
        VStack(alignment: .leading, spacing: 6) {
            if !item.title.isEmpty {
                let titleColor = item.isCompleted ? Color(white: 0.48) : Color(red: 0.93, green: 0.94, blue: 0.96)
                Text(item.title)
                    .font(.system(size: 13.5, weight: .medium))
                    .foregroundColor(titleColor)
                    .strikethrough(item.isCompleted, color: Color(white: 0.48))
                    .lineSpacing(1.5)
                    .lineLimit(item.body.isEmpty && cardImage == nil && item.checklist.isEmpty ? 5 : 3)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.trailing, 26)
            }

            if let img = cardImage {
                let imgH = max(48, store.cardHeight - (item.title.isEmpty ? 84 : 102))
                Image(nsImage: img)
                    .resizable()
                    .scaledToFill()
                    .frame(width: store.cardWidth - 26, height: imgH)
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            }

            if !item.body.isEmpty {
                Text(item.body)
                    .font(.system(size: 12.2, weight: .regular))
                    .foregroundColor(item.isCompleted ? Color(white: 0.40) : Color(red: 0.68, green: 0.71, blue: 0.76))
                    .strikethrough(item.isCompleted, color: Color(white: 0.40))
                    .lineSpacing(2.5)
                    .lineLimit(cardImage == nil && item.checklist.isEmpty ? max(3, Int((store.cardHeight - 72) / 19)) : 2)
                    .padding(.trailing, item.title.isEmpty ? 26 : 0)
            }

            // 卡片内紧凑子清单预览（完整展示全部子步骤，超出卡片剩余高度时可滚动，点击可直接勾选）
            if !item.checklist.isEmpty {
                ScrollView(.vertical, showsIndicators: false) {
                    VStack(alignment: .leading, spacing: 3) {
                        ForEach(item.checklist) { step in
                            let inProgress = step.progress > 0 && step.progress < 100
                            Button {
                                if !item.isCompleted {
                                    store.toggleChecklistItem(taskID: item.id, stepID: step.id)
                                }
                            } label: {
                                HStack(spacing: 5) {
                                    Image(systemName: step.isDone ? "checkmark.circle.fill" : (inProgress ? "circle.lefthalf.filled" : "circle"))
                                        .font(.system(size: 10))
                                        .foregroundColor(
                                            step.isDone
                                                ? Color(red: 0.36, green: 0.85, blue: 0.54)
                                                : (inProgress ? Color(red: 0.96, green: 0.72, blue: 0.28) : .white.opacity(0.42))
                                        )
                                    Text(step.text)
                                        .font(.system(size: 11))
                                        .foregroundColor(step.isDone ? .white.opacity(0.38) : .white.opacity(0.76))
                                        .strikethrough(step.isDone)
                                        .lineLimit(1)
                                    Spacer(minLength: 2)
                                    if inProgress {
                                        Text("\(step.progress)%")
                                            .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                                            .foregroundColor(Color(red: 0.98, green: 0.76, blue: 0.34))
                                    }
                                }
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .scrollBounceBehavior(.basedOnSize)
                .frame(maxHeight: .infinity, alignment: .top)
                .padding(.top, 1)
            }

            Spacer(minLength: 0)

            footerRow
        }
        .padding(.horizontal, 14)
        .padding(.top, 14)
        .padding(.bottom, 12)
        .frame(width: store.cardWidth, height: store.cardHeight)
        .background(
            RoundedRectangle(cornerRadius: 13, style: .continuous)
                .fill(Color(red: 0.135, green: 0.145, blue: 0.168))
        )
        .overlay(cardBorder)
        .shadow(color: .black.opacity(0.28), radius: 2, x: 0, y: 1)
        .shadow(color: .black.opacity(isHovering ? 0.45 : 0.34), radius: isHovering ? 16 : 11, x: 0, y: isHovering ? 9 : 6)
        .contentShape(Rectangle())
        .onTapGesture {
            store.onOpenNoteWindow?(item.id)
        }
        .overlay(alignment: .topTrailing) {
            topRightActions
                .padding(.top, 10)
                .padding(.trailing, 10)
        }
    }

    private var cardBorder: some View {
        RoundedRectangle(cornerRadius: 13, style: .continuous)
            .stroke(
                isDropTargeted || isDragging
                    ? Color.accentColor
                    : (isDue ? Color(red: 0.92, green: 0.32, blue: 0.30) : Color.white.opacity(isHovering ? 0.18 : 0.07)),
                lineWidth: isDropTargeted || isDragging || isDue ? 1.4 : 0.6
            )
    }

    // MARK: - 右上角极简圆形操作

    @ViewBuilder
    private var topRightActions: some View {
        if item.isCompleted {
            HStack(spacing: 5) {
                circleAction("arrow.uturn.backward", tint: .white.opacity(0.88), help: "恢复为待办") {
                    store.restoreTask(id: item.id)
                }
                circleAction("trash", tint: Color(red: 0.94, green: 0.42, blue: 0.40), help: "永久删除") {
                    store.deleteTask(id: item.id)
                }
            }
        } else if isHovering || isDue || showReminderPopover {
            HStack(spacing: 5) {
                circleAction("bell", tint: item.reminderAt != nil ? (isDue ? .red : .yellow) : .white.opacity(0.82), help: "设置提醒") {
                    NSApp.activate(ignoringOtherApps: true)
                    showReminderPopover.toggle()
                }
                .popover(isPresented: $showReminderPopover, arrowEdge: .bottom) {
                    reminderPopoverContent
                }

                circleAction("checkmark", tint: Color(red: 0.36, green: 0.85, blue: 0.54), help: "标记完成") {
                    store.completeTask(id: item.id)
                }
            }
            .transition(.opacity)
        } else {
            Image(systemName: "eye")
                .font(.system(size: 11, weight: .medium))
                .foregroundColor(.white.opacity(0.28))
                .frame(width: 24, height: 24)
                .background(Circle().fill(Color.black.opacity(0.28)))
        }
    }

    private func circleAction(_ systemName: String, tint: Color, help: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: systemName)
                .font(.system(size: 10.5, weight: .semibold))
                .foregroundColor(tint)
                .frame(width: 24, height: 24)
                .background(Circle().fill(Color.black.opacity(0.55)))
                .overlay(Circle().stroke(Color.white.opacity(0.12), lineWidth: 0.5))
        }
        .buttonStyle(.plain)
        .help(help)
    }

    private var footerRow: some View {
        HStack(alignment: .bottom, spacing: 4) {
            if let doneTime = item.completedTimeText {
                VStack(alignment: .leading, spacing: 2) {
                    Text("建 \(item.createdTimeText)")
                        .font(.system(size: 10, weight: .regular, design: .monospaced))
                        .foregroundColor(Color(white: 0.48))
                    Text("完 \(doneTime)")
                        .font(.system(size: 10, weight: .medium, design: .monospaced))
                        .foregroundColor(Color(red: 0.42, green: 0.85, blue: 0.56).opacity(0.9))
                }
                .help("创建：\(item.createdFullTimeText)\n完成：\(item.completedFullTimeText ?? doneTime)")
            } else {
                Text(item.createdTimeText)
                    .font(.system(size: 10, weight: .regular, design: .monospaced))
                    .foregroundColor(Color(white: 0.48))
                    .lineLimit(1)
                    .help("创建时间：\(item.createdFullTimeText)")
            }

            Spacer(minLength: 2)

            if let percent = item.checklistProgressPercent {
                let isAllDone = percent == 100
                Text("☑ \(percent)%")
                    .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                    .foregroundColor(isAllDone ? Color(red: 0.42, green: 0.88, blue: 0.56) : .white.opacity(0.75))
                    .padding(.horizontal, 5)
                    .padding(.vertical, 1.5)
                    .background(
                        Capsule().fill(isAllDone ? Color(red: 0.22, green: 0.72, blue: 0.44).opacity(0.20) : Color.white.opacity(0.08))
                    )
                    .help(item.checklistProgressText.map { "子步骤进度：\($0)" } ?? "")
            }

            if let remText = item.reminderText(now: store.now) {
                reminderBadge(remText)
            } else if isHovering && !item.isCompleted {
                Menu {
                    Button("粘贴剪贴板图片") {
                        if let img = store.clipboardImage() {
                            store.attachImage(id: item.id, image: img)
                        } else {
                            store.showToast("剪贴板里没有图片")
                        }
                    }
                    Button("选择本地图片...") {
                        store.pickImageFromDisk { img in
                            store.attachImage(id: item.id, image: img)
                        }
                    }
                    if cardImage != nil {
                        Divider()
                        Button("移除图片", role: .destructive) {
                            store.removeImage(id: item.id)
                        }
                    }
                    Divider()
                    Button("删除此便签", role: .destructive) {
                        store.deleteTask(id: item.id)
                    }
                } label: {
                    Image(systemName: "ellipsis")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundColor(.white.opacity(0.45))
                        .frame(width: 18, height: 16)
                }
                .menuStyle(.borderlessButton)
                .menuIndicator(.hidden)
                .frame(width: 18, height: 16)
                .help("添加图片或删除")
            }
        }
    }

    private func reminderBadge(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 9.5, weight: .medium))
            .foregroundColor(isDue ? .white : Color(red: 0.98, green: 0.80, blue: 0.35))
            .padding(.horizontal, 5)
            .padding(.vertical, 2)
            .background(
                Capsule().fill(isDue ? Color(red: 0.88, green: 0.28, blue: 0.28) : Color.white.opacity(0.08))
            )
            .help(item.reminderExactTimeText.map { "提醒时间：\($0)" } ?? "")
    }

    private var reminderPopoverContent: some View {
        ReminderPickerView(
            existingDate: item.reminderAt,
            onSelectMinutes: { mins in
                store.setReminder(id: item.id, minutesFromNow: mins)
                showReminderPopover = false
            },
            onSelectDate: { date in
                store.setReminder(id: item.id, exactDate: date)
                showReminderPopover = false
            },
            onClear: {
                store.setReminder(id: item.id, exactDate: nil)
                showReminderPopover = false
            }
        )
    }

    private func handleCardImageDrop(providers: [NSItemProvider]) -> Bool {
        for provider in providers {
            if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
                provider.loadItem(forTypeIdentifier: UTType.fileURL.identifier, options: nil) { data, _ in
                    guard let urlData = data as? Data,
                          let url = URL(dataRepresentation: urlData, relativeTo: nil),
                          let img = NSImage(contentsOf: url) else { return }
                    Task { @MainActor in
                        store.attachImage(id: item.id, image: img)
                    }
                }
                return true
            }
            if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
                provider.loadDataRepresentation(forTypeIdentifier: UTType.image.identifier) { data, _ in
                    guard let data, let img = NSImage(data: data) else { return }
                    Task { @MainActor in
                        store.attachImage(id: item.id, image: img)
                    }
                }
                return true
            }
        }
        return false
    }
}

/// 复用的提醒时间选择视图（支持「相对倒计时」与「指定具体日期时间点」双模式）
struct ReminderPickerView: View {
    enum Mode: String, CaseIterable, Identifiable {
        case countdown = "倒计时"
        case exact = "指定时间"
        var id: String { rawValue }
    }

    enum Unit: String, CaseIterable, Identifiable {
        case minutes = "分钟"
        case hours = "小时"
        case days = "天"
        var id: String { rawValue }
        var multiplier: Int {
            switch self {
            case .minutes: return 1
            case .hours: return 60
            case .days: return 1440
            }
        }
    }

    let existingDate: Date?
    let onSelectMinutes: (Int) -> Void
    let onSelectDate: (Date) -> Void
    let onClear: () -> Void

    @State private var mode: Mode = .countdown
    @State private var customValue = "1"
    @State private var unit: Unit = .days
    @State private var targetDate: Date

    init(
        existingDate: Date?,
        onSelectMinutes: @escaping (Int) -> Void,
        onSelectDate: @escaping (Date) -> Void,
        onClear: @escaping () -> Void
    ) {
        self.existingDate = existingDate
        self.onSelectMinutes = onSelectMinutes
        self.onSelectDate = onSelectDate
        self.onClear = onClear
        let defaultDate = existingDate ?? Date().addingTimeInterval(3600)
        _targetDate = State(initialValue: max(defaultDate, Date().addingTimeInterval(60)))
    }

    private let presets: [(String, Int)] = [
        ("15分", 15),
        ("30分", 30),
        ("1小时", 60),
        ("1天", 1440),
        ("3天", 4320)
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Picker("", selection: $mode) {
                ForEach(Mode.allCases) { m in
                    Text(m.rawValue).tag(m)
                }
            }
            .pickerStyle(.segmented)
            .labelsHidden()

            if mode == .countdown {
                HStack(spacing: 5) {
                    ForEach(presets, id: \.1) { label, mins in
                        Button(label) {
                            onSelectMinutes(mins)
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                    }
                }

                HStack(spacing: 6) {
                    TextField("数值", text: $customValue)
                        .textFieldStyle(.roundedBorder)
                        .frame(width: 54)

                    Picker("", selection: $unit) {
                        ForEach(Unit.allCases) { u in
                            Text(u.rawValue).tag(u)
                        }
                    }
                    .labelsHidden()
                    .frame(width: 68)

                    Button("设定") {
                        if let val = Int(customValue.trimmingCharacters(in: .whitespaces)), val > 0 {
                            onSelectMinutes(val * unit.multiplier)
                        }
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)

                    if existingDate != nil {
                        Button("清除") {
                            onClear()
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                    }
                }
            } else {
                DatePicker(
                    "",
                    selection: $targetDate,
                    in: Date()...,
                    displayedComponents: [.date, .hourAndMinute]
                )
                .labelsHidden()
                .datePickerStyle(.compact)

                HStack {
                    Spacer()
                    if existingDate != nil {
                        Button("清除") {
                            onClear()
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                    }
                    Button("设定此时间") {
                        onSelectDate(targetDate)
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
                }
            }
        }
        .padding(14)
        .frame(width: 292)
    }
}
