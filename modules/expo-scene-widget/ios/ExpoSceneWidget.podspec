require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

Pod::Spec.new do |s|
  s.name           = 'ExpoSceneWidget'
  s.version        = package['version']
  s.summary        = 'Syncs Quick Scenes into the shared App Group for the Home Screen widget'
  s.description    = 'Bridges Quick Scenes data from the RN app into WidgetKit via a shared App Group'
  s.license        = 'MIT'
  s.author         = 'Primewave'
  s.homepage       = 'https://primewave.ai'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { :git => '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'WidgetKit'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  # SceneWidgetStore.swift lives in this folder as a real file. Do not symlink it
  # to ios/, because `expo prebuild --clean` deletes ios and then pod install fails.
  # The widget extension compiles its own copy at ios/PrimewaveShared/SceneWidgetStore.swift.
  s.source_files = '**/*.{h,m,swift}'
end
