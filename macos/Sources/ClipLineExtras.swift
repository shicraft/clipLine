import AppKit
import Foundation
import SwiftUI

// MARK: - 1. 自然语言中文提醒解析器（参考 Things 3 / 滴答清单）

struct ParsedNaturalReminder: Equatable {
    let date: Date
    let matchedText: String
    let displayText: String
}

enum NaturalReminderParser {
    private static let displayFmt: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "MM-dd HH:mm"
        return f
    }()

    /// 从标题或正文中识别常见中文时间表达（如「明天下午3点」「周五 17:00」「30分钟后」「2小时后」「今天18:30」）
    static func parse(_ rawText: String, now: Date = Date(), calendar: Calendar = .current) -> ParsedNaturalReminder? {
        let text = rawText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return nil }

        // 1) 相对时间：N分钟后 / N小时后 / N天后
        if let m = firstMatch(#"(\d{1,3})\s*(分钟|分|小时|个小时|天)后"#, in: text) {
            let num = Int(m[1]) ?? 0
            let unit = m[2]
            if num > 0 {
                let seconds: TimeInterval
                if unit.contains("天") {
                    seconds = TimeInterval(num * 86400)
                } else if unit.contains("小时") {
                    seconds = TimeInterval(num * 3600)
                } else {
                    seconds = TimeInterval(num * 60)
                }
                let target = now.addingTimeInterval(seconds)
                return ParsedNaturalReminder(date: target, matchedText: m[0], displayText: displayFmt.string(from: target))
            }
        }

        // 2) 绝对日期/星期 + 可选时段与时间：今天/明天/后天/大后天/下?周[一二三四五六日天] + (上午/下午/晚上)? + (HH:mm | H点半? | H点M分)
        let pattern = #"(今天|明天|后天|大后天|下?周[一二三四五六日天]|下?星期[一二三四五六日天])\s*(早上|上午|中午|下午|傍晚|晚上)?\s*(?:(\d{1,2})\s*[:：]\s*(\d{1,2})|(\d{1,2})\s*点\s*(半|\d{1,2}\s*分?)?)?"#
        if let m = firstMatch(pattern, in: text) {
            let dayToken = m[1]
            let period = m[2]
            let colonH = m[3]
            let colonM = m[4]
            let dianH = m[5]
            let dianTail = m[6]

            var baseDate = calendar.startOfDay(for: now)
            if dayToken == "明天" {
                baseDate = calendar.date(byAdding: .day, value: 1, to: baseDate) ?? baseDate
            } else if dayToken == "后天" {
                baseDate = calendar.date(byAdding: .day, value: 2, to: baseDate) ?? baseDate
            } else if dayToken == "大后天" {
                baseDate = calendar.date(byAdding: .day, value: 3, to: baseDate) ?? baseDate
            } else if dayToken != "今天" {
                let isNextWeek = dayToken.hasPrefix("下")
                let wdChar = dayToken.last ?? "一"
                // Calendar weekday: 1=周日, 2=周一 ... 7=周六
                let targetWd: Int
                switch wdChar {
                case "一": targetWd = 2
                case "二": targetWd = 3
                case "三": targetWd = 4
                case "四": targetWd = 5
                case "五": targetWd = 6
                case "六": targetWd = 7
                default: targetWd = 1
                }
                let curWd = calendar.component(.weekday, from: now)
                var diff = (targetWd - curWd + 7) % 7
                if isNextWeek {
                    // 下周X：至少跳到下一周对应星期
                    let daysToNextMon = ((2 - curWd + 7) % 7) == 0 ? 7 : ((2 - curWd + 7) % 7)
                    let targetOffsetFromMon = (targetWd - 2 + 7) % 7
                    diff = daysToNextMon + targetOffsetFromMon
                } else if diff == 0 && colonH.isEmpty && dianH.isEmpty {
                    diff = 7
                }
                baseDate = calendar.date(byAdding: .day, value: diff, to: baseDate) ?? baseDate
            }

            var hour = 9
            var minute = 0
            var hasExplicitTime = false

            if !colonH.isEmpty, let h = Int(colonH), let min = Int(colonM), (0...23).contains(h), (0...59).contains(min) {
                hour = h
                minute = min
                hasExplicitTime = true
            } else if !dianH.isEmpty, let h = Int(dianH), (0...23).contains(h) {
                hour = h
                if dianTail == "半" {
                    minute = 30
                } else if !dianTail.isEmpty {
                    let digits = dianTail.filter(\.isNumber)
                    minute = min(59, Int(digits) ?? 0)
                }
                hasExplicitTime = true
            } else if !period.isEmpty {
                switch period {
                case "早上", "上午": hour = 9
                case "中午": hour = 12
                case "下午": hour = 14
                case "傍晚": hour = 18
                case "晚上": hour = 20
                default: hour = 9
                }
            }

            if hasExplicitTime && (period == "下午" || period == "傍晚" || period == "晚上") && hour >= 1 && hour <= 11 {
                hour += 12
            } else if hasExplicitTime && period == "中午" && hour >= 1 && hour <= 5 {
                hour += 12
            }

            var comps = calendar.dateComponents([.year, .month, .day], from: baseDate)
            comps.hour = hour
            comps.minute = minute
            comps.second = 0
            if var target = calendar.date(from: comps) {
                // 若「今天」解析出的时间已过，若未带具体时段且在过去则顺延 1 天避免立刻过期
                if dayToken == "今天" && target <= now {
                    return nil
                }
                if dayToken.contains("周") && !dayToken.hasPrefix("下") && target <= now {
                    target = calendar.date(byAdding: .day, value: 7, to: target) ?? target
                }
                return ParsedNaturalReminder(date: target, matchedText: m[0], displayText: displayFmt.string(from: target))
            }
        }

        return nil
    }

    private static func firstMatch(_ pattern: String, in text: String) -> [String]? {
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return nil }
        let ns = text as NSString
        guard let match = regex.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)) else { return nil }
        return (0..<match.numberOfRanges).map { idx in
            let r = match.range(at: idx)
            return r.location == NSNotFound ? "" : ns.substring(with: r)
        }
    }
}

// MARK: - 2. 正文与子步骤链接提取（支持一键浏览器直达）

enum LinkExtractor {
    private static let urlRegex = try? NSRegularExpression(pattern: #"https?://[^\s<>"'，。！？；、）】》]+"#, options: [.caseInsensitive])

    static func extractURLs(from texts: [String]) -> [URL] {
        var result: [URL] = []
        var seen = Set<String>()
        guard let regex = urlRegex else { return [] }
        for text in texts where !text.isEmpty {
            let ns = text as NSString
            let matches = regex.matches(in: text, range: NSRange(location: 0, length: ns.length))
            for m in matches {
                var raw = ns.substring(with: m.range)
                while raw.hasSuffix(".") || raw.hasSuffix(",") || raw.hasSuffix(")") {
                    raw.removeLast()
                }
                if !seen.contains(raw), let url = URL(string: raw) {
                    seen.insert(raw)
                    result.append(url)
                }
            }
        }
        return result
    }

    static func shortLabel(for url: URL) -> String {
        let host = url.host ?? url.absoluteString
        let path = url.path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        if path.isEmpty { return host }
        let tail = path.count > 18 ? String(path.prefix(18)) + "…" : path
        return "\(host)/\(tail)"
    }
}

// MARK: - 3. 精美木夹子便签分享图生成器（参考 Flomo / Raycast，高分屏直出 PNG 复制到剪贴板）

enum ShareCardRenderer {
    @MainActor
    static func renderImage(for item: TaskItem, cardImage: NSImage?, isLight: Bool, now: Date = Date()) -> NSImage? {
        let cardW: CGFloat = 460
        let pad: CGFloat = 34
        let innerPad: CGFloat = 24
        let contentW = cardW - innerPad * 2

        let titleFont = NSFont.systemFont(ofSize: 20, weight: .bold)
        let bodyFont = NSFont.systemFont(ofSize: 13.5, weight: .regular)
        let stepFont = NSFont.systemFont(ofSize: 13, weight: .regular)
        let metaFont = NSFont.monospacedSystemFont(ofSize: 11, weight: .regular)

        func measureHeight(_ text: String, font: NSFont, width: CGFloat) -> CGFloat {
            guard !text.isEmpty else { return 0 }
            let para = NSMutableParagraphStyle()
            para.lineSpacing = 4
            let rect = (text as NSString).boundingRect(
                with: NSSize(width: width, height: 600),
                options: [.usesLineFragmentOrigin, .usesFontLeading],
                attributes: [.font: font, .paragraphStyle: para]
            )
            return ceil(rect.height)
        }

        let titleH = measureHeight(item.title.isEmpty ? "无标题便签" : item.title, font: titleFont, width: contentW)
        let bodyH = item.body.isEmpty ? 0 : measureHeight(item.body, font: bodyFont, width: contentW) + 12
        let imgH: CGFloat = cardImage != nil ? 176 : 0
        let checklistH: CGFloat = item.checklist.isEmpty ? 0 : (30 + CGFloat(item.checklist.count) * 26 + 14)
        let cardH = max(210, 32 + titleH + bodyH + imgH + checklistH + 46)

        let totalW = Int(cardW + pad * 2)
        let totalH = Int(cardH + pad * 2 + 16)
        let scale = 2 // 2x Retina 锐利输出

        guard let rep = NSBitmapImageRep(
            bitmapDataPlanes: nil,
            pixelsWide: totalW * scale,
            pixelsHigh: totalH * scale,
            bitsPerSample: 8,
            samplesPerPixel: 4,
            hasAlpha: true,
            isPlanar: false,
            colorSpaceName: .deviceRGB,
            bytesPerRow: 0,
            bitsPerPixel: 0
        ) else { return nil }
        rep.size = NSSize(width: totalW, height: totalH)

        NSGraphicsContext.saveGraphicsState()
        guard let ctx = NSGraphicsContext(bitmapImageRep: rep) else { return nil }
        NSGraphicsContext.current = ctx
        let w = CGFloat(totalW)
        let h = CGFloat(totalH)

        // 柔和外框背景渐变
        let bgStart = isLight ? NSColor(red: 0.94, green: 0.91, blue: 0.84, alpha: 1) : NSColor(red: 0.08, green: 0.09, blue: 0.13, alpha: 1)
        let bgEnd = isLight ? NSColor(red: 0.88, green: 0.85, blue: 0.78, alpha: 1) : NSColor(red: 0.14, green: 0.16, blue: 0.23, alpha: 1)
        NSGradient(starting: bgStart, ending: bgEnd)?.draw(in: NSRect(x: 0, y: 0, width: w, height: h), angle: -55)

        // 便签卡片主体
        let cardRect = NSRect(x: pad, y: pad, width: cardW, height: cardH)
        let cardPath = NSBezierPath(roundedRect: cardRect, xRadius: 18, yRadius: 18)
        NSGraphicsContext.saveGraphicsState()
        let shadow = NSShadow()
        shadow.shadowOffset = NSSize(width: 0, height: -8)
        shadow.shadowBlurRadius = 22
        shadow.shadowColor = NSColor.black.withAlphaComponent(isLight ? 0.18 : 0.45)
        shadow.set()
        let cardBg = isLight ? NSColor(red: 1.0, green: 0.985, blue: 0.935, alpha: 1) : NSColor(red: 0.145, green: 0.155, blue: 0.182, alpha: 1)
        cardBg.setFill()
        cardPath.fill()
        NSGraphicsContext.restoreGraphicsState()

        let borderColor = isLight ? NSColor(red: 0.68, green: 0.56, blue: 0.36, alpha: 0.38) : NSColor.white.withAlphaComponent(0.12)
        borderColor.setStroke()
        cardPath.lineWidth = 1.2
        cardPath.stroke()

        // 顶部木夹子（颜色同步优先级）
        let clipTop = cardRect.maxY + 14
        let clipRect = NSRect(x: cardRect.midX - 9, y: clipTop - 36, width: 18, height: 38)
        let clipPath = NSBezierPath(roundedRect: clipRect, xRadius: 3.5, yRadius: 3.5)
        let (c1, c2): (NSColor, NSColor) = {
            switch item.priority {
            case .normal: return (NSColor(red: 0.78, green: 0.61, blue: 0.43, alpha: 1), NSColor(red: 0.56, green: 0.41, blue: 0.26, alpha: 1))
            case .medium: return (NSColor(red: 0.92, green: 0.60, blue: 0.22, alpha: 1), NSColor(red: 0.68, green: 0.40, blue: 0.11, alpha: 1))
            case .urgent: return (NSColor(red: 0.89, green: 0.31, blue: 0.29, alpha: 1), NSColor(red: 0.63, green: 0.17, blue: 0.16, alpha: 1))
            }
        }()
        NSGradient(starting: c1, ending: c2)?.draw(in: clipPath, angle: 0)
        NSColor.white.withAlphaComponent(0.68).setFill()
        NSRect(x: clipRect.minX - 0.5, y: clipRect.midY, width: clipRect.width + 1, height: 3).fill()

        let primaryTxt = isLight ? NSColor(red: 0.14, green: 0.15, blue: 0.18, alpha: 1) : NSColor(red: 0.95, green: 0.96, blue: 0.98, alpha: 1)
        let secondaryTxt = isLight ? NSColor(red: 0.36, green: 0.38, blue: 0.44, alpha: 1) : NSColor(red: 0.70, green: 0.73, blue: 0.78, alpha: 1)
        let mutedTxt = isLight ? NSColor(red: 0.52, green: 0.52, blue: 0.55, alpha: 1) : NSColor.white.withAlphaComponent(0.45)

        var cursorY = cardRect.maxY - 30

        // 标题
        let titleStr = item.title.isEmpty ? "无标题便签" : item.title
        let titlePara = NSMutableParagraphStyle()
        titlePara.lineSpacing = 4
        cursorY -= titleH
        (titleStr as NSString).draw(
            in: NSRect(x: cardRect.minX + innerPad, y: cursorY, width: contentW, height: titleH + 4),
            withAttributes: [.font: titleFont, .foregroundColor: primaryTxt, .paragraphStyle: titlePara]
        )

        // 正文
        if !item.body.isEmpty {
            let bh = measureHeight(item.body, font: bodyFont, width: contentW)
            cursorY -= (bh + 12)
            (item.body as NSString).draw(
                in: NSRect(x: cardRect.minX + innerPad, y: cursorY, width: contentW, height: bh + 4),
                withAttributes: [.font: bodyFont, .foregroundColor: secondaryTxt, .paragraphStyle: titlePara]
            )
        }

        // 附图缩略图
        if let img = cardImage {
            cursorY -= (imgH + 4)
            let imgR = NSRect(x: cardRect.minX + innerPad, y: cursorY + 8, width: contentW, height: imgH - 16)
            NSGraphicsContext.saveGraphicsState()
            NSBezierPath(roundedRect: imgR, xRadius: 10, yRadius: 10).addClip()
            img.draw(in: imgR, from: .zero, operation: .sourceOver, fraction: 1.0)
            NSGraphicsContext.restoreGraphicsState()
        }

        // 子步骤清单
        if !item.checklist.isEmpty {
            cursorY -= 16
            let boxH = 26 + CGFloat(item.checklist.count) * 26
            cursorY -= boxH
            let boxR = NSRect(x: cardRect.minX + innerPad, y: cursorY, width: contentW, height: boxH)
            let boxFill = isLight ? NSColor.black.withAlphaComponent(0.04) : NSColor.white.withAlphaComponent(0.05)
            boxFill.setFill()
            NSBezierPath(roundedRect: boxR, xRadius: 10, yRadius: 10).fill()

            let headText = "子步骤进度  \(item.checklistProgressText ?? "")"
            (headText as NSString).draw(at: NSPoint(x: boxR.minX + 12, y: boxR.maxY - 22), withAttributes: [.font: NSFont.systemFont(ofSize: 11, weight: .semibold), .foregroundColor: mutedTxt])

            for (idx, step) in item.checklist.enumerated() {
                let sy = boxR.maxY - 46 - CGFloat(idx) * 26
                let inProg = step.progress > 0 && step.progress < 100
                let symbol = step.isDone ? "●" : (inProg ? "◐" : "○")
                let symCol = step.isDone ? NSColor(red: 0.24, green: 0.76, blue: 0.44, alpha: 1) : (inProg ? NSColor(red: 0.92, green: 0.60, blue: 0.16, alpha: 1) : mutedTxt)
                (symbol as NSString).draw(at: NSPoint(x: boxR.minX + 12, y: sy), withAttributes: [.font: stepFont, .foregroundColor: symCol])
                let stepAttrs: [NSAttributedString.Key: Any] = [
                    .font: stepFont,
                    .foregroundColor: step.isDone ? mutedTxt : primaryTxt,
                    .strikethroughStyle: step.isDone ? NSUnderlineStyle.single.rawValue : 0
                ]
                (step.text as NSString).draw(in: NSRect(x: boxR.minX + 30, y: sy, width: contentW - 86, height: 20), withAttributes: stepAttrs)
                let pctStr = "\(step.progress)%"
                (pctStr as NSString).draw(at: NSPoint(x: boxR.maxX - 44, y: sy + 1), withAttributes: [.font: metaFont, .foregroundColor: symCol])
            }
        }

        // 底部时间 + ClipLine 极简水印
        let timeStr = item.completedFullTimeText.map { "完成于 \($0)" } ?? "创建于 \(item.createdFullTimeText)"
        (timeStr as NSString).draw(at: NSPoint(x: cardRect.minX + innerPad, y: cardRect.minY + 14), withAttributes: [.font: metaFont, .foregroundColor: mutedTxt])
        let watermark = "ClipLine · \(item.priority.label)"
        (watermark as NSString).draw(at: NSPoint(x: cardRect.maxX - innerPad - 108, y: cardRect.minY + 14), withAttributes: [.font: metaFont, .foregroundColor: mutedTxt])

        ctx.flushGraphics()
        NSGraphicsContext.restoreGraphicsState()

        let finalImage = NSImage(size: NSSize(width: totalW, height: totalH))
        finalImage.addRepresentation(rep)
        return finalImage
    }
}

// MARK: - 4. 本地备份包导出 / 导入（跨 macOS 与 Windows 兼容单文件 .clipline.json）

struct ClipLineBackupBundle: Codable {
    var formatVersion: Int
    var exportedAt: String
    var tasks: [TaskItem]
    var templates: [CustomTemplate]?
    var images: [String: String] // fileName -> base64 PNG
}

enum BackupManager {
    @MainActor
    static func exportBackup(store: TaskStore, to url: URL) throws {
        var imageMap: [String: String] = [:]
        let imgDir = store.storageDirectory.appendingPathComponent("images", isDirectory: true)
        for item in store.items {
            if let fname = item.imageFileName {
                let path = imgDir.appendingPathComponent(fname)
                if let data = try? Data(contentsOf: path) {
                    imageMap[fname] = data.base64EncodedString()
                }
            }
        }
        let fmt = ISO8601DateFormatter()
        let bundle = ClipLineBackupBundle(
            formatVersion: 1,
            exportedAt: fmt.string(from: Date()),
            tasks: store.items,
            templates: store.templates,
            images: imageMap
        )
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted, .sortedKeys]
        enc.dateEncodingStrategy = .iso8601
        let data = try enc.encode(bundle)
        try data.write(to: url, options: .atomic)
    }

    @MainActor
    static func importBackup(from url: URL, into store: TaskStore) throws -> Int {
        let data = try Data(contentsOf: url)
        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .iso8601
        let bundle = try dec.decode(ClipLineBackupBundle.self, from: data)

        let imgDir = store.storageDirectory.appendingPathComponent("images", isDirectory: true)
        try? FileManager.default.createDirectory(at: imgDir, withIntermediateDirectories: true)
        for (fname, b64) in bundle.images {
            guard !fname.contains("/") && !fname.contains(".."),
                  let imgData = Data(base64Encoded: b64) else { continue }
            try? imgData.write(to: imgDir.appendingPathComponent(fname), options: .atomic)
        }

        // 按 ID 合并去重：已存在任务保留最新，缺失任务直接导入，避免覆盖误丢现有便签
        var existingIDs = Set(store.items.map(\.id))
        var importedCount = 0
        for item in bundle.tasks {
            if !existingIDs.contains(item.id) {
                store.items.append(item)
                existingIDs.insert(item.id)
                importedCount += 1
            }
        }
        if let savedTpls = bundle.templates, !savedTpls.isEmpty {
            var tplIDs = Set(store.templates.map(\.id))
            for tpl in savedTpls where !tplIDs.contains(tpl.id) {
                store.templates.append(tpl)
                tplIDs.insert(tpl.id)
            }
        }
        store.save()
        return importedCount
    }
}

// MARK: - 5. 截图内置极简标注编辑器（红框 / 箭头 / 马赛克 + 撤销）

enum AnnotationTool: String, CaseIterable, Identifiable {
    case rect = "红框"
    case arrow = "箭头"
    case mosaic = "马赛克"
    var id: String { rawValue }
}

struct AnnotationShape: Identifiable {
    let id = UUID()
    let tool: AnnotationTool
    let start: CGPoint // 归一化坐标 0..1
    let end: CGPoint
}

struct ImageAnnotatorSheet: View {
    let sourceImage: NSImage
    let onCancel: () -> Void
    let onSave: (NSImage) -> Void

    @State private var tool: AnnotationTool = .rect
    @State private var shapes: [AnnotationShape] = []
    @State private var currentStart: CGPoint? = nil
    @State private var currentEnd: CGPoint? = nil

    var body: some View {
        VStack(spacing: 10) {
            HStack(spacing: 8) {
                Picker("", selection: $tool) {
                    ForEach(AnnotationTool.allCases) { t in
                        Text(t.rawValue).tag(t)
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .frame(width: 196)

                Button("撤销") {
                    if !shapes.isEmpty { shapes.removeLast() }
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
                .disabled(shapes.isEmpty)

                Spacer()

                Button("取消") { onCancel() }
                    .buttonStyle(.bordered)
                    .controlSize(.small)

                Button("保存标注") {
                    if let out = renderAnnotatedImage() {
                        onSave(out)
                    } else {
                        onCancel()
                    }
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
            }

            GeometryReader { geo in
                let imgSize = fittedSize(image: sourceImage.size, in: geo.size)
                let origin = CGPoint(
                    x: (geo.size.width - imgSize.width) / 2,
                    y: (geo.size.height - imgSize.height) / 2
                )
                ZStack(alignment: .topLeading) {
                    Image(nsImage: sourceImage)
                        .resizable()
                        .frame(width: imgSize.width, height: imgSize.height)
                        .position(x: geo.size.width / 2, y: geo.size.height / 2)

                    Canvas { ctx, _ in
                        let all = shapes + currentPreviewShape()
                        for s in all {
                            drawShape(s, in: &ctx, origin: origin, size: imgSize)
                        }
                    }
                    .contentShape(Rectangle())
                    .gesture(
                        DragGesture(minimumDistance: 2)
                            .onChanged { val in
                                let sNorm = normalize(val.startLocation, origin: origin, size: imgSize)
                                let eNorm = normalize(val.location, origin: origin, size: imgSize)
                                currentStart = sNorm
                                currentEnd = eNorm
                            }
                            .onEnded { _ in
                                if let s = currentStart, let e = currentEnd {
                                    shapes.append(AnnotationShape(tool: tool, start: s, end: e))
                                }
                                currentStart = nil
                                currentEnd = nil
                            }
                    )
                }
            }
            .frame(minHeight: 260)
            .background(RoundedRectangle(cornerRadius: 10).fill(Color.black.opacity(0.32)))
            .clipShape(RoundedRectangle(cornerRadius: 10))
        }
        .padding(14)
        .frame(width: 540, height: 380)
    }

    private func currentPreviewShape() -> [AnnotationShape] {
        guard let s = currentStart, let e = currentEnd else { return [] }
        return [AnnotationShape(tool: tool, start: s, end: e)]
    }

    private func fittedSize(image: NSSize, in box: CGSize) -> CGSize {
        guard image.width > 0 && image.height > 0 && box.width > 0 && box.height > 0 else { return box }
        let ratio = min(box.width / image.width, box.height / image.height)
        return CGSize(width: image.width * ratio, height: image.height * ratio)
    }

    private func normalize(_ pt: CGPoint, origin: CGPoint, size: CGSize) -> CGPoint {
        CGPoint(
            x: min(max((pt.x - origin.x) / max(1, size.width), 0), 1),
            y: min(max((pt.y - origin.y) / max(1, size.height), 0), 1)
        )
    }

    private func drawShape(_ shape: AnnotationShape, in ctx: inout GraphicsContext, origin: CGPoint, size: CGSize) {
        let p1 = CGPoint(x: origin.x + shape.start.x * size.width, y: origin.y + shape.start.y * size.height)
        let p2 = CGPoint(x: origin.x + shape.end.x * size.width, y: origin.y + shape.end.y * size.height)
        let rect = CGRect(x: min(p1.x, p2.x), y: min(p1.y, p2.y), width: abs(p2.x - p1.x), height: abs(p2.y - p1.y))

        switch shape.tool {
        case .rect:
            ctx.stroke(Path(roundedRect: rect, cornerRadius: 4), with: .color(.red), lineWidth: 3)
        case .arrow:
            var path = Path()
            path.move(to: p1)
            path.addLine(to: p2)
            let angle = atan2(p2.y - p1.y, p2.x - p1.x)
            let headLen: CGFloat = 14
            path.move(to: p2)
            path.addLine(to: CGPoint(x: p2.x - headLen * cos(angle - .pi / 6), y: p2.y - headLen * sin(angle - .pi / 6)))
            path.move(to: p2)
            path.addLine(to: CGPoint(x: p2.x - headLen * cos(angle + .pi / 6), y: p2.y - headLen * sin(angle + .pi / 6)))
            ctx.stroke(path, with: .color(.red), style: StrokeStyle(lineWidth: 3, lineCap: .round, lineJoin: .round))
        case .mosaic:
            let step: CGFloat = 8
            var y = rect.minY
            var row = 0
            while y < rect.maxY {
                var x = rect.minX
                var col = 0
                while x < rect.maxX {
                    let cell = CGRect(x: x, y: y, width: min(step, rect.maxX - x), height: min(step, rect.maxY - y))
                    let shade = ((row + col) % 2 == 0) ? Color(white: 0.22, opacity: 0.92) : Color(white: 0.36, opacity: 0.92)
                    ctx.fill(Path(cell), with: .color(shade))
                    x += step
                    col += 1
                }
                y += step
                row += 1
            }
        }
    }

    private func renderAnnotatedImage() -> NSImage? {
        guard let tiff = sourceImage.tiffRepresentation,
              let srcRep = NSBitmapImageRep(data: tiff) else { return nil }
        let pw = srcRep.pixelsWide
        let ph = srcRep.pixelsHigh
        guard pw > 0, ph > 0,
              let outRep = NSBitmapImageRep(
                bitmapDataPlanes: nil,
                pixelsWide: pw,
                pixelsHigh: ph,
                bitsPerSample: 8,
                samplesPerPixel: 4,
                hasAlpha: true,
                isPlanar: false,
                colorSpaceName: .deviceRGB,
                bytesPerRow: 0,
                bitsPerPixel: 0
              ) else { return nil }

        let w = CGFloat(pw)
        let h = CGFloat(ph)
        NSGraphicsContext.saveGraphicsState()
        guard let ctx = NSGraphicsContext(bitmapImageRep: outRep) else { return nil }
        NSGraphicsContext.current = ctx
        sourceImage.draw(in: NSRect(x: 0, y: 0, width: w, height: h))

        let strokeW = max(3.0, min(w, h) * 0.006)
        for s in shapes {
            // AppKit Y 轴向上，需翻转归一化 Y
            let p1 = NSPoint(x: s.start.x * w, y: (1.0 - s.start.y) * h)
            let p2 = NSPoint(x: s.end.x * w, y: (1.0 - s.end.y) * h)
            let rect = NSRect(x: min(p1.x, p2.x), y: min(p1.y, p2.y), width: abs(p2.x - p1.x), height: abs(p2.y - p1.y))

            switch s.tool {
            case .rect:
                let path = NSBezierPath(roundedRect: rect, xRadius: strokeW * 1.5, yRadius: strokeW * 1.5)
                NSColor.systemRed.setStroke()
                path.lineWidth = strokeW
                path.stroke()
            case .arrow:
                let path = NSBezierPath()
                path.lineCapStyle = .round
                path.lineJoinStyle = .round
                path.lineWidth = strokeW
                path.move(to: p1)
                path.line(to: p2)
                let angle = atan2(p2.y - p1.y, p2.x - p1.x)
                let headLen = strokeW * 4.5
                path.move(to: p2)
                path.line(to: NSPoint(x: p2.x - headLen * cos(angle - .pi / 6), y: p2.y - headLen * sin(angle - .pi / 6)))
                path.move(to: p2)
                path.line(to: NSPoint(x: p2.x - headLen * cos(angle + .pi / 6), y: p2.y - headLen * sin(angle + .pi / 6)))
                NSColor.systemRed.setStroke()
                path.stroke()
            case .mosaic:
                let block = max(10, Int(min(w, h) * 0.025))
                let minX = max(0, Int(rect.minX))
                let maxX = min(pw, Int(rect.maxX))
                let minY = max(0, Int(rect.minY))
                let maxY = min(ph, Int(rect.maxY))
                var py = minY
                while py < maxY {
                    var px = minX
                    while px < maxX {
                        let sampleX = min(pw - 1, px + block / 2)
                        let sampleY = min(ph - 1, ph - 1 - (py + block / 2))
                        let col = srcRep.colorAt(x: sampleX, y: max(0, sampleY)) ?? NSColor.gray
                        col.setFill()
                        NSRect(x: px, y: py, width: min(block, maxX - px), height: min(block, maxY - py)).fill()
                        px += block
                    }
                    py += block
                }
            }
        }
        ctx.flushGraphics()
        NSGraphicsContext.restoreGraphicsState()

        let finalImg = NSImage(size: NSSize(width: pw, height: ph))
        finalImg.addRepresentation(outRep)
        return finalImg
    }
}

// MARK: - 6. 「撕下贴桌面」极简独立贴纸窗口（参考 Snipaste 贴图，支持可调透明度与自由拖动）

struct StickyNoteWindowView: View {
    @ObservedObject var store: TaskStore
    let taskID: UUID
    let onOpenDetail: () -> Void
    let onClose: () -> Void

    @State private var opacityLevel: Double = 0.96
    @State private var isHovering = false

    private var item: TaskItem? { store.item(for: taskID) }

    var body: some View {
        let pal = store.palette
        return Group {
            if let item {
                ZStack(alignment: .top) {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 6) {
                            Text(item.title.isEmpty ? "桌面贴纸" : item.title)
                                .font(.system(size: 14, weight: .bold))
                                .foregroundColor(pal.primaryText)
                                .lineLimit(2)
                            Spacer(minLength: 4)
                            if isHovering {
                                HStack(spacing: 4) {
                                    Button {
                                        opacityLevel = max(0.35, opacityLevel - 0.15)
                                    } label: {
                                        Image(systemName: "minus.circle")
                                            .font(.system(size: 11))
                                            .foregroundColor(pal.mutedText)
                                    }
                                    .buttonStyle(.plain)
                                    .help("降低透明度")

                                    Button {
                                        opacityLevel = min(1.0, opacityLevel + 0.15)
                                    } label: {
                                        Image(systemName: "plus.circle")
                                            .font(.system(size: 11))
                                            .foregroundColor(pal.mutedText)
                                    }
                                    .buttonStyle(.plain)
                                    .help("提高透明度")

                                    Button {
                                        onOpenDetail()
                                    } label: {
                                        Image(systemName: "pencil.circle")
                                            .font(.system(size: 11))
                                            .foregroundColor(pal.primaryText.opacity(0.8))
                                    }
                                    .buttonStyle(.plain)
                                    .help("打开完整编辑窗")

                                    Button {
                                        onClose()
                                    } label: {
                                        Image(systemName: "xmark.circle.fill")
                                            .font(.system(size: 12))
                                            .foregroundColor(Color(red: 0.92, green: 0.38, blue: 0.36))
                                    }
                                    .buttonStyle(.plain)
                                    .help("收起贴纸（不删除任务）")
                                }
                            }
                        }

                        if let img = store.loadImage(for: item) {
                            Image(nsImage: img)
                                .resizable()
                                .scaledToFit()
                                .frame(maxWidth: .infinity, maxHeight: 200)
                                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                        }

                        if !item.body.isEmpty {
                            Text(item.body)
                                .font(.system(size: 12.5))
                                .foregroundColor(pal.secondaryText)
                                .lineSpacing(3)
                                .fixedSize(horizontal: false, vertical: true)
                        }

                        // 正文/子步骤链接一键直达
                        let urls = LinkExtractor.extractURLs(from: [item.body] + item.checklist.map(\.text))
                        if !urls.isEmpty {
                            HStack(spacing: 5) {
                                ForEach(urls.prefix(2), id: \.absoluteString) { url in
                                    Button {
                                        NSWorkspace.shared.open(url)
                                    } label: {
                                        HStack(spacing: 3) {
                                            Image(systemName: "link")
                                                .font(.system(size: 9.5))
                                            Text(LinkExtractor.shortLabel(for: url))
                                                .font(.system(size: 10.5))
                                                .lineLimit(1)
                                        }
                                        .foregroundColor(.accentColor)
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 2)
                                        .background(Capsule().fill(Color.accentColor.opacity(0.14)))
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }

                        if !item.checklist.isEmpty {
                            ScrollView(.vertical, showsIndicators: false) {
                                VStack(alignment: .leading, spacing: 4) {
                                    ForEach(item.checklist) { step in
                                        Button {
                                            store.toggleChecklistItem(taskID: item.id, stepID: step.id)
                                        } label: {
                                            HStack(spacing: 5) {
                                                Image(systemName: step.isDone ? "checkmark.circle.fill" : "circle")
                                                    .font(.system(size: 11))
                                                    .foregroundColor(step.isDone ? Color(red: 0.24, green: 0.76, blue: 0.44) : pal.mutedText)
                                                Text(step.text)
                                                    .font(.system(size: 11.5))
                                                    .foregroundColor(step.isDone ? pal.mutedText : pal.primaryText)
                                                    .strikethrough(step.isDone)
                                                    .lineLimit(2)
                                                Spacer(minLength: 0)
                                            }
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                            }
                            .frame(maxHeight: 240)
                        }
                    }
                    .padding(.horizontal, 14)
                    .padding(.top, 18)
                    .padding(.bottom, 12)
                    .frame(width: 284, alignment: .topLeading)
                    .background(
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .fill(pal.cardBg.opacity(opacityLevel))
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .stroke(pal.cardBorder, lineWidth: 1)
                    )
                    .shadow(color: .black.opacity(pal.isLight ? 0.18 : 0.36), radius: 14, y: 6)
                    .padding(.top, 10)

                    ClothespinView(priority: item.priority) {
                        store.cyclePriority(id: item.id)
                    }
                }
                .padding(8)
                .onHover { isHovering = $0 }
                .onTapGesture(count: 2) { onOpenDetail() }
            }
        }
    }
}
