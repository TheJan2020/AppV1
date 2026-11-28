import SwiftUI
import WidgetKit

/// Kept so the old extension still builds. iPhone never shows extra-large.
struct PrimewaveControl2UnusedWidget: Widget {
    let kind = "PrimewaveControl2Unused"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: SceneTimelineProvider()) { _ in
            Color.clear
        }
        .configurationDisplayName("Unused")
        .description("Not shown on iPhone.")
        .supportedFamilies([.systemExtraLarge])
    }
}

@main
struct PrimewaveControl2Bundle: WidgetBundle {
    var body: some Widget {
        PrimewaveControl2UnusedWidget()
    }
}
