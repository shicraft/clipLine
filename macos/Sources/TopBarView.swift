import SwiftUI
import AppKit
import UniformTypeIdentifiers

/// 极简 Tendedero 风格顶部悬浮栏：左侧竖排舒适菜单栏 + 一排干净木夹子卡片 + 底部极细缩放手柄
struct TopBarView: View {
    @ObservedObject var store: TaskStore
    let onHide: () -> Void
    let onRequestFocus: () -> Void

    @State private var showComposerPopover = false
    @State private var showDisplayPopover = false
    @State private var selectedTemplateID: String = "requirement"
    @State private var showTemplateEditor = false
    @State private var editingTemplateName = ""
    @State private var editingTemplateStepsText = ""
    @State private var quickTitle = ""
    @State private var quickBody = ""
    @State private var quickImage: NSImage? = nil
    @State private var quickPriority: TaskPriority = .normal
    @State private var quickReminderMinutes: Int? = nil
    @State private var quickReminderDate: Date? = nil
    @State private var quickReminderRepeat: ReminderRepeat = .none
    @State private var showQuickReminderEditor = false
    @State private var quickReminderMode: ReminderPickerView.Mode = .countdown
    @State private var quickCustomValue = "1"
    @State private var quickCustomUnit: ReminderPickerView.Unit = .days
    @State private var quickExactDate = Date().addingTimeInterval(3600)
    @State private var isDropTargeted = false
    @State private var isHoveringResize = false
    @State private var dragStartHeight: CGFloat? = nil
    @State private var dragStartRows: Int = 1
    @State private var dragVisualOffsetX: CGFloat = 0
    @State private var dragVisualOffsetY: CGFloat = 0
    @State private var dragMovedSlots: Int = 0
    @State private var dragMovedRows: Int = 0
    @State private var wrapColumnCount: Int = 1
    @FocusState private var isSearchFocused: Bool

    private var popoverEdge: Edge {
        switch store.dockEdge {
        case .right: return .leading
        case .bottom: return .top
        default: return .trailing
        }
    }

    var body: some View {
        Group {
            if store.dockEdge.isVertical {
                HStack(spacing: 0) {
                    if store.dockEdge == .right {
                        verticalResizeBar(invertDelta: true)
                    }

                    VStack(alignment: .leading, spacing: 10) {
                        compactGridMenu
                            .padding(.top, 10)

                        verticalCardsArea
                    }
                    .padding(.horizontal, 10)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)

                    if store.dockEdge == .left {
                        verticalResizeBar(invertDelta: false)
                    }
                }
            } else {
                VStack(spacing: 0) {
                    if store.dockEdge == .bottom {
                        horizontalResizeBar(invertDelta: true)
                    }

                    HStack(alignment: .top, spacing: 14) {
                        leftVerticalMenu
                            .padding(.top, 10)

                        horizontalCardsArea
                    }
                    .padding(.leading, 16)

                    Spacer(minLength: 0)

                    if store.dockEdge == .top {
                        horizontalResizeBar(invertDelta: false)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Color.black.opacity(0.001))
        .overlay(alignment: .bottom) {
            if let toast = store.toastMessage {
                let pal = store.palette
                HStack(spacing: 8) {
                    Text(toast)
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundColor(pal.isLight ? pal.primaryText : .white)
                    if store.canUndoDelete {
                        Button("撤销") {
                            store.undoDelete()
                        }
                        .buttonStyle(.plain)
                        .font(.system(size: 11, weight: .bold))
                        .foregroundColor(.white)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 2)
                        .background(Capsule().fill(Color.accentColor))
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 5)
                .background(Capsule().fill(pal.isLight ? Color(red: 1.0, green: 0.985, blue: 0.94).opacity(0.96) : Color(red: 0.12, green: 0.13, blue: 0.15).opacity(0.92)))
                .overlay(Capsule().stroke(pal.cardBorder, lineWidth: 0.7))
                .shadow(color: .black.opacity(pal.isLight ? 0.18 : 0.3), radius: 6, y: 3)
                .padding(.bottom, 18)
                .transition(.opacity)
            }
        }
        .overlay(
            RoundedRectangle(cornerRadius: 0)
                .stroke(isDropTargeted ? Color.accentColor.opacity(0.85) : .clear, lineWidth: 2)
        )
        .onDrop(of: [.fileURL, .image, .utf8PlainText], isTargeted: $isDropTargeted) { providers in
            handleDrop(providers: providers)
        }
        .onChange(of: store.isQuickAdding) { _, adding in
            if adding {
                openComposer()
            }
        }
        .onChange(of: store.isSearching) { _, searching in
            if searching {
                onRequestFocus()
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
                    isSearchFocused = true
                }
            } else {
                store.searchQuery = ""
                isSearchFocused = false
            }
        }
        .onChange(of: showComposerPopover) { _, shown in
            store.activePopoverCount = max(0, store.activePopoverCount + (shown ? 1 : -1))
            if !shown {
                store.isQuickAdding = false
            }
        }
        .onChange(of: showDisplayPopover) { _, shown in
            store.activePopoverCount = max(0, store.activePopoverCount + (shown ? 1 : -1))
        }
    }

    // MARK: - 左侧竖排舒适菜单栏（与卡片同色系哑光深灰，大字号大点击区）

    private var leftVerticalMenu: some View {
        let pal = store.palette
        return VStack(spacing: 3) {
            menuRow(
                icon: "plus",
                title: "新建",
                active: showComposerPopover,
                tint: pal.primaryText
            ) {
                openComposer()
            }
            .popover(isPresented: $showComposerPopover, arrowEdge: popoverEdge) {
                composerPopover
            }

            menuRow(
                icon: store.isPinned ? "pin.fill" : "pin",
                title: store.isPinned ? "已钉住" : "自动藏",
                active: store.isPinned,
                tint: Color(red: 0.88, green: 0.54, blue: 0.14)
            ) {
                store.isPinned.toggle()
                store.showToast(store.isPinned ? "已钉住：常驻屏幕\(store.dockEdge.shortLabel)" : "已取消钉住：移开自动隐藏")
            }

            menuRow(
                icon: store.showingHistory ? "tray" : "clock.arrow.circlepath",
                title: store.showingHistory ? "待办" : (store.allCompletedCount == 0 ? "历史" : "历史 \(store.allCompletedCount)"),
                active: store.showingHistory,
                tint: Color(red: 0.18, green: 0.62, blue: 0.82)
            ) {
                withAnimation(.easeInOut(duration: 0.18)) {
                    store.showingHistory.toggle()
                }
            }

            if store.showingHistory {
                HStack(spacing: 3) {
                    Button {
                        store.copyWeeklyReportMarkdown()
                    } label: {
                        HStack(spacing: 3) {
                            Image(systemName: "doc.on.clipboard")
                                .font(.system(size: 10.5, weight: .semibold))
                            Text("周报")
                                .font(.system(size: 11, weight: .medium))
                        }
                        .foregroundColor(Color(red: 0.20, green: 0.68, blue: 0.44))
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(pal.menuItemBg))
                    }
                    .buttonStyle(.plain)
                    .help("一键复制本周已完成与进行中周报（Markdown）")

                    if store.allCompletedCount > 0 {
                        Button {
                            store.clearCompleted()
                        } label: {
                            Image(systemName: "trash")
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundColor(Color(red: 0.90, green: 0.36, blue: 0.34))
                                .frame(width: 24)
                                .frame(maxHeight: .infinity)
                                .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(pal.menuItemBg))
                        }
                        .buttonStyle(.plain)
                        .help("清空已完成历史")
                    }
                }
            } else if store.isSearching {
                HStack(spacing: 4) {
                    TextField("搜索...", text: $store.searchQuery)
                        .textFieldStyle(.plain)
                        .font(.system(size: 12))
                        .foregroundColor(pal.primaryText)
                        .focused($isSearchFocused)
                    Button {
                        withAnimation(.easeOut(duration: 0.16)) {
                            store.isSearching = false
                        }
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.system(size: 12))
                            .foregroundColor(pal.mutedText)
                    }
                    .buttonStyle(.plain)
                }
                .padding(.horizontal, 8)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(pal.subtleFill))
            } else {
                menuRow(
                    icon: "magnifyingglass",
                    title: "搜索",
                    active: false,
                    tint: pal.primaryText
                ) {
                    withAnimation(.easeOut(duration: 0.16)) {
                        store.isSearching = true
                    }
                }
            }

            menuRow(
                icon: store.isWrapMode ? "square.grid.2x2" : "rectangle.split.3x1",
                title: store.isWrapMode ? "换行" : "单行",
                active: store.isWrapMode,
                tint: Color(red: 0.52, green: 0.44, blue: 0.92)
            ) {
                withAnimation(.easeInOut(duration: 0.18)) {
                    store.isWrapMode.toggle()
                }
                store.showToast(store.isWrapMode ? "已切换：超出屏幕自动换行" : "已切换：单行横向滚动")
            }

            displayPickerMenu
        }
        .padding(6)
        .frame(width: store.isSearching ? 124 : 96, height: store.cardHeight)
        .background(
            RoundedRectangle(cornerRadius: 13, style: .continuous)
                .fill(pal.menuBg)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 13, style: .continuous)
                .stroke(pal.cardBorder, lineWidth: pal.isLight ? 0.9 : 0.6)
        )
        .shadow(color: .black.opacity(pal.isLight ? 0.14 : 0.28), radius: 2, x: 0, y: 1)
        .shadow(color: .black.opacity(pal.isLight ? 0.18 : 0.34), radius: 11, x: 0, y: 6)
        .animation(.easeOut(duration: 0.18), value: store.isSearching)
    }

    private func menuRow(
        icon: String,
        title: String,
        active: Bool,
        tint: Color,
        action: @escaping () -> Void
    ) -> some View {
        let pal = store.palette
        return Button(action: action) {
            HStack(spacing: 6) {
                Image(systemName: icon)
                    .font(.system(size: 11.5, weight: .semibold))
                    .frame(width: 15)
                Text(title)
                    .font(.system(size: 12, weight: .medium))
                    .lineLimit(1)
                Spacer(minLength: 0)
            }
            .foregroundColor(active ? tint : pal.primaryText.opacity(0.86))
            .padding(.horizontal, 8)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .contentShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
            .background(
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .fill(active ? tint.opacity(0.18) : pal.menuItemBg)
            )
        }
        .buttonStyle(.plain)
    }

    /// 左侧快捷显示器切换入口（改用统一 menuRow + popover，避免 SwiftUI Menu 在暗底卡片中被压缩或文字变黑）
    private var displayPickerMenu: some View {
        let isSpecified = store.preferredDisplayID != nil
        let tint = Color(red: 0.56, green: 0.78, blue: 1.0)

        return menuRow(
            icon: "display",
            title: "屏幕",
            active: isSpecified || showDisplayPopover,
            tint: tint
        ) {
            onRequestFocus()
            showDisplayPopover.toggle()
        }
        .popover(isPresented: $showDisplayPopover, arrowEdge: popoverEdge) {
            displayPickerPopover
        }
        .help(isSpecified ? "当前指定显示器：\(store.preferredDisplayName ?? "外接屏")（点击切换）" : "当前跟随鼠标所在屏幕（点击指定显示器）")
    }

    /// 显示器切换浮层内容
    private var displayPickerPopover: some View {
        let displays = TaskStore.availableDisplays()
        let activeIdx = TaskStore.resolvePreferredDisplayIndex(
            preferredID: store.preferredDisplayID,
            preferredName: store.preferredDisplayName,
            displays: displays
        )
        let isSpecified = store.preferredDisplayID != nil

        return VStack(alignment: .leading, spacing: 4) {
            displayOptionButton(title: "跟随鼠标所在屏幕", selected: !isSpecified) {
                store.selectDisplay(id: nil, name: nil)
                showDisplayPopover = false
            }

            if !displays.isEmpty {
                Divider()
                    .padding(.vertical, 2)
            }

            ForEach(Array(displays.enumerated()), id: \.element.id) { idx, display in
                displayOptionButton(title: display.label, selected: activeIdx == idx) {
                    store.selectDisplay(id: display.id, name: display.name)
                    showDisplayPopover = false
                }
            }
        }
        .padding(8)
        .frame(minWidth: 220)
    }

    private func displayOptionButton(title: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Image(systemName: selected ? "checkmark" : "")
                    .font(.system(size: 10.5, weight: .bold))
                    .frame(width: 14)
                    .foregroundColor(.accentColor)
                Text(title)
                    .font(.system(size: 12))
                    .lineLimit(1)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .contentShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
            .background(
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .fill(selected ? Color.accentColor.opacity(0.14) : .clear)
            )
        }
        .buttonStyle(.plain)
    }

    /// 顶部/底部停靠时的卡片区域（支持单行横向与自动换行网格）
    @ViewBuilder
    private var horizontalCardsArea: some View {
        if store.isWrapMode {
            GeometryReader { geo in
                let availW = max(store.cardWidth, geo.size.width - 18)
                let cols = store.wrapColumns(forAvailableWidth: availW)
                let gridCols = Array(
                    repeating: GridItem(.fixed(store.cardWidth), spacing: 14, alignment: .top),
                    count: cols
                )
                ScrollView(.vertical, showsIndicators: false) {
                    LazyVGrid(columns: gridCols, alignment: .leading, spacing: 12) {
                        cardsContent(cols: cols)
                    }
                    .padding(.trailing, 18)
                    .padding(.bottom, 10)
                }
                .onAppear { wrapColumnCount = cols }
                .onChange(of: cols) { _, newCols in wrapColumnCount = newCols }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        } else {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 14) {
                    cardsContent(cols: 1)
                }
                .padding(.trailing, 18)
                .padding(.bottom, 10)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    /// 左侧/右侧停靠时的纵向卡片区域（默认单列竖排，换行模式自动多列排布）
    @ViewBuilder
    private var verticalCardsArea: some View {
        GeometryReader { geo in
            let availW = max(store.cardWidth, geo.size.width)
            let cols = store.isWrapMode ? store.wrapColumns(forAvailableWidth: availW) : 1
            let gridCols = Array(
                repeating: GridItem(.fixed(store.cardWidth), spacing: 14, alignment: .top),
                count: cols
            )
            ScrollView(.vertical, showsIndicators: false) {
                LazyVGrid(columns: gridCols, alignment: .leading, spacing: 12) {
                    cardsContent(cols: cols)
                }
                .padding(.bottom, 14)
            }
            .onAppear { wrapColumnCount = cols }
            .onChange(of: cols) { _, newCols in wrapColumnCount = newCols }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    /// 左侧/右侧停靠时的紧凑双列顶部菜单栏
    private var compactGridMenu: some View {
        let pal = store.palette
        let menuCols = [GridItem(.flexible(), spacing: 4), GridItem(.flexible(), spacing: 4)]
        return VStack(spacing: 4) {
            LazyVGrid(columns: menuCols, spacing: 4) {
                menuRow(icon: "plus", title: "新建", active: showComposerPopover, tint: pal.primaryText) {
                    openComposer()
                }
                .frame(height: 25)
                .popover(isPresented: $showComposerPopover, arrowEdge: popoverEdge) {
                    composerPopover
                }

                menuRow(
                    icon: store.isPinned ? "pin.fill" : "pin",
                    title: store.isPinned ? "已钉住" : "自动藏",
                    active: store.isPinned,
                    tint: Color(red: 0.88, green: 0.54, blue: 0.14)
                ) {
                    store.isPinned.toggle()
                    store.showToast(store.isPinned ? "已钉住：常驻屏幕\(store.dockEdge.shortLabel)" : "已取消钉住：移开自动隐藏")
                }
                .frame(height: 25)

                menuRow(
                    icon: store.showingHistory ? "tray" : "clock.arrow.circlepath",
                    title: store.showingHistory ? "待办" : (store.allCompletedCount == 0 ? "历史" : "历史 \(store.allCompletedCount)"),
                    active: store.showingHistory,
                    tint: Color(red: 0.18, green: 0.62, blue: 0.82)
                ) {
                    withAnimation(.easeInOut(duration: 0.18)) {
                        store.showingHistory.toggle()
                    }
                }
                .frame(height: 25)

                if store.showingHistory {
                    menuRow(icon: "doc.on.clipboard", title: "周报", active: false, tint: Color(red: 0.20, green: 0.68, blue: 0.44)) {
                        store.copyWeeklyReportMarkdown()
                    }
                    .frame(height: 25)
                } else {
                    menuRow(icon: "magnifyingglass", title: store.isSearching ? "收搜" : "搜索", active: store.isSearching, tint: pal.primaryText) {
                        withAnimation(.easeOut(duration: 0.16)) {
                            store.isSearching.toggle()
                        }
                    }
                    .frame(height: 25)
                }

                menuRow(
                    icon: store.isWrapMode ? "square.grid.2x2" : "rectangle.split.3x1",
                    title: store.isWrapMode ? "多列" : "单列",
                    active: store.isWrapMode,
                    tint: Color(red: 0.52, green: 0.44, blue: 0.92)
                ) {
                    withAnimation(.easeInOut(duration: 0.18)) {
                        store.isWrapMode.toggle()
                    }
                    store.showToast(store.isWrapMode ? "已切换：多列展开" : "已切换：单列滚动")
                }
                .frame(height: 25)

                displayPickerMenu
                    .frame(height: 25)
            }

            if store.isSearching {
                HStack(spacing: 4) {
                    TextField("搜索便签...", text: $store.searchQuery)
                        .textFieldStyle(.plain)
                        .font(.system(size: 12))
                        .foregroundColor(pal.primaryText)
                        .focused($isSearchFocused)
                    Button {
                        withAnimation(.easeOut(duration: 0.16)) {
                            store.isSearching = false
                        }
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.system(size: 12))
                            .foregroundColor(pal.mutedText)
                    }
                    .buttonStyle(.plain)
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 5)
                .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(pal.subtleFill))
            }
        }
        .padding(6)
        .frame(width: store.cardWidth)
        .background(
            RoundedRectangle(cornerRadius: 13, style: .continuous)
                .fill(pal.menuBg)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 13, style: .continuous)
                .stroke(pal.cardBorder, lineWidth: pal.isLight ? 0.9 : 0.6)
        )
        .shadow(color: .black.opacity(pal.isLight ? 0.14 : 0.28), radius: 2, x: 0, y: 1)
        .shadow(color: .black.opacity(pal.isLight ? 0.18 : 0.34), radius: 11, x: 0, y: 6)
    }

    // MARK: - 边缘居中极细缩放条（适配四边停靠方向）

    private func horizontalResizeBar(invertDelta: Bool) -> some View {
        let pal = store.palette
        return HStack {
            Spacer()
            Capsule()
                .fill(isHoveringResize || store.isResizingBar ? pal.resizePillActive : pal.resizePill)
                .frame(width: isHoveringResize || store.isResizingBar ? 58 : 40, height: 4)
                .shadow(color: .black.opacity(0.35), radius: 2, y: 1)
                .animation(.easeOut(duration: 0.15), value: isHoveringResize)
            Spacer()
        }
        .frame(height: 14)
        .contentShape(Rectangle())
        .onHover { hovering in
            isHoveringResize = hovering
            if hovering {
                NSCursor.resizeUpDown.push()
            } else {
                NSCursor.pop()
            }
        }
        .gesture(
            DragGesture(minimumDistance: 1, coordinateSpace: .global)
                .onChanged { value in
                    if dragStartHeight == nil {
                        dragStartHeight = store.panelHeight
                        let displayed = max(1, store.showingHistory ? store.completedItems.count : store.activeItems.count)
                        dragStartRows = store.isWrapMode ? max(1, (displayed + max(1, wrapColumnCount) - 1) / max(1, wrapColumnCount)) : 1
                        store.isResizingBar = true
                    }
                    if let base = dragStartHeight {
                        let signedDelta = invertDelta ? -value.translation.height : value.translation.height
                        store.panelHeight = base + signedDelta / CGFloat(dragStartRows)
                    }
                }
                .onEnded { _ in
                    dragStartHeight = nil
                    dragStartRows = 1
                    store.isResizingBar = false
                }
        )
        .help("上下拖动调整卡片大小")
    }

    private func verticalResizeBar(invertDelta: Bool) -> some View {
        let pal = store.palette
        return VStack {
            Spacer()
            Capsule()
                .fill(isHoveringResize || store.isResizingBar ? pal.resizePillActive : pal.resizePill)
                .frame(width: 4, height: isHoveringResize || store.isResizingBar ? 58 : 40)
                .shadow(color: .black.opacity(0.35), radius: 2, x: 1)
                .animation(.easeOut(duration: 0.15), value: isHoveringResize)
            Spacer()
        }
        .frame(width: 12)
        .contentShape(Rectangle())
        .onHover { hovering in
            isHoveringResize = hovering
            if hovering {
                NSCursor.resizeLeftRight.push()
            } else {
                NSCursor.pop()
            }
        }
        .gesture(
            DragGesture(minimumDistance: 1, coordinateSpace: .global)
                .onChanged { value in
                    if dragStartHeight == nil {
                        dragStartHeight = store.panelHeight
                        store.isResizingBar = true
                    }
                    if let base = dragStartHeight {
                        let signedDelta = invertDelta ? -value.translation.width : value.translation.width
                        store.panelHeight = base + signedDelta
                    }
                }
                .onEnded { _ in
                    dragStartHeight = nil
                    store.isResizingBar = false
                }
        )
        .help("左右拖动调整卡片大小")
    }

    private func emptyCard(title: String, subtitle: String) -> some View {
        let pal = store.palette
        return ZStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 6) {
                Text(title)
                    .font(.system(size: 13.5, weight: .medium))
                    .foregroundColor(pal.primaryText.opacity(0.84))
                Text(subtitle)
                    .font(.system(size: 12))
                    .foregroundColor(pal.mutedText)
                    .lineSpacing(3)
                Spacer()
            }
            .padding(14)
            .frame(width: store.cardWidth, height: store.cardHeight, alignment: .topLeading)
            .background(
                RoundedRectangle(cornerRadius: 13, style: .continuous)
                    .fill(pal.cardBg.opacity(0.94))
            )
            .overlay(
                RoundedRectangle(cornerRadius: 13, style: .continuous)
                    .stroke(pal.cardBorder, lineWidth: pal.isLight ? 0.9 : 0.6)
            )
            .shadow(color: .black.opacity(pal.isLight ? 0.16 : 0.32), radius: 10, x: 0, y: 6)
            .padding(.top, 10)

            ClothespinView(priority: .normal) {}
        }
    }

    // MARK: - 独立新建便签浮层（支持自定义默认模板 + 周期提醒）

    private var activeTemplate: CustomTemplate {
        store.templates.first(where: { $0.id == selectedTemplateID })
            ?? store.templates.first
            ?? CustomTemplate.defaults[0]
    }

    private var composerPopover: some View {
        let currentTpl = activeTemplate
        return VStack(alignment: .leading, spacing: 10) {
            // 可自定义模板切换栏（默认「需求 / 事项」，支持行内编辑默认子步骤与新建自定义模板）
            HStack(spacing: 6) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 4) {
                        ForEach(store.templates) { tpl in
                            let selected = tpl.id == currentTpl.id
                            Button(tpl.name) {
                                selectedTemplateID = tpl.id
                                if showTemplateEditor {
                                    editingTemplateName = tpl.name
                                    editingTemplateStepsText = tpl.steps.joined(separator: "\n")
                                }
                            }
                            .buttonStyle(.plain)
                            .font(.system(size: 11.5, weight: selected ? .semibold : .regular))
                            .foregroundColor(selected ? .white : .primary)
                            .padding(.horizontal, 9)
                            .padding(.vertical, 3.5)
                            .background(
                                Capsule().fill(selected ? Color.accentColor : Color.primary.opacity(0.08))
                            )
                        }
                    }
                }

                Button {
                    showTemplateEditor.toggle()
                    if showTemplateEditor {
                        editingTemplateName = currentTpl.name
                        editingTemplateStepsText = currentTpl.steps.joined(separator: "\n")
                    }
                } label: {
                    Image(systemName: showTemplateEditor ? "checkmark.circle.fill" : "slider.horizontal.3")
                        .font(.system(size: 11.5))
                }
                .buttonStyle(.borderless)
                .help("自定义模板默认子步骤 / 新增模板")
            }

            if showTemplateEditor {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 6) {
                        TextField("模板名称", text: $editingTemplateName)
                            .textFieldStyle(.roundedBorder)
                            .font(.system(size: 11.5))
                        Button("保存") {
                            let steps = TaskStore.parseChecklistLines(editingTemplateStepsText)
                            store.saveTemplate(id: currentTpl.id, name: editingTemplateName, steps: steps)
                            showTemplateEditor = false
                        }
                        .buttonStyle(.borderedProminent)
                        .controlSize(.mini)
                        Button("+ 新增") {
                            let name = editingTemplateName.trimmingCharacters(in: .whitespacesAndNewlines)
                            let finalName = name.isEmpty || name == currentTpl.name ? "模板\(store.templates.count + 1)" : name
                            let steps = TaskStore.parseChecklistLines(editingTemplateStepsText)
                            if let added = store.addTemplate(name: finalName, steps: steps) {
                                selectedTemplateID = added.id
                            }
                            showTemplateEditor = false
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.mini)
                        if store.templates.count > 1 {
                            Button("删", role: .destructive) {
                                store.deleteTemplate(id: currentTpl.id)
                                selectedTemplateID = store.templates.first?.id ?? "requirement"
                                showTemplateEditor = false
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.mini)
                        }
                    }
                    TextEditor(text: $editingTemplateStepsText)
                        .font(.system(size: 11.5))
                        .frame(height: 54)
                        .scrollContentBackground(.hidden)
                        .padding(4)
                        .background(RoundedRectangle(cornerRadius: 6).fill(Color.primary.opacity(0.06)))
                        .overlay(alignment: .topLeading) {
                            if editingTemplateStepsText.isEmpty {
                                Text("默认子步骤（每行一条，留空则无默认步骤）")
                                    .font(.system(size: 11))
                                    .foregroundColor(.secondary)
                                    .padding(8)
                                    .allowsHitTesting(false)
                            }
                        }
                }
                .padding(8)
                .background(RoundedRectangle(cornerRadius: 8).fill(Color.primary.opacity(0.05)))
            } else {
                Text(currentTpl.steps.isEmpty ? "无默认子步骤" : currentTpl.steps.joined(separator: " · "))
                    .font(.system(size: 11))
                    .foregroundColor(.secondary)
                    .lineLimit(1)
            }

            TextField("便签标题（可选）", text: $quickTitle)
                .textFieldStyle(.plain)
                .font(.system(size: 14.5, weight: .semibold))

            Divider()

            if let img = quickImage {
                HStack(spacing: 8) {
                    Image(nsImage: img)
                        .resizable()
                        .scaledToFill()
                        .frame(width: 56, height: 38)
                        .clipShape(RoundedRectangle(cornerRadius: 6))
                    Text("已添加图片")
                        .font(.system(size: 11.5))
                        .foregroundColor(.secondary)
                    Spacer()
                    Button("移除") {
                        quickImage = nil
                    }
                    .buttonStyle(.borderless)
                    .controlSize(.small)
                }
            }

            TextEditor(text: $quickBody)
                .font(.system(size: 13))
                .frame(height: 82)
                .scrollContentBackground(.hidden)
                .padding(6)
                .background(RoundedRectangle(cornerRadius: 8).fill(Color.primary.opacity(0.06)))

            // 自然语言时间识别提示（输入如「明天下午3点 评审」「30分钟后 提测」自动挂上提醒）
            if quickReminderMinutes == nil && quickReminderDate == nil,
               let autoRem = NaturalReminderParser.parse("\(quickTitle) \(quickBody)") {
                HStack(spacing: 5) {
                    Image(systemName: "sparkles")
                        .font(.system(size: 10))
                        .foregroundColor(.accentColor)
                    Text("自动识别提醒：\(autoRem.displayText)（\(autoRem.matchedText)）")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundColor(.accentColor)
                    Spacer()
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 4)
                .background(RoundedRectangle(cornerRadius: 6).fill(Color.accentColor.opacity(0.11)))
            }

            HStack(spacing: 6) {
                Button {
                    quickPriority = quickPriority.next
                } label: {
                    HStack(spacing: 4) {
                        Circle()
                            .fill(quickPriority.clipColor)
                            .frame(width: 7, height: 7)
                        Text(quickPriority.label)
                            .font(.system(size: 11))
                    }
                }
                .buttonStyle(.bordered)
                .controlSize(.small)

                Button {
                    showQuickReminderEditor.toggle()
                } label: {
                    Label(quickReminderLabel, systemImage: "alarm")
                        .font(.system(size: 11))
                }
                .buttonStyle(.bordered)
                .controlSize(.small)

                Menu {
                    Button("粘贴剪贴板图片") {
                        if let img = store.clipboardImage() {
                            quickImage = img
                        } else {
                            store.showToast("剪贴板里没有图片")
                        }
                    }
                    Button("选择本地图片...") {
                        store.pickImageFromDisk { img in
                            quickImage = img
                        }
                    }
                } label: {
                    Label("图片", systemImage: "photo")
                        .font(.system(size: 11))
                }
                .menuStyle(.borderedButton)
                .controlSize(.small)

                Spacer()

                Button("挂上") {
                    submitQuickTask()
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
                .keyboardShortcut(.return, modifiers: .command)
                .disabled(!canSubmitQuick)
            }

            if showQuickReminderEditor {
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 6) {
                        Text("重复")
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundColor(.secondary)
                        Picker("", selection: $quickReminderRepeat) {
                            ForEach(ReminderRepeat.allCases) { r in
                                Text(r.label).tag(r)
                            }
                        }
                        .pickerStyle(.segmented)
                        .labelsHidden()
                    }
                    Picker("", selection: $quickReminderMode) {
                        ForEach(ReminderPickerView.Mode.allCases) { m in
                            Text(m.rawValue).tag(m)
                        }
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()

                    if quickReminderMode == .countdown {
                        HStack(spacing: 5) {
                            ForEach([("15分", 15), ("1小时", 60), ("1天", 1440), ("3天", 4320)], id: \.1) { label, mins in
                                Button(label) {
                                    quickReminderMinutes = mins
                                    quickReminderDate = nil
                                    showQuickReminderEditor = false
                                }
                                .buttonStyle(.bordered)
                                .controlSize(.mini)
                            }
                            if quickReminderMinutes != nil || quickReminderDate != nil {
                                Button("清除") {
                                    quickReminderMinutes = nil
                                    quickReminderDate = nil
                                    showQuickReminderEditor = false
                                }
                                .buttonStyle(.bordered)
                                .controlSize(.mini)
                            }
                        }
                        HStack(spacing: 6) {
                            TextField("数值", text: $quickCustomValue)
                                .textFieldStyle(.roundedBorder)
                                .frame(width: 52)
                            Picker("", selection: $quickCustomUnit) {
                                ForEach(ReminderPickerView.Unit.allCases) { u in
                                    Text(u.rawValue).tag(u)
                                }
                            }
                            .labelsHidden()
                            .frame(width: 66)
                            Button("确定") {
                                if let v = Int(quickCustomValue.trimmingCharacters(in: .whitespaces)), v > 0 {
                                    quickReminderMinutes = v * quickCustomUnit.multiplier
                                    quickReminderDate = nil
                                    showQuickReminderEditor = false
                                }
                            }
                            .buttonStyle(.borderedProminent)
                            .controlSize(.mini)
                        }
                    } else {
                        DatePicker(
                            "",
                            selection: $quickExactDate,
                            in: Date()...,
                            displayedComponents: [.date, .hourAndMinute]
                        )
                        .labelsHidden()
                        .datePickerStyle(.compact)

                        HStack {
                            Spacer()
                            if quickReminderMinutes != nil || quickReminderDate != nil {
                                Button("清除") {
                                    quickReminderMinutes = nil
                                    quickReminderDate = nil
                                    showQuickReminderEditor = false
                                }
                                .buttonStyle(.bordered)
                                .controlSize(.mini)
                            }
                            Button("确定") {
                                quickReminderDate = quickExactDate
                                quickReminderMinutes = nil
                                showQuickReminderEditor = false
                            }
                            .buttonStyle(.borderedProminent)
                            .controlSize(.mini)
                        }
                    }
                }
                .padding(8)
                .background(RoundedRectangle(cornerRadius: 8).fill(Color.primary.opacity(0.05)))
            }
        }
        .padding(14)
        .frame(width: 322)
    }

    // MARK: - Helpers

    /// 卡片列表主体（复用给单行横向滚动与自动换行网格两种模式）
    @ViewBuilder
    private func cardsContent(cols: Int) -> some View {
        if store.showingHistory {
            if store.completedItems.isEmpty {
                emptyCard(
                    title: store.searchQuery.isEmpty ? "暂无已完成记录" : "未找到匹配的历史便签",
                    subtitle: store.searchQuery.isEmpty ? "在卡片右上角点 ✓ 即可归档到这里" : "试试换个关键词"
                )
            } else {
                ForEach(store.completedItems) { item in
                    ClothespinCardView(store: store, item: item)
                }
            }
        } else {
            if store.activeItems.isEmpty {
                emptyCard(
                    title: store.searchQuery.isEmpty ? "还没有临时任务" : "未找到匹配的待办便签",
                    subtitle: store.searchQuery.isEmpty ? "点左侧「+ 新建」或拖入图片挂上来" : "试试换个关键词"
                )
                .onTapGesture {
                    if store.searchQuery.isEmpty { openComposer() }
                }
            } else {
                ForEach(store.activeItems) { item in
                    let isDragging = store.draggingTaskID == item.id
                    ClothespinCardView(store: store, item: item)
                        .zIndex(isDragging ? 20 : 0)
                        .offset(
                            x: isDragging ? dragVisualOffsetX : 0,
                            y: isDragging ? (dragVisualOffsetY - 3) : 0
                        )
                        .gesture(cardReorderGesture(for: item, cols: cols))
                }
            }
        }
    }

    /// 卡片拖拽排序手势（单行横向 + 换行二维网格换位，避免 macOS .onDrag 与点击/外图拖入冲突）
    private func cardReorderGesture(for item: TaskItem, cols: Int) -> some Gesture {
        DragGesture(minimumDistance: 6, coordinateSpace: .global)
            .onChanged { value in
                if store.draggingTaskID == nil {
                    store.draggingTaskID = item.id
                    dragMovedSlots = 0
                    dragMovedRows = 0
                }
                guard store.draggingTaskID == item.id else { return }

                let stepX = store.cardWidth + 14
                let stepY = store.cardHeight + 22
                let allowVertical = store.isWrapMode || store.dockEdge.isVertical
                let allowHorizontal = !store.dockEdge.isVertical || (store.isWrapMode && cols > 1)
                var visualX = allowHorizontal ? (value.translation.width - CGFloat(dragMovedSlots) * stepX) : 0
                var visualY = allowVertical ? (value.translation.height - CGFloat(dragMovedRows) * stepY) : 0

                if allowHorizontal {
                    while visualX > stepX * 0.52 {
                        let ordered = store.activeItems
                        guard let idx = ordered.firstIndex(where: { $0.id == item.id }),
                              idx + 1 < ordered.count,
                              (!allowVertical || (idx % max(1, cols)) + 1 < max(1, cols)) else { break }
                        let nextID = ordered[idx + 1].id
                        withAnimation(.spring(response: 0.24, dampingFraction: 0.82)) {
                            store.moveActiveTask(fromID: item.id, toID: nextID)
                        }
                        dragMovedSlots += 1
                        visualX -= stepX
                    }

                    while visualX < -stepX * 0.52 {
                        let ordered = store.activeItems
                        guard let idx = ordered.firstIndex(where: { $0.id == item.id }),
                              idx - 1 >= 0,
                              (!allowVertical || (idx % max(1, cols)) > 0) else { break }
                        let prevID = ordered[idx - 1].id
                        withAnimation(.spring(response: 0.24, dampingFraction: 0.82)) {
                            store.moveActiveTask(fromID: item.id, toID: prevID)
                        }
                        dragMovedSlots -= 1
                        visualX += stepX
                    }
                }

                if allowVertical && cols > 0 {
                    while visualY > stepY * 0.52 {
                        let ordered = store.activeItems
                        guard let idx = ordered.firstIndex(where: { $0.id == item.id }),
                              idx + cols < ordered.count else { break }
                        let downID = ordered[idx + cols].id
                        withAnimation(.spring(response: 0.24, dampingFraction: 0.82)) {
                            store.moveActiveTask(fromID: item.id, toID: downID)
                        }
                        dragMovedRows += 1
                        visualY -= stepY
                    }

                    while visualY < -stepY * 0.52 {
                        let ordered = store.activeItems
                        guard let idx = ordered.firstIndex(where: { $0.id == item.id }),
                              idx - cols >= 0 else { break }
                        let upID = ordered[idx - cols].id
                        withAnimation(.spring(response: 0.24, dampingFraction: 0.82)) {
                            store.moveActiveTask(fromID: item.id, toID: upID)
                        }
                        dragMovedRows -= 1
                        visualY += stepY
                    }
                }

                dragVisualOffsetX = visualX
                dragVisualOffsetY = visualY
            }
            .onEnded { _ in
                withAnimation(.spring(response: 0.26, dampingFraction: 0.82)) {
                    dragVisualOffsetX = 0
                    dragVisualOffsetY = 0
                }
                dragMovedSlots = 0
                dragMovedRows = 0
                store.draggingTaskID = nil
            }
    }

    private func openComposer() {
        onRequestFocus()
        store.showingHistory = false
        showComposerPopover = true
    }

    private var canSubmitQuick: Bool {
        !quickTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            || !quickBody.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            || quickImage != nil
    }

    private var quickReminderLabel: String {
        if let date = quickReminderDate {
            let f = DateFormatter()
            f.dateFormat = "MM-dd HH:mm"
            return f.string(from: date)
        }
        guard let m = quickReminderMinutes else { return "提醒" }
        if m % 1440 == 0 { return "\(m / 1440)天" }
        if m % 60 == 0 { return "\(m / 60)小时" }
        return "\(m)分"
    }

    private func submitQuickTask() {
        guard canSubmitQuick else { return }
        // 未手动指定提醒时间时，尝试应用自然语言自动识别的提醒时间
        let resolvedDate: Date?
        if quickReminderDate != nil {
            resolvedDate = quickReminderDate
        } else if quickReminderMinutes == nil,
                  let autoRem = NaturalReminderParser.parse("\(quickTitle) \(quickBody)") {
            resolvedDate = autoRem.date
        } else {
            resolvedDate = nil
        }
        store.addTask(
            title: quickTitle,
            body: quickBody,
            image: quickImage,
            priority: quickPriority,
            checklist: activeTemplate.checklistItems,
            reminderMinutes: resolvedDate == nil ? quickReminderMinutes : nil,
            reminderDate: resolvedDate,
            reminderRepeat: quickReminderRepeat
        )
        quickTitle = ""
        quickBody = ""
        quickImage = nil
        quickPriority = .normal
        quickReminderMinutes = nil
        quickReminderDate = nil
        quickReminderRepeat = .none
        showQuickReminderEditor = false
        showTemplateEditor = false
        showComposerPopover = false
    }

    private func handleDrop(providers: [NSItemProvider]) -> Bool {
        var handled = false
        for provider in providers {
            if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
                handled = true
                provider.loadItem(forTypeIdentifier: UTType.fileURL.identifier, options: nil) { data, _ in
                    guard let urlData = data as? Data,
                          let url = URL(dataRepresentation: urlData, relativeTo: nil) else { return }
                    if let img = NSImage(contentsOf: url) {
                        Task { @MainActor in
                            store.addTask(title: url.deletingPathExtension().lastPathComponent, body: "", image: img)
                            store.showToast("已挂上图片便签")
                        }
                    } else if let text = try? String(contentsOf: url, encoding: .utf8) {
                        Task { @MainActor in
                            store.addTask(title: url.deletingPathExtension().lastPathComponent, body: String(text.prefix(400)))
                        }
                    }
                }
            } else if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
                handled = true
                provider.loadDataRepresentation(forTypeIdentifier: UTType.image.identifier) { data, _ in
                    guard let data, let img = NSImage(data: data) else { return }
                    Task { @MainActor in
                        store.addTask(title: "", body: "", image: img)
                        store.showToast("已挂上截图便签")
                    }
                }
            } else if provider.hasItemConformingToTypeIdentifier(UTType.utf8PlainText.identifier) {
                handled = true
                provider.loadItem(forTypeIdentifier: UTType.utf8PlainText.identifier, options: nil) { item, _ in
                    let text: String?
                    if let str = item as? String {
                        text = str
                    } else if let data = item as? Data {
                        text = String(data: data, encoding: .utf8)
                    } else {
                        text = nil
                    }
                    if let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        if UUID(uuidString: text) != nil { return }
                        Task { @MainActor in
                            store.addTask(title: "", body: text)
                            store.showToast("已挂上文字便签")
                        }
                    }
                }
            }
        }
        return handled
    }
}
