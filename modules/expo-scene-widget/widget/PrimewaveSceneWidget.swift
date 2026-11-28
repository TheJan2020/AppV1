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
    private var isMedium: Bool { family == .systemMedium }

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
                .padding(isLarge ? 10 : 6)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .containerBackground(for: .widget) {
            Color(red: 0.035, green: 0.035, blue: 0.102)
        }
    }

    private var gap: CGFloat { isLarge ? 10 : 6 }

    @ViewBuilder
    private func tile(_ items: [SceneWidgetStore.Scene], index: Int) -> some View {
        if index < items.count {
            let scene = items[index]
            let lit = scene.entity_id.hasPrefix("light.") ? lightOn[scene.entity_id] : nil
            let on = lit == true
            Button(intent: RunSceneIntent(entityId: scene.entity_id)) {
                card(scene, lit: lit, on: on)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Color(red: on ? 0.071 : 0.051, green: on ? 0.071 : 0.051, blue: on ? 0.169 : 0.110))
                    .clipShape(RoundedRectangle(cornerRadius: isLarge ? 22 : 14, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: isLarge ? 22 : 14, style: .continuous)
                            .stroke(on ? Color(red: 0.482, green: 0.184, blue: 0.745) : Color(white: 0.376), lineWidth: 1.5)
                    )
            }
            .buttonStyle(.plain)
        } else {
            Color.clear
        }
    }

    @ViewBuilder
    private func card(_ scene: SceneWidgetStore.Scene, lit: Bool?, on: Bool) -> some View {
        let iconSide: CGFloat = isLarge ? 44 : (isMedium ? 28 : 26)
        let glyph = iconSide * 0.62
        if isMedium || isLarge {
            HStack(spacing: isLarge ? 10 : 6) {
                iconWell(scene, on: on, side: iconSide, glyph: glyph)
                VStack(alignment: .leading, spacing: 2) {
                    Text(widgetTitle(scene))
                        .font(.system(size: isLarge ? 15 : 12, weight: .semibold))
                        .foregroundStyle(.white)
                        .lineLimit(2)
                        .minimumScaleFactor(0.7)
                    statusLine(scene, lit: lit, on: on)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, isLarge ? 12 : 8)
        } else {
            VStack(spacing: 4) {
                iconWell(scene, on: on, side: iconSide, glyph: glyph)
                Text(widgetTitle(scene))
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(.white)
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
                    .minimumScaleFactor(0.6)
                statusLine(scene, lit: lit, on: on)
            }
            .padding(6)
        }
    }

    private func iconWell(_ scene: SceneWidgetStore.Scene, on: Bool, side: CGFloat, glyph: CGFloat) -> some View {
        ZStack {
            Circle().fill(on ? Color(red: 0.482, green: 0.184, blue: 0.745) : Color.white.opacity(0.08))
            LockGlyph(scene: scene, size: glyph, tint: on ? .black : .white)
        }
        .frame(width: side, height: side)
    }

    @ViewBuilder
    private func statusLine(_ scene: SceneWidgetStore.Scene, lit: Bool?, on: Bool) -> some View {
        if scene.entity_id.hasPrefix("light."), lit != nil {
            Text(on ? "ON" : "OFF")
                .font(.system(size: isLarge ? 12 : 10, weight: .semibold))
                .foregroundStyle(on ? Color(red: 0.267, green: 0.784, blue: 0.792) : Color.white.opacity(0.40))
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
