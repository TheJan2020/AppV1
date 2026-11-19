import WidgetKit
import SwiftUI
import AppIntents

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
        let scenes = SceneWidgetStore.loadScenes()
        Task {
            let lights = await fetchLightStates(scenes)
            completion(SceneWidgetEntry(date: Date(), scenes: scenes, lightOn: lights))
        }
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
            AccessoryWidgetBackground()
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

    @ViewBuilder
    private func controlFace(_ scene: SceneWidgetStore.Scene) -> some View {
        let lit = lightOn[scene.entity_id]
        if family == .accessoryInline {
            Text(scene.name)
                .lineLimit(1)
                .widgetAccentable(lit == nil)
        } else if family == .accessoryRectangular {
            HStack(spacing: 10) {
                LockGlyph(scene: scene, size: 26, lit: lit)
                if showNames {
                    Text(scene.name)
                        .font(.system(size: 16, weight: .semibold))
                        .lineLimit(1)
                        .minimumScaleFactor(0.5)
                        .widgetAccentable(lit == nil)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 6)
        } else {
            VStack(spacing: 1) {
                LockGlyph(scene: scene, size: showNames ? 16 : 22, lit: lit)
                if showNames {
                    Text(scene.name)
                        .font(.system(size: 8, weight: .bold))
                        .lineLimit(1)
                        .minimumScaleFactor(0.5)
                        .widgetAccentable(lit == nil)
                }
            }
        }
    }
}

private struct HomeScenesView: View {
    let scenes: [SceneWidgetStore.Scene]
    var lightOn: [String: Bool] = [:]

    private var columns: [GridItem] {
        [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)]
    }

    var body: some View {
        Group {
            if scenes.isEmpty {
                Text("Choose controls in Settings")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(.white)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                LazyVGrid(columns: columns, spacing: 8) {
                    ForEach(Array(scenes.prefix(4))) { scene in
                        let lit = scene.entity_id.hasPrefix("light.") ? lightOn[scene.entity_id] : nil
                        Button(intent: RunSceneIntent(entityId: scene.entity_id)) {
                            Text(scene.name)
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(lit == nil ? Color.white : Color.black)
                                .multilineTextAlignment(.center)
                                .lineLimit(2)
                                .minimumScaleFactor(0.8)
                                .frame(maxWidth: .infinity, maxHeight: .infinity)
                                .padding(.horizontal, 4)
                                .padding(.vertical, 6)
                                .background(homeTileColor(lit))
                                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        }
                        .buttonStyle(.plain)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .containerBackground(for: .widget) {
            LinearGradient(
                colors: [Color(red: 0.29, green: 0.18, blue: 0.66), Color(red: 0.13, green: 0.09, blue: 0.32)],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
        }
    }

    private func homeTileColor(_ lit: Bool?) -> Color {
        if lit == true { return Color.yellow }
        if lit == false { return Color.white }
        return Color.white.opacity(0.14)
    }
}

// Display name and description must be string literals. WidgetKit crashes the
// whole extension (Unable to Load) if they are built with string interpolation.
// The Lock Screen gallery keeps one widget per supported-size set. Each control
// below uses a different set so Spot A, Spot B, and the others all stay listed.
private func loadWidgetEntry() async -> SceneWidgetEntry {
    let scenes = SceneWidgetStore.loadScenes()
    let lights = await fetchLightStates(scenes)
    return SceneWidgetEntry(date: Date(), scenes: scenes, lightOn: lights)
}

private func widgetTimeline() async -> Timeline<SceneWidgetEntry> {
    let refresh = Calendar.current.date(byAdding: .second, value: 30, to: Date()) ?? Date().addingTimeInterval(30)
    return Timeline(entries: [await loadWidgetEntry()], policy: .after(refresh))
}

struct Control1Intent: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Control 1"
    static var description = IntentDescription("The first control on its own.")
}

struct Control2Intent: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Control 2"
    static var description = IntentDescription("The second control on its own.")
}

struct Control3Intent: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Control 3"
    static var description = IntentDescription("The third control on its own.")
}

struct Control4Intent: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Control 4"
    static var description = IntentDescription("The fourth control on its own.")
}

struct SlotIntentProvider<IntentType: WidgetConfigurationIntent>: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> SceneWidgetEntry {
        SceneTimelineProvider().placeholder(in: context)
    }

    func snapshot(for configuration: IntentType, in context: Context) async -> SceneWidgetEntry {
        await loadWidgetEntry()
    }

    func timeline(for configuration: IntentType, in context: Context) async -> Timeline<SceneWidgetEntry> {
        await widgetTimeline()
    }
}

struct PrimewaveScene1Widget: Widget {
    let kind = "PrimewaveScene1"
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: kind, intent: Control1Intent.self, provider: SlotIntentProvider<Control1Intent>()) { entry in
            QuickSceneSlotView(slot: 1, scene: sceneAt(1, entry.scenes), lightOn: entry.lightOn)
        }
        .configurationDisplayName("Control 1")
        .description("The first control on its own.")
        .supportedFamilies([.accessoryCircular, .accessoryRectangular])
    }
}

struct PrimewaveScene2Widget: Widget {
    let kind = "PrimewaveScene2"
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: kind, intent: Control2Intent.self, provider: SlotIntentProvider<Control2Intent>()) { entry in
            QuickSceneSlotView(slot: 2, scene: sceneAt(2, entry.scenes), lightOn: entry.lightOn)
        }
        .configurationDisplayName("Control 2")
        .description("The second control on its own.")
        .supportedFamilies([.accessoryRectangular, .accessoryInline])
    }
}

struct PrimewaveScene3Widget: Widget {
    let kind = "PrimewaveScene3"
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: kind, intent: Control3Intent.self, provider: SlotIntentProvider<Control3Intent>()) { entry in
            QuickSceneSlotView(slot: 3, scene: sceneAt(3, entry.scenes), lightOn: entry.lightOn)
        }
        .configurationDisplayName("Control 3")
        .description("The third control on its own.")
        .supportedFamilies([.accessoryCircular, .accessoryInline])
    }
}

struct PrimewaveScene4Widget: Widget {
    let kind = "PrimewaveScene4"
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: kind, intent: Control4Intent.self, provider: SlotIntentProvider<Control4Intent>()) { entry in
            QuickSceneSlotView(slot: 4, scene: sceneAt(4, entry.scenes), lightOn: entry.lightOn)
        }
        .configurationDisplayName("Control 4")
        .description("The fourth control on its own.")
        .supportedFamilies([.accessoryCircular, .accessoryRectangular, .accessoryInline])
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
        .description("Run your Quick Scenes from the Home Screen.")
        .supportedFamilies([.systemSmall, .systemMedium])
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
    }
}

struct PrimewaveScenesWidget: Widget {
    let kind = "PrimewaveScenes"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: SceneTimelineProvider()) { entry in
            HomeScenesView(scenes: entry.scenes, lightOn: entry.lightOn)
        }
        .configurationDisplayName("Quick Scenes")
        .description("Run your Quick Scenes from the Home Screen.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

@main
struct PrimewaveSceneWidgetBundle: WidgetBundle {
    var body: some Widget {
        PrimewaveScene1Widget()
        PrimewaveScene2Widget()
        PrimewaveScene3Widget()
        PrimewaveScene4Widget()
        PrimewaveLockBoardWidget()
        PrimewaveSceneWidget()
        PrimewaveScenesWidget()
    }
}
