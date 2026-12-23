import AppKit
import Carbon.HIToolbox
import SwiftUI
import UniformTypeIdentifiers

/// 允许接收键盘焦点的无边框/独立悬浮面板
final class KeyablePanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
}

/// 独立可自由拖动放大的苹果风深色毛玻璃便签编辑窗口（支持置顶开关 + 子待办清单 + 指定时间提醒）
struct NoteDetailWindowView: View {
    @ObservedObject var store: TaskStore
    let taskID: UUID
    let onToggleAlwaysOnTop: (Bool) -> Void
    let onClose: () -> Void

    @State private var titleText = ""
    @State private var bodyText = ""
    @State private var newStepText = ""
    @State private var loaded = false
    @State private var isFloating = true
    @State private var isDropTargeted = false
    @State private var isHoveringImage = false
    @State private var showReminderPopover = false
    @State private var draggingStepID: UUID? = nil
    @State private var stepDragOffsetY: CGFloat = 0
    @State private var stepDragAccumulatedShift: CGFloat = 0

    private var item: TaskItem? {
        store.item(for: taskID)
    }

    var body: some View {
        Group {
            if let item {
                VStack(alignment: .leading, spacing: 12) {
                    // 顶部栏：避开红黄绿按钮，展示优先级、时间、窗口置顶开关
                    HStack(spacing: 8) {
                        Spacer().frame(width: 58)

                        Button {
                            store.cyclePriority(id: item.id)
                        } label: {
                            HStack(spacing: 5) {
                                Circle()
                                    .fill(item.priority.clipColor)
                                    .frame(width: 7, height: 7)
                                Text(item.priority.label)
                                    .font(.system(size: 11, weight: .semibold))
                            }
                            .foregroundColor(.white.opacity(0.9))
                            .padding(.horizontal, 9)
                            .padding(.vertical, 4)
                            .background(Capsule().fill(Color.white.opacity(0.08)))
                        }
                        .buttonStyle(.plain)
                        .help("点击切换优先级")

                        if let remText = item.reminderText(now: store.now) {
                            HStack(spacing: 3) {
                                Image(systemName: "alarm.fill")
                                    .font(.system(size: 9.5))
                                Text(remText)
                                    .font(.system(size: 10.5, weight: .semibold))
                            }
                            .foregroundColor(item.isReminderDue(now: store.now) ? .white : Color(red: 1.0, green: 0.82, blue: 0.36))
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4)
                            .background(
                                Capsule().fill(item.isReminderDue(now: store.now) ? Color.red.opacity(0.85) : Color.yellow.opacity(0.15))
                            )
                            .help(item.reminderExactTimeText.map { "提醒时间：\($0)" } ?? "")
                        }

                        Spacer()

                        VStack(alignment: .trailing, spacing: 1.5) {
                            Text("创建于 \(item.createdFullTimeText)")
                                .font(.system(size: 10, design: .monospaced))
                                .foregroundColor(.white.opacity(0.45))
                            if let doneFull = item.completedFullTimeText {
                                Text("完成于 \(doneFull)")
                                    .font(.system(size: 10, design: .monospaced))
                                    .foregroundColor(Color(red: 0.36, green: 0.85, blue: 0.54).opacity(0.92))
                            }
                        }

                        // 独立窗口置顶 / 取消置顶开关
                        Button {
                            isFloating.toggle()
                            onToggleAlwaysOnTop(isFloating)
                        } label: {
                            Image(systemName: isFloating ? "pin.fill" : "pin.slash")
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundColor(isFloating ? Color(red: 0.96, green: 0.65, blue: 0.25) : .white.opacity(0.5))
                                .frame(width: 24, height: 24)
                                .background(Circle().fill(Color.white.opacity(isFloating ? 0.12 : 0.06)))
                        }
                        .buttonStyle(.plain)
                        .help(isFloating ? "已置顶（点击取消置顶）" : "未置顶（点击保持置顶）")
                    }
                    .padding(.top, 2)
                    .layoutPriority(2)

                    // 大号标题输入
                    TextField("无标题便签", text: $titleText)
                        .textFieldStyle(.plain)
                        .font(.system(size: 20, weight: .bold, design: .rounded))
                        .foregroundColor(.white)
                        .frame(minWidth: 0, maxWidth: .infinity)
                        .onChange(of: titleText) { _, newVal in
                            guard loaded else { return }
                            store.updateTask(id: item.id, title: newVal, body: bodyText)
                        }
                        .layoutPriority(2)

                    Rectangle()
                        .fill(Color.white.opacity(0.08))
                        .frame(height: 0.8)
                        .layoutPriority(2)

                    // 图片区
                    if let img = store.loadImage(for: item) {
                        ZStack(alignment: .topTrailing) {
                            Image(nsImage: img)
                                .resizable()
                                .scaledToFit()
                                .frame(maxWidth: .infinity, maxHeight: .infinity)
                                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                                .background(
                                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                                        .fill(Color.black.opacity(0.28))
                                )
                                .overlay(
                                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                                        .stroke(Color.white.opacity(0.08), lineWidth: 0.8)
                                )

                            if isHoveringImage {
                                HStack(spacing: 4) {
                                    imageActionPill("doc.on.doc", label: "复制") {
                                        let pb = NSPasteboard.general
                                        pb.clearContents()
                                        pb.writeObjects([img])
                                        store.showToast("已复制图片")
                                    }
                                    imageActionPill("photo", label: "替换") {
                                        store.pickImageFromDisk { newImg in
                                            store.attachImage(id: item.id, image: newImg)
                                        }
                                    }
                                    imageActionPill("trash", label: "移除", tint: Color(red: 0.96, green: 0.42, blue: 0.40)) {
                                        store.removeImage(id: item.id)
                                    }
                                }
                                .padding(6)
                                .background(Capsule().fill(Color.black.opacity(0.68)))
                                .overlay(Capsule().stroke(Color.white.opacity(0.14), lineWidth: 0.6))
                                .padding(10)
                                .transition(.opacity)
                            }
                        }
                        .frame(minHeight: 100)
                        .onHover { hovering in
                            withAnimation(.easeInOut(duration: 0.15)) {
                                isHoveringImage = hovering
                            }
                        }
                    }

                    // 正文编辑区
                    ZStack(alignment: .topLeading) {
                        if bodyText.isEmpty {
                            Text("写下具体事项、细节或把图片拖到这里...")
                                .font(.system(size: 13.5))
                                .foregroundColor(.white.opacity(0.28))
                                .padding(.top, 2)
                                .padding(.leading, 5)
                                .allowsHitTesting(false)
                        }
                        TextEditor(text: $bodyText)
                            .font(.system(size: 13.5))
                            .foregroundColor(.white.opacity(0.92))
                            .scrollContentBackground(.hidden)
                            .lineSpacing(3.5)
                            .onChange(of: bodyText) { _, newVal in
                                guard loaded else { return }
                                store.updateTask(id: item.id, title: titleText, body: newVal)
                            }
                    }
                    .frame(minHeight: store.loadImage(for: item) == nil ? 52 : 44)

                    // 极简子步骤清单（Checklist）：弹性高度，优先于正文区展开但不挤压顶部栏与底部按钮栏
                    checklistSection(for: item)
                        .layoutPriority(1)

                    // 底部极简工具栏
                    HStack(spacing: 8) {
                        toolbarButton(icon: "doc.on.clipboard", label: "粘贴图片") {
                            if let img = store.clipboardImage() {
                                store.attachImage(id: item.id, image: img)
                            } else {
                                store.showToast("剪贴板里没有图片")
                            }
                        }

                        toolbarButton(icon: "photo.badge.plus", label: "选图") {
                            store.pickImageFromDisk { img in
                                store.attachImage(id: item.id, image: img)
                            }
                        }

                        toolbarButton(
                            icon: "bell.fill",
                            label: "提醒",
                            tint: item.reminderAt != nil ? Color(red: 1.0, green: 0.82, blue: 0.36) : .white.opacity(0.78)
                        ) {
                            showReminderPopover.toggle()
                        }
                        .popover(isPresented: $showReminderPopover, arrowEdge: .top) {
                            reminderControls(for: item)
                        }

                        Spacer()

                        // 保存按钮：显式保存当前标题、正文及未回车的子步骤（支持多行批量写入）并收起窗口（支持 ⌘S）
                        Button {
                            if !store.addChecklistItems(taskID: item.id, rawText: newStepText).isEmpty {
                                newStepText = ""
                            }
                            store.updateTask(id: item.id, title: titleText, body: bodyText)
                            store.showToast("已保存便签")
                            onClose()
                        } label: {
                            HStack(spacing: 4) {
                                Image(systemName: "square.and.arrow.down")
                                    .font(.system(size: 11, weight: .semibold))
                                Text("保存")
                                    .font(.system(size: 12, weight: .semibold))
                            }
                            .foregroundColor(.white)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 6)
                            .background(
                                Capsule().fill(Color.accentColor.opacity(0.88))
                            )
                        }
                        .buttonStyle(.plain)
                        .keyboardShortcut("s", modifiers: .command)
                        .help("保存并关闭窗口 (⌘S)")

                        if !item.isCompleted {
                            Button {
                                store.completeTask(id: item.id)
                                onClose()
                            } label: {
                                HStack(spacing: 5) {
                                    Image(systemName: "checkmark")
                                        .font(.system(size: 11, weight: .bold))
                                    Text("完成任务")
                                        .font(.system(size: 12, weight: .semibold))
                                }
                                .foregroundColor(.white)
                                .padding(.horizontal, 14)
                                .padding(.vertical, 6)
                                .background(
                                    Capsule().fill(Color(red: 0.22, green: 0.72, blue: 0.44))
                                )
                            }
                            .buttonStyle(.plain)
                        } else {
                            Button {
                                store.restoreTask(id: item.id)
                            } label: {
                                Text("恢复为待办")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundColor(.white)
                                    .padding(.horizontal, 14)
                                    .padding(.vertical, 6)
                                    .background(Capsule().fill(Color.accentColor))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.top, 2)
                    .layoutPriority(2)
                }
                .padding(.horizontal, 20)
                .padding(.top, 10)
                .padding(.bottom, 16)
                .frame(minWidth: 380, maxWidth: .infinity, minHeight: 340, maxHeight: .infinity, alignment: .top)
                .background(
                    ZStack {
                        VisualEffectBlur(material: .hudWindow, blendingMode: .behindWindow)
                        Color(red: 0.11, green: 0.12, blue: 0.15).opacity(0.84)
                    }
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 10)
                        .stroke(isDropTargeted ? Color.accentColor : .clear, lineWidth: 2.5)
                        .padding(2)
                )
                .onAppear {
                    titleText = item.title
                    bodyText = item.body
                    loaded = true
                }
                .onDrop(of: [.fileURL, .image], isTargeted: $isDropTargeted) { providers in
                    handleDrop(providers: providers, taskID: item.id)
                }
            } else {
                Text("便签已删除")
                    .foregroundColor(.secondary)
                    .frame(width: 260, height: 140)
            }
        }
    }

    private func checklistSection(for item: TaskItem) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("子步骤清单")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundColor(.white.opacity(0.5))
                if let progress = item.checklistProgressText {
                    let isAllDone = item.checklistProgressPercent == 100
                    Text(progress)
                        .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                        .foregroundColor(isAllDone ? Color(red: 0.42, green: 0.88, blue: 0.56) : .white.opacity(0.72))
                }
                Spacer()
            }
            .layoutPriority(2)

            if let ratio = item.checklistProgressRatio {
                GeometryReader { geo in
                    ZStack(alignment: .leading) {
                        Capsule().fill(Color.white.opacity(0.08))
                        Capsule()
                            .fill(ratio >= 1 ? Color(red: 0.34, green: 0.85, blue: 0.52) : Color.accentColor)
                            .frame(width: max(0, geo.size.width * ratio))
                            .animation(.easeOut(duration: 0.2), value: ratio)
                    }
                }
                .frame(height: 4)
                .layoutPriority(2)
            }

            if !item.checklist.isEmpty {
                // 按子步骤条数（含长文本折行估算）计算理想上限，使用弹性 maxHeight 确保窗口内永不挤掉顶部栏与底部按钮
                let estimatedHeight = item.checklist.reduce(CGFloat(0)) { acc, step in
                    let wrappedLines = max(1, (step.text.count + 20) / 21)
                    let rowH = CGFloat(wrappedLines) * 18 + 6 + (step.progress > 0 && step.progress < 100 ? 8 : 0)
                    return acc + rowH
                } + CGFloat(max(0, item.checklist.count - 1)) * 5 + 4
                let capHeight = min(estimatedHeight, 360)
                ScrollView {
                    VStack(alignment: .leading, spacing: 5) {
                        ForEach(item.checklist) { step in
                            let inProgress = step.progress > 0 && step.progress < 100
                            let isDraggingStep = draggingStepID == step.id
                            VStack(alignment: .leading, spacing: 3) {
                                HStack(spacing: 7) {
                                    Image(systemName: "line.3.horizontal")
                                        .font(.system(size: 9.5, weight: .medium))
                                        .foregroundColor(.white.opacity(isDraggingStep ? 0.72 : 0.28))
                                        .frame(width: 12)
                                        .help("上下拖动调整子步骤顺序")

                                    Button {
                                        store.toggleChecklistItem(taskID: item.id, stepID: step.id)
                                    } label: {
                                        Image(systemName: step.isDone ? "checkmark.circle.fill" : (inProgress ? "circle.lefthalf.filled" : "circle"))
                                            .font(.system(size: 13))
                                            .foregroundColor(
                                                step.isDone
                                                    ? Color(red: 0.34, green: 0.85, blue: 0.52)
                                                    : (inProgress ? Color(red: 0.96, green: 0.72, blue: 0.28) : .white.opacity(0.45))
                                            )
                                    }
                                    .buttonStyle(.plain)

                                    Text(step.text)
                                        .font(.system(size: 12.5))
                                        .foregroundColor(step.isDone ? .white.opacity(0.4) : .white.opacity(0.9))
                                        .strikethrough(step.isDone)
                                        .frame(maxWidth: .infinity, alignment: .leading)

                                    // 单个子步骤百分比选择（0%~100%）
                                    Menu {
                                        ForEach(stride(from: 0, through: 100, by: 10).map { $0 }, id: \.self) { pct in
                                            Button {
                                                store.setChecklistItemProgress(taskID: item.id, stepID: step.id, progress: pct)
                                            } label: {
                                                if step.progress == pct {
                                                    Label("\(pct)%", systemImage: "checkmark")
                                                } else {
                                                    Text("\(pct)%")
                                                }
                                            }
                                        }
                                    } label: {
                                        Text("\(step.progress)%")
                                            .font(.system(size: 10, weight: .semibold, design: .monospaced))
                                            .foregroundColor(
                                                step.isDone
                                                    ? Color(red: 0.42, green: 0.88, blue: 0.56)
                                                    : (inProgress ? Color(red: 0.98, green: 0.76, blue: 0.34) : .white.opacity(0.48))
                                            )
                                            .padding(.horizontal, 6)
                                            .padding(.vertical, 2)
                                            .background(
                                                Capsule().fill(
                                                    step.isDone
                                                        ? Color(red: 0.22, green: 0.72, blue: 0.44).opacity(0.20)
                                                        : (inProgress ? Color(red: 0.96, green: 0.72, blue: 0.28).opacity(0.18) : Color.white.opacity(0.06))
                                                )
                                            )
                                    }
                                    .menuStyle(.borderlessButton)
                                    .menuIndicator(.hidden)
                                    .fixedSize()
                                    .help("点击设置该子步骤完成百分比")

                                    Button {
                                        store.deleteChecklistItem(taskID: item.id, stepID: step.id)
                                    } label: {
                                        Image(systemName: "xmark")
                                            .font(.system(size: 9.5, weight: .semibold))
                                            .foregroundColor(.white.opacity(0.35))
                                    }
                                    .buttonStyle(.plain)
                                }

                                if inProgress {
                                    GeometryReader { geo in
                                        ZStack(alignment: .leading) {
                                            Capsule().fill(Color.white.opacity(0.07))
                                            Capsule()
                                                .fill(Color(red: 0.96, green: 0.72, blue: 0.28))
                                                .frame(width: max(0, geo.size.width * Double(step.progress) / 100.0))
                                        }
                                    }
                                    .frame(height: 2.5)
                                    .padding(.leading, 39)
                                    .padding(.trailing, 18)
                                }
                            }
                            .padding(.horizontal, 4)
                            .padding(.vertical, 1)
                            .background(
                                RoundedRectangle(cornerRadius: 6, style: .continuous)
                                    .fill(isDraggingStep ? Color.white.opacity(0.10) : .clear)
                            )
                            .shadow(color: .black.opacity(isDraggingStep ? 0.32 : 0), radius: 5, y: 2)
                            .zIndex(isDraggingStep ? 10 : 0)
                            .offset(y: isDraggingStep ? stepDragOffsetY : 0)
                            .contentShape(Rectangle())
                            .gesture(stepReorderGesture(taskID: item.id, step: step))
                        }
                    }
                }
                .scrollBounceBehavior(.basedOnSize)
                .frame(minHeight: 0, idealHeight: capHeight, maxHeight: capHeight)
                .layoutPriority(1)
            }

            HStack(alignment: .top, spacing: 6) {
                Image(systemName: "plus.circle")
                    .font(.system(size: 12))
                    .foregroundColor(.white.opacity(0.4))
                    .padding(.top, 2)
                TextField("添加子步骤（支持多行粘贴），回车确认...", text: $newStepText, axis: .vertical)
                    .textFieldStyle(.plain)
                    .font(.system(size: 12.5))
                    .foregroundColor(.white)
                    .lineLimit(1...4)
                    .onKeyPress(keys: [.return], phases: .down) { press in
                        if press.modifiers.contains(.shift) {
                            newStepText.append("\n")
                            return .handled
                        }
                        return .ignored
                    }
                    .onSubmit {
                        if !store.addChecklistItems(taskID: item.id, rawText: newStepText).isEmpty {
                            newStepText = ""
                        }
                    }
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .background(RoundedRectangle(cornerRadius: 7).fill(Color.white.opacity(0.06)))
            .layoutPriority(2)
        }
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 10).fill(Color.white.opacity(0.04)))
    }

    private func stepSlotHeight(_ step: ChecklistItem) -> CGFloat {
        (step.progress > 0 && step.progress < 100 ? 31 : 23) + 5
    }

    /// 子步骤上下拖拽实时排序手势（避免与详情窗图片 .onDrop 冲突）
    private func stepReorderGesture(taskID: UUID, step: ChecklistItem) -> some Gesture {
        DragGesture(minimumDistance: 5, coordinateSpace: .global)
            .onChanged { value in
                if draggingStepID == nil {
                    draggingStepID = step.id
                    stepDragAccumulatedShift = 0
                }
                guard draggingStepID == step.id else { return }

                var visualY = value.translation.height - stepDragAccumulatedShift

                while true {
                    guard let current = store.item(for: taskID)?.checklist,
                          let idx = current.firstIndex(where: { $0.id == step.id }),
                          idx + 1 < current.count else { break }
                    let nextStep = current[idx + 1]
                    let threshold = stepSlotHeight(nextStep)
                    guard visualY > threshold * 0.5 else { break }
                    withAnimation(.spring(response: 0.22, dampingFraction: 0.84)) {
                        store.moveChecklistItem(taskID: taskID, fromID: step.id, toID: nextStep.id)
                    }
                    stepDragAccumulatedShift += threshold
                    visualY -= threshold
                }

                while true {
                    guard let current = store.item(for: taskID)?.checklist,
                          let idx = current.firstIndex(where: { $0.id == step.id }),
                          idx - 1 >= 0 else { break }
                    let prevStep = current[idx - 1]
                    let threshold = stepSlotHeight(prevStep)
                    guard visualY < -threshold * 0.5 else { break }
                    withAnimation(.spring(response: 0.22, dampingFraction: 0.84)) {
                        store.moveChecklistItem(taskID: taskID, fromID: step.id, toID: prevStep.id)
                    }
                    stepDragAccumulatedShift -= threshold
                    visualY += threshold
                }

                stepDragOffsetY = visualY
            }
            .onEnded { _ in
                withAnimation(.spring(response: 0.24, dampingFraction: 0.84)) {
                    stepDragOffsetY = 0
                }
                stepDragAccumulatedShift = 0
                draggingStepID = nil
            }
    }

    private func imageActionPill(_ icon: String, label: String, tint: Color = .white, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 3) {
                Image(systemName: icon)
                    .font(.system(size: 10, weight: .semibold))
                Text(label)
                    .font(.system(size: 10.5, weight: .medium))
            }
            .foregroundColor(tint)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
        }
        .buttonStyle(.plain)
    }

    private func toolbarButton(icon: String, label: String, tint: Color = .white.opacity(0.78), action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 4) {
                Image(systemName: icon)
                    .font(.system(size: 11))
                Text(label)
                    .font(.system(size: 11.5, weight: .medium))
            }
            .foregroundColor(tint)
            .padding(.horizontal, 10)
            .padding(.vertical, 5.5)
            .background(Capsule().fill(Color.white.opacity(0.08)))
        }
        .buttonStyle(.plain)
    }

    private func reminderControls(for item: TaskItem) -> some View {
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

    private func handleDrop(providers: [NSItemProvider], taskID: UUID) -> Bool {
        for provider in providers {
            if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
                provider.loadItem(forTypeIdentifier: UTType.fileURL.identifier, options: nil) { data, _ in
                    guard let urlData = data as? Data,
                          let url = URL(dataRepresentation: urlData, relativeTo: nil),
                          let img = NSImage(contentsOf: url) else { return }
                    Task { @MainActor in
                        store.attachImage(id: taskID, image: img)
                    }
                }
                return true
            }
            if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
                provider.loadDataRepresentation(forTypeIdentifier: UTType.image.identifier) { data, _ in
                    guard let data, let img = NSImage(data: data) else { return }
                    Task { @MainActor in
                        store.attachImage(id: taskID, image: img)
                    }
                }
                return true
            }
        }
        return false
    }
}

/// 负责顶部悬浮面板、悬停热区防冲突、全局快捷键（⌃⌥N）、搜索快捷键（⌘F）与独立可缩放便签窗
@MainActor
final class FloatingPanelController {
    let store: TaskStore
    private let panel: KeyablePanel
    private var hintPanel: KeyablePanel?
    private var hintCustomOrigin: NSPoint?
    private var hintDragStartMouse: NSPoint?
    private var hintDragStartOrigin: NSPoint?
    private var noteWindows: [UUID: KeyablePanel] = [:]

    private var isVisible = false
    private var globalMouseMonitor: Any?
    private var localMouseMonitor: Any?
    private var localKeyMonitor: Any?
    private var hoverShowWorkItem: DispatchWorkItem?
    private var hoverHideWorkItem: DispatchWorkItem?
    private var hotKeyRef: EventHotKeyRef?
    private var hotKeyHandlerRef: EventHandlerRef?
    private var screenObserver: NSObjectProtocol?

    init(store: TaskStore) {
        self.store = store

        let panel = KeyablePanel(
            contentRect: NSRect(x: 0, y: 0, width: 1000, height: store.panelHeight),
            styleMask: [.nonactivatingPanel, .borderless],
            backing: .buffered,
            defer: false
        )
        panel.level = .floating
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.hidesOnDeactivate = false
        panel.isMovableByWindowBackground = false
        self.panel = panel

        let rootView = TopBarView(
            store: store,
            onHide: { [weak self] in self?.hidePanel(force: true) },
            onRequestFocus: { [weak self] in self?.activateForInput() }
        )
        let hosting = NSHostingView(rootView: rootView)
        hosting.translatesAutoresizingMaskIntoConstraints = false
        panel.contentView = hosting

        store.onPinStateChanged = { [weak self] pinned in
            guard let self else { return }
            if pinned {
                self.showPanel(activate: false)
            }
        }

        store.onPanelHeightChanged = { [weak self] _ in
            self?.updatePanelFrame(animated: false)
        }

        store.onLayoutChanged = { [weak self] in
            self?.updatePanelFrame(animated: true)
            self?.syncHintPanelVisibility()
        }

        store.onDesktopHintChanged = { [weak self] _ in
            self?.syncHintPanelVisibility()
        }

        store.onDisplayPreferenceChanged = { [weak self] in
            self?.hintCustomOrigin = nil
            self?.showPanel(activate: false)
        }

        store.onReminderTriggered = { [weak self] _ in
            self?.showPanel(activate: false)
        }

        store.onOpenNoteWindow = { [weak self] taskID in
            self?.openNoteWindow(taskID: taskID)
        }

        screenObserver = NotificationCenter.default.addObserver(
            forName: NSApplication.didChangeScreenParametersNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                guard let self, self.isVisible else { return }
                let screen = self.targetScreen()
                self.panel.setFrame(self.shownFrame(on: screen), display: true)
            }
        }

        setupMouseMonitors()
        setupLocalKeyMonitor()
        registerGlobalHotKey()

        showPanel(activate: false)
        syncHintPanelVisibility()
        if !store.isPinned {
            scheduleHideIfNeeded(delay: 3.0)
        }
    }

    deinit {
        if let globalMouseMonitor { NSEvent.removeMonitor(globalMouseMonitor) }
        if let localMouseMonitor { NSEvent.removeMonitor(localMouseMonitor) }
        if let localKeyMonitor { NSEvent.removeMonitor(localKeyMonitor) }
        if let hotKeyRef { UnregisterEventHotKey(hotKeyRef) }
        if let hotKeyHandlerRef { RemoveEventHandler(hotKeyHandlerRef) }
        if let screenObserver { NotificationCenter.default.removeObserver(screenObserver) }
    }

    // MARK: - 显示 / 隐藏

    private func targetScreen() -> NSScreen {
        store.resolveTargetScreen()
    }

    private func updatePanelFrame(animated: Bool) {
        guard isVisible else { return }
        let screen = panel.screen ?? targetScreen()
        let target = shownFrame(on: screen)
        guard abs(panel.frame.height - target.height) > 0.5
            || abs(panel.frame.width - target.width) > 0.5
            || abs(panel.frame.origin.x - target.origin.x) > 0.5
            || abs(panel.frame.origin.y - target.origin.y) > 0.5 else { return }
        if animated {
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = 0.18
                ctx.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
                panel.animator().setFrame(target, display: true)
            }
        } else {
            panel.setFrame(target, display: true)
        }
    }

    private func shownFrame(on screen: NSScreen) -> NSRect {
        let visible = screen.visibleFrame
        let size = store.effectivePanelSize(forVisibleFrame: visible)
        switch store.dockEdge {
        case .top:
            return NSRect(x: visible.minX, y: visible.maxY - size.height, width: size.width, height: size.height)
        case .bottom:
            return NSRect(x: visible.minX, y: visible.minY, width: size.width, height: size.height)
        case .left:
            return NSRect(x: visible.minX, y: visible.minY, width: size.width, height: size.height)
        case .right:
            return NSRect(x: visible.maxX - size.width, y: visible.minY, width: size.width, height: size.height)
        }
    }

    private func hiddenFrame(on screen: NSScreen) -> NSRect {
        let shown = shownFrame(on: screen)
        switch store.dockEdge {
        case .top:
            return NSRect(x: shown.minX, y: screen.visibleFrame.maxY, width: shown.width, height: shown.height)
        case .bottom:
            return NSRect(x: shown.minX, y: screen.visibleFrame.minY - shown.height, width: shown.width, height: shown.height)
        case .left:
            return NSRect(x: screen.visibleFrame.minX - shown.width, y: shown.minY, width: shown.width, height: shown.height)
        case .right:
            return NSRect(x: screen.visibleFrame.maxX, y: shown.minY, width: shown.width, height: shown.height)
        }
    }

    /// 懒创建并同步隐藏态可爱桌面小挂件窗口
    private func ensureHintPanel() -> KeyablePanel {
        if let existing = hintPanel {
            return existing
        }
        let hintSize = NSSize(width: 64, height: 66)
        let hp = KeyablePanel(
            contentRect: NSRect(origin: defaultHintOrigin(size: hintSize), size: hintSize),
            styleMask: [.nonactivatingPanel, .borderless],
            backing: .buffered,
            defer: false
        )
        hp.level = .floating
        hp.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        hp.isOpaque = false
        hp.backgroundColor = .clear
        hp.hasShadow = false
        hp.hidesOnDeactivate = false
        hp.isMovableByWindowBackground = false

        let view = DesktopHintView(
            store: store,
            onOpenBar: { [weak self] in
                self?.showPanel(activate: true)
            },
            onNewTask: { [weak self] in
                self?.showPanel(activate: true)
                self?.store.isQuickAdding = true
            },
            onHideHint: { [weak self] in
                self?.store.showDesktopHint = false
                self?.store.showToast("已隐藏桌面小挂件，可在状态栏菜单重新开启")
            },
            onDragStart: { [weak self] in
                guard let self, let hp = self.hintPanel else { return }
                self.hintDragStartMouse = NSEvent.mouseLocation
                self.hintDragStartOrigin = hp.frame.origin
            },
            onDragMove: { [weak self] in
                self?.updateHintPanelDrag()
            },
            onDragEnd: { [weak self] in
                self?.hintDragStartMouse = nil
                self?.hintDragStartOrigin = nil
            }
        )
        hp.contentView = NSHostingView(rootView: view)
        hintPanel = hp
        return hp
    }

    private func defaultHintOrigin(size: NSSize) -> NSPoint {
        let v = targetScreen().visibleFrame
        switch store.dockEdge {
        case .top:
            return NSPoint(x: v.maxX - size.width - 28, y: v.maxY - size.height - 16)
        case .bottom:
            return NSPoint(x: v.maxX - size.width - 28, y: v.minY + 18)
        case .left:
            return NSPoint(x: v.minX + 16, y: v.midY - size.height / 2)
        case .right:
            return NSPoint(x: v.maxX - size.width - 16, y: v.midY - size.height / 2)
        }
    }

    /// 基于屏幕绝对光标位移 1:1 跟手移动桌面小挂件（无窗口坐标系反馈抖动）
    private func updateHintPanelDrag() {
        guard let hp = hintPanel,
              let startMouse = hintDragStartMouse,
              let startOrigin = hintDragStartOrigin else { return }
        let cur = NSEvent.mouseLocation
        let targetScreen = NSScreen.screens.first(where: { NSMouseInRect(cur, $0.frame, false) }) ?? hp.screen ?? self.targetScreen()
        let v = targetScreen.visibleFrame
        let rawX = startOrigin.x + (cur.x - startMouse.x)
        let rawY = startOrigin.y + (cur.y - startMouse.y)
        let clamped = NSPoint(
            x: min(max(rawX, v.minX + 6), v.maxX - hp.frame.width - 6),
            y: min(max(rawY, v.minY + 6), v.maxY - hp.frame.height - 6)
        )
        hp.setFrameOrigin(clamped)
        hintCustomOrigin = clamped
    }

    private func syncHintPanelVisibility() {
        let shouldShow = store.showDesktopHint && !isVisible
        if shouldShow {
            let hp = ensureHintPanel()
            let origin = hintCustomOrigin ?? defaultHintOrigin(size: hp.frame.size)
            hp.setFrameOrigin(origin)
            hp.alphaValue = 1
            hp.orderFrontRegardless()
        } else {
            hintPanel?.orderOut(nil)
        }
    }

    func showPanel(activate: Bool) {
        hoverHideWorkItem?.cancel()
        hoverShowWorkItem?.cancel()

        let screen = targetScreen()
        let endFrame = shownFrame(on: screen)

        if !isVisible {
            panel.setFrame(hiddenFrame(on: screen), display: false)
            panel.alphaValue = 0
            panel.orderFrontRegardless()
            isVisible = true
            syncHintPanelVisibility()

            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = 0.24
                ctx.timingFunction = CAMediaTimingFunction(name: .easeOut)
                panel.animator().setFrame(endFrame, display: true)
                panel.animator().alphaValue = 1
            }
        } else {
            panel.setFrame(endFrame, display: true)
            panel.orderFrontRegardless()
        }

        if activate {
            activateForInput()
        }
    }

    func activateForInput() {
        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
    }

    func hidePanel(force: Bool = false) {
        if !force && (store.isPinned || store.hasActiveInteraction) {
            return
        }
        guard isVisible else { return }

        hoverShowWorkItem?.cancel()
        hoverHideWorkItem?.cancel()
        let screen = panel.screen ?? targetScreen()
        let endFrame = hiddenFrame(on: screen)
        isVisible = false

        NSAnimationContext.runAnimationGroup({ ctx in
            ctx.duration = 0.18
            ctx.timingFunction = CAMediaTimingFunction(name: .easeIn)
            panel.animator().setFrame(endFrame, display: true)
            panel.animator().alphaValue = 0
        }, completionHandler: { [weak self] in
            Task { @MainActor in
                guard let self, !self.isVisible else { return }
                self.panel.orderOut(nil)
                self.syncHintPanelVisibility()
            }
        })
    }

    func togglePanelFromHotKey() {
        if isVisible && !store.isPinned && !store.hasActiveInteraction {
            hidePanel(force: true)
        } else {
            showPanel(activate: true)
            store.isQuickAdding = true
        }
    }

    // MARK: - 顶边悬停检测（支持热区防冲突）

    private func setupMouseMonitors() {
        globalMouseMonitor = NSEvent.addGlobalMonitorForEvents(matching: .mouseMoved) { [weak self] _ in
            Task { @MainActor in
                self?.handleMouseMoved()
            }
        }
        localMouseMonitor = NSEvent.addLocalMonitorForEvents(matching: [.mouseMoved, .leftMouseDragged, .leftMouseDown]) { [weak self] event in
            Task { @MainActor in
                guard let self else { return }
                if event.type == .leftMouseDown, event.window === self.panel, !self.panel.isKeyWindow {
                    self.activateForInput()
                }
                self.handleMouseMoved()
            }
            return event
        }
    }

    private func isInHoverTriggerZone(mouse: NSPoint, screen: NSScreen) -> Bool {
        TaskStore.matchesHoverZone(
            mouse: mouse,
            screenFrame: screen.frame,
            dockEdge: store.dockEdge,
            hoverEdge: store.hoverEdge,
            mode: store.topHoverMode
        )
    }

    private func handleMouseMoved() {
        let mouse = NSEvent.mouseLocation
        let screen = targetScreen()

        if !isVisible {
            if isInHoverTriggerZone(mouse: mouse, screen: screen) {
                if hoverShowWorkItem == nil {
                    let work = DispatchWorkItem { [weak self] in
                        self?.hoverShowWorkItem = nil
                        self?.showPanel(activate: false)
                    }
                    hoverShowWorkItem = work
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.14, execute: work)
                }
            } else {
                hoverShowWorkItem?.cancel()
                hoverShowWorkItem = nil
            }
        } else if !store.isPinned && !store.hasActiveInteraction {
            let safeRect = panel.frame.insetBy(dx: -20, dy: -20)
            if NSMouseInRect(mouse, safeRect, false) || isInHoverTriggerZone(mouse: mouse, screen: screen) {
                hoverHideWorkItem?.cancel()
                hoverHideWorkItem = nil
            } else {
                scheduleHideIfNeeded(delay: 0.35)
            }
        }
    }

    private func scheduleHideIfNeeded(delay: TimeInterval) {
        guard hoverHideWorkItem == nil else { return }
        let work = DispatchWorkItem { [weak self] in
            guard let self else { return }
            self.hoverHideWorkItem = nil
            self.hidePanel(force: false)
        }
        hoverHideWorkItem = work
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
    }

    // MARK: - 快捷键（⌘F 搜索、⌘V 粘贴、Esc 收起）

    private func setupLocalKeyMonitor() {
        localKeyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self else { return event }
            let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)

            if event.keyCode == UInt16(kVK_Escape) {
                if self.store.isSearching {
                    self.store.isSearching = false
                    return nil
                }
                if let keyWin = NSApp.keyWindow as? KeyablePanel, keyWin !== self.panel {
                    keyWin.orderOut(nil)
                    return nil
                }
                if !self.store.isPinned {
                    self.hidePanel(force: true)
                    return nil
                }
            }

            if flags == .command && event.charactersIgnoringModifiers?.lowercased() == "f" {
                self.showPanel(activate: true)
                self.store.isSearching = true
                return nil
            }

            if flags == .command && event.charactersIgnoringModifiers?.lowercased() == "v" {
                if let keyWin = NSApp.keyWindow {
                    let isEditingText = keyWin.firstResponder is NSTextView
                    if let matched = self.noteWindows.first(where: { $0.value === keyWin }) {
                        // 在详情窗内：非文本编辑态直接贴图；文本编辑态仅当剪贴板无文字且有图时贴图，有文字则放行给系统粘贴
                        let hasText = !(NSPasteboard.general.string(forType: .string)?
                            .trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true)
                        if (!isEditingText || !hasText), let img = self.store.clipboardImage() {
                            self.store.attachImage(id: matched.key, image: img)
                            return nil
                        }
                    } else if keyWin === self.panel && !isEditingText {
                        self.store.pasteFromClipboard()
                        return nil
                    }
                }
            }

            return event
        }
    }

    // MARK: - 全局快捷键 ⌃⌥N

    private func registerGlobalHotKey() {
        var eventType = EventTypeSpec(
            eventClass: OSType(kEventClassKeyboard),
            eventKind: UInt32(kEventHotKeyPressed)
        )

        let selfPtr = Unmanaged.passUnretained(self).toOpaque()
        let callback: EventHandlerUPP = { _, _, userData in
            guard let userData else { return noErr }
            let controller = Unmanaged<FloatingPanelController>.fromOpaque(userData).takeUnretainedValue()
            Task { @MainActor in
                controller.togglePanelFromHotKey()
            }
            return noErr
        }

        InstallEventHandler(
            GetApplicationEventTarget(),
            callback,
            1,
            &eventType,
            selfPtr,
            &hotKeyHandlerRef
        )

        let hotKeyID = EventHotKeyID(signature: OSType(0x434C504C), id: 1)
        RegisterEventHotKey(
            UInt32(kVK_ANSI_N),
            UInt32(controlKey | optionKey),
            hotKeyID,
            GetApplicationEventTarget(),
            0,
            &hotKeyRef
        )
    }

    // MARK: - 独立可自由拖动缩放的一体化毛玻璃便签窗口

    private func openNoteWindow(taskID: UUID) {
        if let existing = noteWindows[taskID] {
            existing.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
            return
        }

        let targetVisible = targetScreen().visibleFrame
        let item = store.item(for: taskID)
        let hasImage = item?.imageFileName != nil
        let checklistExtra = CGFloat(min(180, max(0, (item?.checklist.count ?? 0) - 2) * 28))
        let desiredHeight = (hasImage ? 540 : 430) + checklistExtra
        let clampedHeight = min(desiredHeight, floor(targetVisible.height * 0.82))
        let initialSize = hasImage
            ? NSSize(width: 560, height: clampedHeight)
            : NSSize(width: 470, height: clampedHeight)

        let win = KeyablePanel(
            contentRect: NSRect(origin: .zero, size: initialSize),
            styleMask: [.titled, .closable, .resizable, .miniaturizable, .fullSizeContentView, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        win.titleVisibility = .hidden
        win.titlebarAppearsTransparent = true
        win.isMovableByWindowBackground = true
        win.isOpaque = false
        win.backgroundColor = .clear
        win.appearance = NSAppearance(named: .darkAqua)
        win.minSize = NSSize(width: 380, height: 340)
        win.level = .floating
        win.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        win.isReleasedWhenClosed = false
        win.setFrameOrigin(NSPoint(
            x: targetVisible.midX - initialSize.width / 2,
            y: targetVisible.midY - initialSize.height / 2
        ))

        let detailView = NoteDetailWindowView(
            store: store,
            taskID: taskID,
            onToggleAlwaysOnTop: { [weak win] floating in
                win?.level = floating ? .floating : .normal
            },
            onClose: { [weak win] in
                win?.orderOut(nil)
            }
        )
        win.contentView = NSHostingView(rootView: detailView)
        noteWindows[taskID] = win

        win.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }
}
