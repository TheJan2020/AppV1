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
  s['INFOPLIST_KEY_CFBundleDisplayName'] = 'Primewave Scene'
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

def ensure_file(project, rel)
  project.main_group.files.find { |f| f.path == rel } || project.main_group.new_file(rel)
end

def ensure_control_extension(project, app, slot)
  name = "PrimewaveControl#{slot}Extension"
  widget = project.targets.find { |t| t.name == name }
  unless widget
    widget = project.new_target(:app_extension, name, :ios, '17.0')
    widget.product_type = 'com.apple.product-type.app-extension'
    %w[WidgetKit SwiftUI AppIntents].each { |fw| widget.add_system_framework(fw) }
  end

  sources = [
    'PrimewaveSceneWidget/PrimewaveSceneWidget.swift',
    'PrimewaveSceneWidget/RunSceneIntent.swift',
    'PrimewaveSceneWidget/LockSceneButton.swift',
    'PrimewaveShared/SceneWidgetStore.swift',
    "PrimewaveSceneWidget/Control#{slot}Bundle.swift",
  ]
  sources.each do |rel|
    file = ensure_file(project, rel)
    refs = widget.source_build_phase.files_references
    widget.add_file_references([file]) unless refs.include?(file)
  end

  version = '1.1.14'
  build = '130'
  app.build_configurations.each do |config|
    version = config.build_settings['MARKETING_VERSION'] || version
    build = config.build_settings['CURRENT_PROJECT_VERSION'] || build
  end

  widget.build_configurations.each do |config|
    s = config.build_settings
    s['PRODUCT_BUNDLE_IDENTIFIER'] = "ai.primewave.app.PrimewaveControl#{slot}"
    s['INFOPLIST_KEY_CFBundleDisplayName'] = "Control #{slot}"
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
    s['APPLICATION_EXTENSION_API_ONLY'] = 'YES'
    s['SDKROOT'] = 'iphoneos'
    s['LD_RUNPATH_SEARCH_PATHS'] = '$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks'
    s['SWIFT_ACTIVE_COMPILATION_CONDITIONS'] = '$(inherited) PW_SINGLE_CONTROL'
    if config.name == 'Debug'
      s['OTHER_SWIFT_FLAGS'] = '$(inherited) -D EXPO_CONFIGURATION_DEBUG'
    else
      s['OTHER_SWIFT_FLAGS'] = '$(inherited) -D EXPO_CONFIGURATION_RELEASE'
      s['VALIDATE_PRODUCT'] = 'YES'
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
end

(1..4).each { |slot| ensure_control_extension(project, app, slot) }

mark = ensure_file(project, 'PrimewaveSceneWidget/PrimewaveMark.png')
scene_widget = project.targets.find { |t| t.name == 'PrimewaveSceneWidgetExtension' }
if scene_widget
  refs = scene_widget.resources_build_phase.files_references
  scene_widget.resources_build_phase.add_file_reference(mark) unless refs.include?(mark)
end

project.files.each do |ref|
  base = File.basename(ref.path.to_s)
  next unless %w[WidgetKit.framework SwiftUI.framework AppIntents.framework Foundation.framework].include?(base)
  ref.path = "System/Library/Frameworks/#{base}"
  ref.source_tree = 'SDKROOT'
end

project.save
puts 'widget target ready'
