import SwiftUI
import AppKit

/// 便签栏隐藏时的可爱桌面小挂件「小木夹团子」：可自由拖动位置，点击唤出便签栏，右键快捷操作
struct DesktopHintView: View {
    @ObservedObject var store: TaskStore
    let onOpenBar: () -> Void
    let onNewTask: () -> Void
    let onHideHint: () -> Void
    let onDragStart: () -> Void
    let onDragMove: () -> Void
    let onDragEnd: () -> Void

    @State private var isHovering = false
    @State private var isBlinking = false
    @State private var dragStartScreenPoint: NSPoint? = nil
    @State private var isDragging = false

    /// 根据当前待办中最高优先级决定小木夹颜色
    private var topPriority: TaskPriority {
        let actives = store.items.filter { !$0.isCompleted }
        if actives.contains(where: { $0.priority == .urgent }) { return .urgent }
        if actives.contains(where: { $0.priority == .medium }) { return .medium }
        return .normal
    }

    private var hasDueReminder: Bool {
        store.items.contains { !$0.isCompleted && $0.isReminderDue(now: store.now) }
    }

    var body: some View {
        let count = store.allActiveCount
        let isLight = store.palette.isLight

        ZStack(alignment: .topTrailing) {
            ZStack(alignment: .top) {
                // 圆润可爱的便签团子身体（适配深色毛玻璃 / 浅色便利贴双主题）
                RoundedRectangle(cornerRadius: 15, style: .continuous)
                    .fill(
                        LinearGradient(
                            colors: isLight
                                ? [Color(red: 1.0, green: 0.985, blue: 0.93), Color(red: 0.965, green: 0.925, blue: 0.82)]
                                : [Color(red: 0.17, green: 0.19, blue: 0.23), Color(red: 0.12, green: 0.13, blue: 0.16)],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    )
                    .frame(width: 48, height: 48)
                    .overlay(
                        RoundedRectangle(cornerRadius: 15, style: .continuous)
                            .stroke(
                                hasDueReminder
                                    ? Color(red: 0.94, green: 0.34, blue: 0.32)
                                    : (isLight
                                        ? Color(red: 0.68, green: 0.56, blue: 0.36).opacity(isHovering ? 0.65 : 0.38)
                                        : Color.white.opacity(isHovering ? 0.32 : 0.14)),
                                lineWidth: hasDueReminder ? 1.5 : 0.9
                            )
                    )
                    .shadow(color: .black.opacity(isLight ? 0.20 : 0.36), radius: isHovering ? 10 : 7, x: 0, y: 4)
                    .overlay {
                        // 可爱眨眼小表情 + 粉嫩腮红 + 微笑嘴巴
                        VStack(spacing: 3) {
                            HStack(spacing: 11) {
                                eyeView(isLight: isLight)
                                eyeView(isLight: isLight)
                            }
                            .padding(.top, 7)

                            HStack(spacing: 14) {
                                Capsule()
                                    .fill(Color(red: 0.98, green: 0.52, blue: 0.58).opacity(isLight ? 0.68 : 0.55))
                                    .frame(width: 6, height: 3)
                                Capsule()
                                    .fill(Color(red: 0.98, green: 0.52, blue: 0.58).opacity(isLight ? 0.68 : 0.55))
                                    .frame(width: 6, height: 3)
                            }
                            .overlay {
                                // 迷你微笑弧线
                                Circle()
                                    .trim(from: 0.08, to: 0.42)
                                    .stroke((isLight ? Color(red: 0.22, green: 0.20, blue: 0.18) : Color.white).opacity(0.76), style: StrokeStyle(lineWidth: 1.3, lineCap: .round))
                                    .frame(width: 8, height: 8)
                                    .offset(y: -1.5)
                            }
                        }
                    }
                    .padding(.top, 9)

                // 头顶迷你木夹子（颜色同步最高优先级）
                ClothespinView(priority: topPriority) {}
                    .scaleEffect(0.76)
                    .allowsHitTesting(false)
            }
            .scaleEffect(isHovering ? 1.08 : 1.0)
            .rotationEffect(.degrees(isHovering ? -3 : 0))
            .animation(.spring(response: 0.25, dampingFraction: 0.72), value: isHovering)

            // 右上角待办计数 / 到期红点角标
            if count > 0 || hasDueReminder {
                Text(hasDueReminder ? "!" : "\(min(count, 99))")
                    .font(.system(size: 9.5, weight: .bold, design: .monospaced))
                    .foregroundColor(.white)
                    .padding(.horizontal, 4.5)
                    .frame(minWidth: 16, minHeight: 16)
                    .background(
                        Capsule().fill(
                            hasDueReminder
                                ? Color(red: 0.92, green: 0.30, blue: 0.28)
                                : Color.accentColor
                        )
                    )
                    .overlay(Capsule().stroke(Color(red: 0.11, green: 0.12, blue: 0.15), lineWidth: 1.2))
                    .offset(x: 4, y: 4)
            }
        }
        .frame(width: 64, height: 66)
        .contentShape(Rectangle())
        .onHover { hovering in
            isHovering = hovering
        }
        .gesture(
            DragGesture(minimumDistance: 0)
                .onChanged { _ in
                    // 直接使用屏幕绝对坐标 NSEvent.mouseLocation，彻底避免移动窗口导致 SwiftUI translation 反向抖动
                    let cur = NSEvent.mouseLocation
                    if dragStartScreenPoint == nil {
                        dragStartScreenPoint = cur
                        onDragStart()
                    }
                    if let start = dragStartScreenPoint, !isDragging {
                        if hypot(cur.x - start.x, cur.y - start.y) > 4 {
                            isDragging = true
                        }
                    }
                    if isDragging {
                        onDragMove()
                    }
                }
                .onEnded { _ in
                    let wasDrag = isDragging
                    isDragging = false
                    dragStartScreenPoint = nil
                    onDragEnd()
                    if !wasDrag {
                        onOpenBar()
                    }
                }
        )
        .contextMenu {
            Button("打开便签栏") { onOpenBar() }
            Button("新建便签") { onNewTask() }
            Divider()
            Menu("显示位置") {
                ForEach(DockEdge.allCases, id: \.rawValue) { edge in
                    Button {
                        store.dockEdge = edge
                    } label: {
                        if store.dockEdge == edge {
                            Label(edge.label, systemImage: "checkmark")
                        } else {
                            Text(edge.label)
                        }
                    }
                }
            }
            Divider()
            Button("隐藏桌面小挂件") { onHideHint() }
        }
        .help(count > 0 ? "ClipLine（\(count) 条待办）· 点击展开，拖动可移动" : "ClipLine · 点击展开，拖动可移动")
        .onAppear {
            startBlinkLoop()
        }
    }

    @ViewBuilder
    private func eyeView(isLight: Bool) -> some View {
        let fg = isLight ? Color(red: 0.20, green: 0.19, blue: 0.18) : Color.white
        if isBlinking {
            Capsule()
                .fill(fg.opacity(0.9))
                .frame(width: 5.5, height: 1.5)
        } else if isLight {
            ZStack(alignment: .topLeading) {
                Circle()
                    .fill(fg)
                    .frame(width: 5.5, height: 5.5)
                Circle()
                    .fill(Color.white.opacity(0.92))
                    .frame(width: 2.0, height: 2.0)
                    .offset(x: 1.2, y: 1.1)
            }
        } else {
            ZStack(alignment: .topLeading) {
                Circle()
                    .fill(Color.white.opacity(0.95))
                    .frame(width: 5.5, height: 5.5)
                Circle()
                    .fill(Color(red: 0.14, green: 0.16, blue: 0.22))
                    .frame(width: 2.3, height: 2.3)
                    .offset(x: 2.1, y: 1.7)
            }
        }
    }

    /// 定时轻眨眼动画（自然灵动，不占 CPU）
    private func startBlinkLoop() {
        Task { @MainActor in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 3_600_000_000)
                withAnimation(.easeInOut(duration: 0.08)) { isBlinking = true }
                try? await Task.sleep(nanoseconds: 130_000_000)
                withAnimation(.easeInOut(duration: 0.10)) { isBlinking = false }
            }
        }
    }
}
