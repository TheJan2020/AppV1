#!/usr/bin/env ruby
# Adds the Home Screen / Lock Screen widget extension after `expo prebuild`.
# Safe to run more than once.

require 'xcodeproj'

root = File.expand_path('..', __dir__)
project_path = File.join(root, 'ios', 'Primewave.xcodeproj')
project = Xcodeproj::Project.open(project_path)
app = project.targets.find { |t| t.name == 'Primewave' }
raise 'Primewave target missing' unless app

widget = project.targets.find { |t| t.name == 'PrimewaveSceneWidgetExtension' }
unless widget
widget = project.new_target(:app_extension, 'PrimewaveSceneWidgetExtension', :ios, '17.0')
widget.product_type = 'com.apple.product-type.app-extension'

sources = [
  'PrimewaveSceneWidget/PrimewaveSceneWidget.swift',
  'PrimewaveSceneWidget/RunSceneIntent.swift',
  'PrimewaveSceneWidget/LockSceneButton.swift',
  'PrimewaveShared/SceneWidgetStore.swift',
]
sources.each do |rel|
  file = project.main_group.files.find { |f| f.path == rel } || project.main_group.new_file(rel)
  widget.add_file_references([file])
end

%w[WidgetKit SwiftUI AppIntents].each do |name|
  widget.add_system_framework(name)
end

version = '1.1.14'
build = '120'
app.build_configurations.each do |config|
  version = config.build_settings['MARKETING_VERSION'] || version
  build = config.build_settings['CURRENT_PROJECT_VERSION'] || build
  config.build_settings['CODE_SIGN_STYLE'] = 'Automatic'
  config.build_settings['DEVELOPMENT_TEAM'] = 'UMR9T8B9WZ'
end

widget.build_configurations.each do |config|
  s = config.build_settings
  s['PRODUCT_BUNDLE_IDENTIFIER'] = 'ai.primewave.app.PrimewaveSceneWidget'
  s['INFOPLIST_KEY_CFBundleDisplayName'] = 'Primewave'
  s['INFOPLIST_FILE'] = 'PrimewaveSceneWidget/Info.plist'
  s['GENERATE_INFOPLIST_FILE'] = 'YES'
  s['CODE_SIGN_ENTITLEMENTS'] = 'PrimewaveSceneWidgetExtension.entitlements'
  s['CODE_SIGN_STYLE'] = 'Automatic'
  s['DEVELOPMENT_TEAM'] = 'UMR9T8B9WZ'
  s['MARKETING_VERSION'] = version
  s['CURRENT_PROJECT_VERSION'] = build
  s['IPHONEOS_DEPLOYMENT_TARGET'] = '17.0'
  s['SWIFT_VERSION'] = '5.0'
  s['SKIP_INSTALL'] = 'YES'
  s['TARGETED_DEVICE_FAMILY'] = '1,2'
  s['PRODUCT_NAME'] = '$(TARGET_NAME)'
end
end

embed = app.copy_files_build_phases.find { |phase| phase.name == 'Embed Foundation Extensions' }
embed ||= app.new_copy_files_build_phase('Embed Foundation Extensions')
embed.symbol_dst_subfolder_spec = :plug_ins
unless embed.files_references.include?(widget.product_reference)
  build_file = embed.add_file_reference(widget.product_reference)
  build_file.settings = { 'ATTRIBUTES' => %w[RemoveHeadersOnCopy CodeSignOnCopy] }
end

unless app.dependencies.any? { |dep| dep.target == widget }
  app.add_dependency(widget)
end

%w[WidgetKit SwiftUI AppIntents Foundation].each do |name|
  ref = project.files.find { |f| f.path&.end_with?("#{name}.framework") }
  next unless ref
  ref.path = "System/Library/Frameworks/#{name}.framework"
  ref.source_tree = 'SDKROOT'
end

widget.build_configurations.each do |config|
  s = config.build_settings
  s['APPLICATION_EXTENSION_API_ONLY'] = 'YES'
  s['LD_RUNPATH_SEARCH_PATHS'] = '$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks'
end

project.save
puts 'widget target ready'
