import WidgetKit
import SwiftUI
import AppIntents
import UIKit

struct SceneWidgetEntry: TimelineEntry {
    let date: Date
    let scenes: [SceneWidgetStore.Scene]
    /// Light entity id → on. Missing means the state was not read.
    var lightOn: [String: Bool] = [:]
}

struct SceneTimelineProvider: TimelineProvider {
    func placeholder(in context: Context) -> SceneWidgetEntry {
        SceneWidgetEntry(date: Date(), scenes: [
            SceneWidgetStore.Scene(entity_id: "scene.control1", name: "Control 1"),
            SceneWidgetStore.Scene(entity_id: "scene.control2", name: "Control 2"),
            SceneWidgetStore.Scene(entity_id: "scene.control3", name: "Control 3"),
            SceneWidgetStore.Scene(entity_id: "scene.control4", name: "Control 4"),
        ])
    }

    func getSnapshot(in context: Context, completion: @escaping @Sendable (SceneWidgetEntry) -> Void) {
        // The gallery kills a snapshot that waits on the network, which hides
        // the Home Screen widget. Light colors refresh on the real timeline.
        completion(SceneWidgetEntry(date: Date(), scenes: SceneWidgetStore.loadScenes()))
    }

    func getTimeline(in context: Context, completion: @escaping @Sendable (Timeline<SceneWidgetEntry>) -> Void) {
        let scenes = SceneWidgetStore.loadScenes()
        Task {
            let lights = await fetchLightStates(scenes)
            let entry = SceneWidgetEntry(date: Date(), scenes: scenes, lightOn: lights)
            let refresh = Calendar.current.date(byAdding: .second, value: 30, to: Date()) ?? Date().addingTimeInterval(30)
            completion(Timeline(entries: [entry], policy: .after(refresh)))
        }
    }
}

private func fetchLightStates(_ scenes: [SceneWidgetStore.Scene]) async -> [String: Bool] {
    let lights = scenes.filter { $0.entity_id.hasPrefix("light.") }
    if lights.isEmpty { return [:] }
    let connection = SceneWidgetStore.loadConnection()
    guard !connection.baseUrl.isEmpty, !connection.token.isEmpty else { return [:] }
    var result: [String: Bool] = [:]
    await withTaskGroup(of: (String, Bool)?.self) { group in
        for scene in lights {
            group.addTask {
                await fetchLightOn(scene.entity_id, connection: connection)
            }
        }
        for await item in group {
            if let item {
                result[item.0] = item.1
            }
        }
    }
    return result
}

private func fetchLightOn(
    _ entityId: String,
    connection: (baseUrl: String, token: String)
) async -> (String, Bool)? {
    let encoded = entityId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? entityId
    guard let url = URL(string: "\(connection.baseUrl)/api/states/\(encoded)") else { return nil }
    var request = URLRequest(url: url)
    request.timeoutInterval = 6
    request.setValue("Bearer \(connection.token)", forHTTPHeaderField: "Authorization")
    do {
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode),
              let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let state = json["state"] as? String else { return nil }
        return (entityId, state == "on")
    } catch {
        return nil
    }
}

private func sceneAt(_ slot: Int, _ scenes: [SceneWidgetStore.Scene]) -> SceneWidgetStore.Scene? {
    let index = slot - 1
    guard scenes.indices.contains(index) else { return nil }
    return scenes[index]
}

private struct QuickSceneSlotView: View {
    let slot: Int
    let scene: SceneWidgetStore.Scene?
    var lightOn: [String: Bool] = [:]

    @Environment(\.widgetFamily) private var family

    private var showNames: Bool { SceneWidgetStore.loadShowNames() }

    var body: some View {
        Group {
            if let scene {
                Button(intent: RunSceneIntent(entityId: scene.entity_id)) {
                    controlFace(scene)
                }
                .buttonStyle(.plain)
            } else {
                Text(emptyTitle)
                    .font(family == .accessoryRectangular ? .headline : .caption2)
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
                    .minimumScaleFactor(0.7)
                    .widgetAccentable()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .containerBackground(for: .widget) {
            if isHome {
                LinearGradient(
                    colors: [Color(red: 0.29, green: 0.18, blue: 0.66), Color(red: 0.13, green: 0.09, blue: 0.32)],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )
            } else {
                AccessoryWidgetBackground()
            }
        }
    }

    /// Literals only. The widget extension crashes if this title is interpolated.
    private var emptyTitle: String {
        switch slot {
        case 1: return "Control 1"
        case 2: return "Control 2"
        case 3: return "Control 3"
        default: return "Control 4"
        }
    }

    private var isHome: Bool {
        switch family {
        case .systemSmall, .systemMedium, .systemLarge, .systemExtraLarge:
            return true
        default:
            return false
        }
    }

    @ViewBuilder
    private func controlFace(_ scene: SceneWidgetStore.Scene) -> some View {
        let lit = lightOn[scene.entity_id]
        if family == .accessoryInline {
            Text(scene.name)
                .lineLimit(1)
                .widgetAccentable(lit == nil)
        } else if family == .accessoryCircular {
            GeometryReader { geo in
                let side = min(geo.size.width, geo.size.height)
                VStack(spacing: 0) {
                    LockGlyph(scene: scene, size: side * (showNames ? 0.46 : 0.62), lit: lit)
                    if showNames {
                        Text(widgetTitle(scene))
                            .font(.system(size: max(8, side * 0.16), weight: .bold))
                            .lineLimit(1)
                            .minimumScaleFactor(0.5)
                            .widgetAccentable(lit == nil)
                    }
                }
                .frame(width: geo.size.width, height: geo.size.height)
            }
        } else {
            // One control filling the whole slot. The Lock Screen rectangle is
            // the same area the four-up widget uses, with one icon instead of four.
            VStack(spacing: showNames ? 4 : 0) {
                LockGlyph(
                    scene: scene,
                    size: showNames ? glyphSize : glyphSize + 10,
                    lit: lit,
                    tint: (isHome && lit == nil) ? .white : nil
                )
                if showNames {
                    Text(scene.name)
                        .font(.system(size: nameSize, weight: .bold))
                        .foregroundStyle(isHome ? Color.white : Color.primary)
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                        .widgetAccentable(!isHome && lit == nil)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private var glyphSize: CGFloat {
        switch family {
        case .systemExtraLarge: return 84
        case .systemLarge: return 64
        case .systemMedium: return 44
        case .systemSmall: return 36
        default: return 48
        }
    }

    private var nameSize: CGFloat {
        switch family {
        case .systemExtraLarge: return 24
        case .systemLarge: return 20
        case .systemMedium: return 16
        case .systemSmall: return 14
        default: return 16
        }
    }
}

/// Friendly names stay as written. An entity id becomes words.
private func widgetTitle(_ scene: SceneWidgetStore.Scene) -> String {
    let raw = scene.name.trimmingCharacters(in: .whitespacesAndNewlines)
    let looksLikeId = raw.isEmpty || raw == scene.entity_id || (raw.contains(".") && !raw.contains(" "))
    if !looksLikeId { return raw }
    let tail = raw.split(separator: ".").last.map(String.init) ?? raw
    return tail
        .replacingOccurrences(of: "_", with: " ")
        .capitalized(with: Locale(identifier: "en"))
}

private struct HomeScenesView: View {
    let scenes: [SceneWidgetStore.Scene]
    var lightOn: [String: Bool] = [:]

    @Environment(\.widgetFamily) private var family

    private var isLarge: Bool { family == .systemLarge }
    private var showNames: Bool { SceneWidgetStore.loadShowNames() }

    var body: some View {
        let items = Array(scenes.prefix(4))
        Group {
            if items.isEmpty {
                Text("Choose controls in Settings")
                    .font(.system(size: isLarge ? 20 : 13, weight: .semibold))
                    .foregroundStyle(.white)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                VStack(spacing: gap) {
                    HStack(spacing: gap) {
                        tile(items, index: 0)
                        tile(items, index: 1)
                    }
                    HStack(spacing: gap) {
                        tile(items, index: 2)
                        tile(items, index: 3)
                    }
                }
                .padding(isLarge ? 14 : 10)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .containerBackground(for: .widget) {
            Color(red: 0.075, green: 0.078, blue: 0.165)
        }
    }

    private var gap: CGFloat { isLarge ? 12 : 8 }

    private var corner: CGFloat { isLarge ? 22 : 16 }

    @ViewBuilder
    private func tile(_ items: [SceneWidgetStore.Scene], index: Int) -> some View {
        if index < items.count {
            let scene = items[index]
            let lit = scene.entity_id.hasPrefix("light.") ? lightOn[scene.entity_id] : nil
            let on = lit == true
            Button(intent: RunSceneIntent(entityId: scene.entity_id)) {
                face(scene, on: on)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background { tileFill(on: on) }
                    .clipShape(RoundedRectangle(cornerRadius: corner, style: .continuous))
            }
            .buttonStyle(.plain)
        } else {
            Color.clear
        }
    }

    @ViewBuilder
    private func tileFill(on: Bool) -> some View {
        if on {
            LinearGradient(
                colors: [
                    Color(red: 0.227, green: 0.463, blue: 0.580),
                    Color(red: 0.180, green: 0.369, blue: 0.490),
                ],
                startPoint: .top,
                endPoint: .bottom
            )
        } else {
            Color(red: 0.133, green: 0.137, blue: 0.259)
        }
    }

    private func face(_ scene: SceneWidgetStore.Scene, on: Bool) -> some View {
        VStack(spacing: showNames ? (isLarge ? 8 : 5) : 0) {
            tileGlyph(scene, on: on)
            if showNames {
                Text(widgetTitle(scene))
                    .font(.system(size: isLarge ? 16 : 12, weight: .semibold))
                    .foregroundStyle(.white)
                    .multilineTextAlignment(.center)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
            }
        }
        .padding(.horizontal, 6)
        .padding(.vertical, showNames ? 8 : 0)
    }

    @ViewBuilder
    private func tileGlyph(_ scene: SceneWidgetStore.Scene, on: Bool) -> some View {
        let side: CGFloat = isLarge ? (showNames ? 52 : 72) : (showNames ? 28 : 40)
        let ink: Color = on ? .white : Color(red: 0.580, green: 0.592, blue: 0.714)
        let custom = !scene.icon.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        if !custom && scene.entity_id.hasPrefix("light.") {
            WidgetBulb(on: on, color: ink)
                .frame(width: side, height: side)
        } else {
            LockGlyph(scene: scene, size: side * 0.72, tint: ink)
                .frame(width: side, height: side)
        }
    }
}

/// Outline bulb. On adds the short rays from the home-screen design.
private struct WidgetBulb: View {
    var on: Bool
    var color: Color

    var body: some View {
        Canvas { context, size in
            let s = min(size.width, size.height)
            let center = CGPoint(x: size.width / 2, y: size.height / 2)
            let radius = s * (on ? 0.20 : 0.24)
            let bulb = CGPoint(x: center.x, y: center.y - s * (on ? 0.08 : 0.04))
            let line = max(1.3, s * 0.055)
            var glass = Path()
            glass.addEllipse(in: CGRect(x: bulb.x - radius, y: bulb.y - radius, width: radius * 2, height: radius * 2))
            context.stroke(glass, with: .color(color), lineWidth: line)
            let neck = CGRect(x: center.x - radius * 0.42, y: bulb.y + radius * 0.78, width: radius * 0.84, height: s * 0.07)
            context.fill(Path(roundedRect: neck, cornerRadius: 1), with: .color(color))
            let base = CGRect(x: center.x - radius * 0.30, y: neck.maxY + s * 0.025, width: radius * 0.60, height: s * 0.045)
            context.fill(Path(roundedRect: base, cornerRadius: 1), with: .color(color))
            if on {
                let inner = radius + s * 0.07
                let outer = inner + s * 0.11
                for step in [-3, -2, -1, 0, 1, 2, 3] {
                    let angle = Double(step) * .pi / 4 - .pi / 2
                    let start = CGPoint(x: bulb.x + CGFloat(cos(angle)) * inner, y: bulb.y + CGFloat(sin(angle)) * inner)
                    let end = CGPoint(x: bulb.x + CGFloat(cos(angle)) * outer, y: bulb.y + CGFloat(sin(angle)) * outer)
                    var ray = Path()
                    ray.move(to: start)
                    ray.addLine(to: end)
                    context.stroke(ray, with: .color(color), style: StrokeStyle(lineWidth: line, lineCap: .round))
                }
            }
        }
    }
}

// Display name and description must be string literals. WidgetKit crashes the
// whole extension (Unable to Load) if they are built with string interpolation.
// Control 1 and Control 2 need a second family. A circle-only widget is
// dropped from the Lock Screen list when the Primewave logo is also a circle.
// The inline line is that second family. The circle is the size to add.
// Control 3 and 4 are not offered on iPhone. The Home Screen widget must
// include Small, or the add sheet shows no Primewave widget at all.
struct PrimewaveScene1Widget: Widget {
    let kind = "PrimewaveScene1"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: SceneTimelineProvider()) { entry in
            QuickSceneSlotView(slot: 1, scene: sceneAt(1, entry.scenes), lightOn: entry.lightOn)
        }
        .configurationDisplayName("Control 1")
        .description("The first selected control, as a small circle.")
        .supportedFamilies([.accessoryCircular, .accessoryInline])
        .contentMarginsDisabled()
    }
}

struct PrimewaveScene2Widget: Widget {
    let kind = "PrimewaveScene2"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: SceneTimelineProvider()) { entry in
            QuickSceneSlotView(slot: 2, scene: sceneAt(2, entry.scenes), lightOn: entry.lightOn)
        }
        .configurationDisplayName("Control 2")
        .description("The second selected control, as a small circle.")
        .supportedFamilies([.accessoryCircular, .accessoryInline])
        .contentMarginsDisabled()
    }
}

struct PrimewaveScene3Widget: Widget {
    let kind = "PrimewaveScene3"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: SceneTimelineProvider()) { entry in
            QuickSceneSlotView(slot: 3, scene: sceneAt(3, entry.scenes), lightOn: entry.lightOn)
        }
        .configurationDisplayName("Control 3")
        .description("Not shown on iPhone.")
        .supportedFamilies([.systemExtraLarge])
        .contentMarginsDisabled()
    }
}

struct PrimewaveScene4Widget: Widget {
    let kind = "PrimewaveScene4"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: SceneTimelineProvider()) { entry in
            QuickSceneSlotView(slot: 4, scene: sceneAt(4, entry.scenes), lightOn: entry.lightOn)
        }
        .configurationDisplayName("Control 4")
        .description("Not shown on iPhone.")
        .supportedFamilies([.systemExtraLarge])
        .contentMarginsDisabled()
    }
}

/// Same home-screen widget the phone already has installed. Kind and display
/// name stay "Primewave Scene" so that tile reloads instead of staying blank.
struct PrimewaveSceneWidget: Widget {
    let kind = "PrimewaveSceneWidget"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: SceneTimelineProvider()) { entry in
            HomeScenesView(scenes: entry.scenes, lightOn: entry.lightOn)
        }
        .configurationDisplayName("Primewave Scene")
        .description("All four controls. Choose Large for the big one.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
        .contentMarginsDisabled()
    }
}

/// Opens the Primewave app. The circle matches the small Lock Screen buttons.
struct PrimewaveOpenFace: View {
    var body: some View {
        GeometryReader { geo in
            filledMark
                .scaledToFill()
                .frame(width: geo.size.width, height: geo.size.height)
                .clipped()
        }
        .widgetURL(URL(string: "ha-app://"))
        .containerBackground(for: .widget) {
            ZStack {
                Color(red: 0.36, green: 0.22, blue: 0.86)
                filledMark.scaledToFill()
            }
        }
    }

    @ViewBuilder
    private var filledMark: some View {
        let image = Self.appMark.map { Image(uiImage: $0) } ?? Image(systemName: "app.fill")
        if #available(iOS 18.0, *) {
            image.resizable().widgetAccentedRenderingMode(.fullColor)
        } else {
            image.resizable()
        }
    }

    private static var appMark: UIImage? {
        if let image = UIImage(named: "PrimewaveMark") { return image }
        guard let url = Bundle.main.url(forResource: "PrimewaveMark", withExtension: "png") else { return nil }
        return UIImage(contentsOfFile: url.path)
    }
}

struct OpenAppTimelineProvider: TimelineProvider {
    func placeholder(in context: Context) -> SceneWidgetEntry {
        SceneWidgetEntry(date: Date(), scenes: [])
    }

    func getSnapshot(in context: Context, completion: @escaping @Sendable (SceneWidgetEntry) -> Void) {
        completion(SceneWidgetEntry(date: Date(), scenes: []))
    }

    func getTimeline(in context: Context, completion: @escaping @Sendable (Timeline<SceneWidgetEntry>) -> Void) {
        let entry = SceneWidgetEntry(date: Date(), scenes: [])
        let refresh = Calendar.current.date(byAdding: .hour, value: 12, to: Date()) ?? Date().addingTimeInterval(43200)
        completion(Timeline(entries: [entry], policy: .after(refresh)))
    }
}

struct PrimewaveOpenAppWidget: Widget {
    let kind = "PrimewaveOpenApp"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: OpenAppTimelineProvider()) { _ in
            PrimewaveOpenFace()
        }
        .configurationDisplayName("Primewave")
        .description("Opens the Primewave app.")
        .supportedFamilies([.accessoryCircular])
        .contentMarginsDisabled()
    }
}

/// Home Screen only. A lock-screen family on the same widget makes the add
/// sheet show a blank page and hides this square from the Home Screen.
struct PrimewaveHomeIconWidget: Widget {
    let kind = "PrimewaveHomeIcon"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: OpenAppTimelineProvider()) { _ in
            PrimewaveOpenFace()
        }
        .configurationDisplayName("Primewave")
        .description("Opens the Primewave app.")
        .supportedFamilies([.systemSmall])
        .contentMarginsDisabled()
    }
}

/// One wide Lock Screen widget with the same four controls.
struct PrimewaveLockBoardWidget: Widget {
    let kind = "PrimewaveLockBoard"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: SceneTimelineProvider()) { entry in
            LockSceneBoard(scenes: entry.scenes, lightOn: entry.lightOn)
                .containerBackground(for: .widget) {
                    AccessoryWidgetBackground()
                }
        }
        .configurationDisplayName("All controls")
        .description("The same four controls together on the Lock Screen.")
        .supportedFamilies([.accessoryRectangular])
        .contentMarginsDisabled()
    }
}

struct PrimewaveScenesWidget: Widget {
    let kind = "PrimewaveScenes"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: SceneTimelineProvider()) { entry in
            HomeScenesView(scenes: entry.scenes, lightOn: entry.lightOn)
        }
        .configurationDisplayName("Quick Scenes")
        .description("All four controls together. Choose Large for the big one.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}

#if !PW_SINGLE_CONTROL
@main
struct PrimewaveSceneWidgetBundle: WidgetBundle {
    var body: some Widget {
        PrimewaveSceneWidget()
        PrimewaveHomeIconWidget()
        PrimewaveOpenAppWidget()
        PrimewaveScene1Widget()
        PrimewaveScene2Widget()
    }
}
#endif
