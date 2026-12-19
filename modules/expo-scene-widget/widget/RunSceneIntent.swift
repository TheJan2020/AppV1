import Foundation
import AppIntents
import WidgetKit

private enum RunSceneError: LocalizedError {
    case missingScene
    case invalidEntity
    case missingConnection
    case invalidURL
    case httpStatus(Int)

    var errorDescription: String? {
        switch self {
        case .missingScene:
            return "No control is set for this button."
        case .invalidEntity:
            return "This is not a valid Home Assistant entity."
        case .missingConnection:
            return "Home Assistant URL or token is missing. Open Primewave and sign in."
        case .invalidURL:
            return "The Home Assistant URL is invalid."
        case .httpStatus(let code):
            return "Home Assistant returned HTTP \(code)."
        }
    }
}

/// Runs a Quick Scene from a widget button. Talks straight to this client's
/// Home Assistant using the URL and token synced by the app.
struct RunSceneIntent: AppIntent {
    static var title: LocalizedStringResource = "Run Scene"
    static var isDiscoverable: Bool = false
    static var openAppWhenRun: Bool = false
    /// Lock Screen taps must run while the phone is locked. Requiring
    /// authentication makes those buttons do nothing until the phone is unlocked.
    static var authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

    @Parameter(title: "Entity ID")
    var entityId: String

    init() {
        self.entityId = ""
    }

    init(entityId: String) {
        self.entityId = entityId
    }

    func perform() async throws -> some IntentResult {
        let entityId = entityId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !entityId.isEmpty else { throw RunSceneError.missingScene }

        let parts = entityId.split(separator: ".", maxSplits: 1, omittingEmptySubsequences: false)
        guard parts.count == 2, !parts[0].isEmpty else { throw RunSceneError.invalidEntity }
        let domain = String(parts[0])
        let connection = SceneWidgetStore.loadConnection()
        guard !connection.baseUrl.isEmpty, !connection.token.isEmpty else {
            throw RunSceneError.missingConnection
        }

        let service: String
        switch domain {
        case "automation":
            service = "trigger"
        case "button", "input_button":
            service = "press"
        case "scene", "script":
            service = "turn_on"
        case "lock":
            // Home Assistant has lock.lock and lock.unlock, not lock.toggle.
            let state = try await fetchEntityState(entityId, connection: connection)
            let unlocked = state == "unlocked" || state == "open"
            service = unlocked ? "lock" : "unlock"
        default:
            service = "toggle"
        }

        guard let url = URL(string: "\(connection.baseUrl)/api/services/\(domain)/\(service)") else {
            throw RunSceneError.invalidURL
        }

        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(connection.token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: ["entity_id": entityId])
        request.timeoutInterval = 10

        let (_, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw RunSceneError.httpStatus(-1)
        }
        guard (200...299).contains(http.statusCode) else {
            throw RunSceneError.httpStatus(http.statusCode)
        }
        WidgetCenter.shared.reloadAllTimelines()
        return .result()
    }
}

private func fetchEntityState(
    _ entityId: String,
    connection: (baseUrl: String, token: String)
) async throws -> String {
    let encoded = entityId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? entityId
    guard let url = URL(string: "\(connection.baseUrl)/api/states/\(encoded)") else {
        throw RunSceneError.invalidURL
    }
    var request = URLRequest(url: url)
    request.timeoutInterval = 8
    request.setValue("Bearer \(connection.token)", forHTTPHeaderField: "Authorization")
    let (data, response) = try await URLSession.shared.data(for: request)
    guard let http = response as? HTTPURLResponse else {
        throw RunSceneError.httpStatus(-1)
    }
    guard (200...299).contains(http.statusCode),
          let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
          let state = json["state"] as? String else {
        throw RunSceneError.httpStatus(http.statusCode)
    }
    return state
}
