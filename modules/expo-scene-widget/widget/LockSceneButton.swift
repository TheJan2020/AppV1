import WidgetKit
import SwiftUI
import AppIntents
import UIKit

/// One scene the user can assign to a single round Lock Screen button.
struct LockSceneEntity: AppEntity, Identifiable, Hashable, Sendable {
    static var typeDisplayRepresentation = TypeDisplayRepresentation(name: "Control")
    static var defaultQuery = LockSceneEntityQuery()

    var id: String
    var name: String

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: LocalizedStringResource(stringLiteral: name))
    }
}

struct LockSceneEntityQuery: EntityQuery, EnumerableEntityQuery {
    func allEntities() async throws -> [LockSceneEntity] {
        SceneWidgetStore.loadScenes().map { scene in
            LockSceneEntity(id: scene.entity_id, name: scene.name)
        }
    }

    func entities(for identifiers: [String]) async throws -> [LockSceneEntity] {
        let scenes = SceneWidgetStore.loadScenes()
        return identifiers.map { id in
            if let scene = scenes.first(where: { $0.entity_id == id }) {
                return LockSceneEntity(id: scene.entity_id, name: scene.name)
            }
            return LockSceneEntity(id: id, name: id)
        }
    }

    func suggestedEntities() async throws -> [LockSceneEntity] {
        try await allEntities()
    }
}

/// Chosen when the round Lock Screen button is added. Each button keeps its own scene.
struct LockSceneChoiceIntent: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Control"
    static var description = IntentDescription("Choose what this Lock Screen button runs.")

    static var parameterSummary: some ParameterSummary {
        Summary("\(\.$scene)")
    }

    @Parameter(title: "Control")
    var scene: LockSceneEntity?
}

struct LockSceneEntry: TimelineEntry {
    let date: Date
    let scene: SceneWidgetStore.Scene?
    /// Nil unless this control is a light whose on/off state was read.
    var lit: Bool? = nil
}

struct LockSceneTimelineProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> LockSceneEntry {
        LockSceneEntry(date: Date(), scene: SceneWidgetStore.Scene(entity_id: "scene.morning", name: "Control"))
    }

    func snapshot(for configuration: LockSceneChoiceIntent, in context: Context) async -> LockSceneEntry {
        await entry(for: configuration)
    }

    func timeline(for configuration: LockSceneChoiceIntent, in context: Context) async -> Timeline<LockSceneEntry> {
        let refresh = Calendar.current.date(byAdding: .second, value: 30, to: Date()) ?? Date().addingTimeInterval(30)
        return Timeline(entries: [await entry(for: configuration)], policy: .after(refresh))
    }

    private func entry(for configuration: LockSceneChoiceIntent) async -> LockSceneEntry {
        let scene = resolve(configuration)
        return LockSceneEntry(date: Date(), scene: scene, lit: await fetchLit(scene))
    }

    private func resolve(_ configuration: LockSceneChoiceIntent) -> SceneWidgetStore.Scene? {
        guard let chosen = configuration.scene else { return nil }
        if let match = SceneWidgetStore.loadScenes().first(where: { $0.entity_id == chosen.id }) {
            return match
        }
        let name = chosen.name.isEmpty ? chosen.id : chosen.name
        return SceneWidgetStore.Scene(entity_id: chosen.id, name: name)
    }

    private func fetchLit(_ scene: SceneWidgetStore.Scene?) async -> Bool? {
        guard let scene, scene.entity_id.hasPrefix("light.") else { return nil }
        let connection = SceneWidgetStore.loadConnection()
        guard !connection.baseUrl.isEmpty, !connection.token.isEmpty else { return nil }
        let encoded = scene.entity_id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? scene.entity_id
        guard let url = URL(string: "\(connection.baseUrl)/api/states/\(encoded)") else { return nil }
        var request = URLRequest(url: url)
        request.timeoutInterval = 6
        request.setValue("Bearer \(connection.token)", forHTTPHeaderField: "Authorization")
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode),
                  let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let state = json["state"] as? String else { return nil }
            return state == "on"
        } catch {
            return nil
        }
    }
}

func resolvedLockSymbol(_ scene: SceneWidgetStore.Scene) -> String {
    let raw = scene.icon.trimmingCharacters(in: .whitespacesAndNewlines)
    if raw.isEmpty || raw.hasPrefix("file:") {
        return lockControlSymbol(entityId: scene.entity_id)
    }
    return raw
}

struct LockGlyph: View {
    let scene: SceneWidgetStore.Scene
    var size: CGFloat = 16
    /// Nil unless this is a light whose on/off state was read.
    var lit: Bool? = nil
    /// Flat color for the Home Screen tiles. Lock Screen leaves this nil.
    var tint: Color? = nil

    var body: some View {
        if let tint {
            paint(colored(UIColor(tint)))
        } else if let lit, scene.entity_id.hasPrefix("light.") {
            paint(tintedImage(lit))
        } else if fileImage != nil, let image = fileImage {
            Image(uiImage: image)
                .resizable()
                .renderingMode(.template)
                .scaledToFit()
                .frame(width: size, height: size)
                .widgetAccentable()
        } else {
            Image(systemName: resolvedLockSymbol(scene))
                .font(.system(size: size, weight: .semibold))
                .widgetAccentable()
        }
    }

    private var fileImage: UIImage? {
        let fileName = scene.icon.hasPrefix("file:") ? String(scene.icon.dropFirst(5)) : ""
        guard !fileName.isEmpty, let url = SceneWidgetStore.iconFileURL(fileName) else { return nil }
        return UIImage(contentsOfFile: url.path)
    }

    private func tintedImage(_ on: Bool) -> UIImage {
        let color = on ? UIColor.systemYellow : UIColor.white
        let symbol = resolvedLockSymbol(scene)
        let name = (!on && symbol == "lightbulb.fill") ? "lightbulb" : symbol
        return colored(color, symbol: name)
    }

    private func colored(_ color: UIColor, symbol: String? = nil) -> UIImage {
        if let image = fileImage {
            return image.withTintColor(color, renderingMode: .alwaysOriginal)
        }
        let name = symbol ?? resolvedLockSymbol(scene)
        let config = UIImage.SymbolConfiguration(pointSize: size, weight: .semibold)
        let base = UIImage(systemName: name, withConfiguration: config) ?? UIImage()
        return base.withTintColor(color, renderingMode: .alwaysOriginal)
    }

    private func fitted(_ image: UIImage) -> UIImage {
        let side = max(size, 1)
        let format = UIGraphicsImageRendererFormat()
        format.scale = UIScreen.main.scale
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format)
        return renderer.image { _ in
            image.draw(in: CGRect(x: 0, y: 0, width: side, height: side))
        }
    }

    @ViewBuilder
    private func paint(_ image: UIImage) -> some View {
        if #available(iOS 18.0, *) {
            Image(uiImage: fitted(image))
                .widgetAccentedRenderingMode(.fullColor)
        } else {
            Image(uiImage: fitted(image))
        }
    }
}

func lockControlSymbol(entityId: String) -> String {
    let domain = entityId.split(separator: ".").first.map(String.init) ?? ""
    switch domain {
    case "light":
        return "lightbulb.fill"
    case "switch", "input_boolean", "fan":
        return "switch.2"
    case "cover":
        return "door.garage.closed"
    case "lock":
        return "lock.fill"
    case "scene", "script":
        return "sparkles"
    case "automation":
        return "bolt.fill"
    default:
        return "circle.fill"
    }
}

struct LockControlFace: View {
    let scene: SceneWidgetStore.Scene?
    var lit: Bool? = nil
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
                Text("Choose")
                    .font(family == .accessoryRectangular ? .headline : .caption2.weight(.semibold))
                    .widgetAccentable()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .containerBackground(for: .widget) {
            AccessoryWidgetBackground()
        }
    }

    @ViewBuilder
    private func controlFace(_ scene: SceneWidgetStore.Scene) -> some View {
        let light = scene.entity_id.hasPrefix("light.") ? lit : nil
        if family == .accessoryRectangular {
            HStack(spacing: 10) {
                LockGlyph(scene: scene, size: 26, lit: light)
                if showNames {
                    Text(scene.name)
                        .font(.system(size: 16, weight: .semibold))
                        .lineLimit(1)
                        .minimumScaleFactor(0.5)
                        .widgetAccentable(light == nil)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 2)
        } else {
            GeometryReader { geo in
                let side = max(min(geo.size.width, geo.size.height), 1)
                LockGlyph(scene: scene, size: side * 0.62, lit: light)
                    .frame(width: geo.size.width, height: geo.size.height)
            }
        }
    }
}

/// The wide Lock Screen slot with the same four controls.
struct LockSceneBoard: View {
    var scenes: [SceneWidgetStore.Scene] = SceneWidgetStore.loadScenes()
    var lightOn: [String: Bool] = [:]

    private var showNames: Bool { SceneWidgetStore.loadShowNames() }

    var body: some View {
        let items = Array(scenes.prefix(4))
        if items.isEmpty {
            Text("Choose controls in Settings")
                .font(.caption2.weight(.semibold))
                .widgetAccentable()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            VStack(spacing: 4) {
                HStack(spacing: 8) {
                    controlCell(items, index: 0)
                    controlCell(items, index: 1)
                }
                HStack(spacing: 8) {
                    controlCell(items, index: 2)
                    controlCell(items, index: 3)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    @ViewBuilder
    private func controlCell(_ items: [SceneWidgetStore.Scene], index: Int) -> some View {
        if index < items.count {
            let scene = items[index]
            Button(intent: RunSceneIntent(entityId: scene.entity_id)) {
                HStack(spacing: 4) {
                    LockGlyph(scene: scene, size: showNames ? 12 : 16, lit: lightOn[scene.entity_id])
                    if showNames {
                        Text(scene.name)
                            .font(.system(size: 11, weight: .semibold))
                            .lineLimit(1)
                            .minimumScaleFactor(0.6)
                    }
                }
                .frame(maxWidth: .infinity, alignment: showNames ? .leading : .center)
                .widgetAccentable(lightOn[scene.entity_id] == nil)
            }
            .buttonStyle(.plain)
        } else {
            Color.clear
        }
    }
}


