import Foundation

/// Shared storage for the Home Screen scene widget. The app (via the Expo pod)
/// and the widget extension both compile this file. A widget cannot read the
/// app's SecureStore, so both sides use this App Group.
public struct SceneWidgetStore {
    public static let appGroupId = "group.ai.primewave.app.widget"

    private static let scenesKey = "pw.widget.scenes"
    private static let adminUrlKey = "pw.widget.adminUrl"
    private static let haTokenKey = "pw.widget.haToken"
    private static let showNamesKey = "pw.widget.showNames"

    public struct Scene: Codable, Identifiable, Hashable {
        public var id: String { entity_id }
        public let entity_id: String
        public let name: String
        /// An SF Symbol name, or "file:<name>.png" for a picture the user chose.
        public let icon: String

        public init(entity_id: String, name: String, icon: String = "") {
            self.entity_id = entity_id
            self.name = name
            self.icon = icon
        }

        private enum CodingKeys: String, CodingKey {
            case entity_id, name, icon
        }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            entity_id = try container.decode(String.self, forKey: .entity_id)
            name = try container.decodeIfPresent(String.self, forKey: .name) ?? entity_id
            icon = try container.decodeIfPresent(String.self, forKey: .icon) ?? ""
        }
    }

    public static func iconsDirectory() -> URL? {
        FileManager.default
            .containerURL(forSecurityApplicationGroupIdentifier: appGroupId)?
            .appendingPathComponent("widget-icons", isDirectory: true)
    }

    public static func iconFileURL(_ fileName: String) -> URL? {
        let clean = fileName.replacingOccurrences(of: "/", with: "_")
        guard !clean.isEmpty, let dir = iconsDirectory() else { return nil }
        return dir.appendingPathComponent(clean)
    }

    /// Writes a user-chosen icon and returns the token the widget stores, like "file:light_garage.png".
    public static func saveIcon(entityId: String, base64: String) -> String {
        var payload = base64
        if let comma = payload.firstIndex(of: ",") , payload[..<comma].contains("base64") {
            payload = String(payload[payload.index(after: comma)...])
        }
        guard let data = Data(base64Encoded: payload, options: .ignoreUnknownCharacters),
              let dir = iconsDirectory() else { return "" }
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let fileName = entityId
            .replacingOccurrences(of: ".", with: "_")
            .replacingOccurrences(of: "/", with: "_") + ".png"
        guard let url = iconFileURL(fileName) else { return "" }
        do {
            try data.write(to: url, options: .atomic)
            return "file:\(fileName)"
        } catch {
            return ""
        }
    }

    private static var defaults: UserDefaults? {
        UserDefaults(suiteName: appGroupId)
    }

    /// True shows the control name under the icon. Missing value keeps the name.
    public static func loadShowNames() -> Bool {
        guard let defaults, defaults.object(forKey: showNamesKey) != nil else { return true }
        return defaults.bool(forKey: showNamesKey)
    }

    public static func saveShowNames(_ show: Bool) {
        defaults?.set(show, forKey: showNamesKey)
    }

    public static func saveScenes(_ scenes: [Scene]) {
        guard let data = try? JSONEncoder().encode(scenes) else { return }
        defaults?.set(data, forKey: scenesKey)
    }

    public static func loadScenes() -> [Scene] {
        guard let data = defaults?.data(forKey: scenesKey),
              let scenes = try? JSONDecoder().decode([Scene].self, from: data) else {
            return []
        }
        return scenes
    }

    public static func saveConnection(adminUrl: String, haToken: String) {
        defaults?.set(adminUrl, forKey: adminUrlKey)
        defaults?.set(haToken, forKey: haTokenKey)
    }

    /// HA base URL (trailing slash removed) and long-lived token last written by the app.
    public static func loadConnection() -> (baseUrl: String, token: String) {
        let base = adminUrl.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        return (base, haToken)
    }

    public static var adminUrl: String {
        defaults?.string(forKey: adminUrlKey) ?? ""
    }

    public static var haToken: String {
        defaults?.string(forKey: haTokenKey) ?? ""
    }
}
