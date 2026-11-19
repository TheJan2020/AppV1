import ExpoModulesCore
import WidgetKit

// Bridges JS (services/sceneWidget.js) to the shared App Group store
// (SceneWidgetStore.swift) so the Home Screen widget can show and run
// THIS client's own scenes. Each client's app instance calls syncScenes
// with its own haUrl/haToken — same code path for every client, just
// different data, which is exactly the multi-tenant design.
public class ExpoSceneWidgetModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ExpoSceneWidget")

    Function("isAvailable") { () -> Bool in
      true
    }

    // scenesJson: JSON string of [{entity_id, name}]
    // adminUrl param historically named, but actually stores this client's
    // own Home Assistant base URL (e.g. https://joseph.primewave2.tech).
    Function("syncScenes") { (scenesJson: String, adminUrl: String, haToken: String) in
      guard let data = scenesJson.data(using: .utf8) else { return }

      struct RawScene: Decodable {
        let entity_id: String
        let name: String
        let icon: String?
      }

      guard let rawScenes = try? JSONDecoder().decode([RawScene].self, from: data) else { return }
      let scenes = rawScenes.map {
        SceneWidgetStore.Scene(entity_id: $0.entity_id, name: $0.name, icon: $0.icon ?? "")
      }
      SceneWidgetStore.saveConnection(adminUrl: adminUrl, haToken: haToken)
      SceneWidgetStore.saveScenes(scenes)
      WidgetCenter.shared.reloadAllTimelines()
    }

    Function("setShowNames") { (show: Bool) in
      SceneWidgetStore.saveShowNames(show)
      WidgetCenter.shared.reloadAllTimelines()
    }

    // A picture the user picked. Returns "file:<name>.png" for the widget to draw.
    Function("saveWidgetIcon") { (entityId: String, base64Png: String) -> String in
      let token = SceneWidgetStore.saveIcon(entityId: entityId, base64: base64Png)
      WidgetCenter.shared.reloadAllTimelines()
      return token
    }
  }
}
