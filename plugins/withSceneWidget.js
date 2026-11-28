const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { withDangerousMod } = require('@expo/config-plugins');

function copyFile(from, to) {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
}

function withSceneWidget(config) {
    return withDangerousMod(config, ['ios', (mod) => {
        const iosRoot = mod.modRequest.platformProjectRoot;
        const projectRoot = mod.modRequest.projectRoot;
        const src = path.join(projectRoot, 'modules', 'expo-scene-widget');
        const widgetSrc = path.join(src, 'widget');
        const widgetDir = path.join(iosRoot, 'PrimewaveSceneWidget');
        for (const name of ['PrimewaveSceneWidget.swift', 'RunSceneIntent.swift', 'LockSceneButton.swift', 'Info.plist', 'PrimewaveMark.png', 'Control1Bundle.swift', 'Control2Bundle.swift', 'Control3Bundle.swift', 'Control4Bundle.swift']) {
            copyFile(path.join(widgetSrc, name), path.join(widgetDir, name));
        }
        copyFile(
            path.join(widgetSrc, 'PrimewaveSceneWidgetExtension.entitlements'),
            path.join(iosRoot, 'PrimewaveSceneWidgetExtension.entitlements'),
        );
        copyFile(
            path.join(src, 'ios', 'SceneWidgetStore.swift'),
            path.join(iosRoot, 'PrimewaveShared', 'SceneWidgetStore.swift'),
        );
        const rubyBin = fs.existsSync('/usr/local/Cellar/ruby/3.4.7/bin/ruby')
            ? '/usr/local/Cellar/ruby/3.4.7/bin/ruby'
            : 'ruby';
        const ruby = spawnSync(rubyBin, [path.join(projectRoot, 'scripts', 'add-scene-widget-target.rb')], {
            cwd: projectRoot,
            encoding: 'utf8',
            env: {
                ...process.env,
                GEM_HOME: process.env.GEM_HOME || '/usr/local/Cellar/cocoapods/1.16.2_1/libexec',
            },
        });
        if (ruby.status !== 0) {
            throw new Error(ruby.stderr || ruby.stdout || 'Could not add the scene widget target');
        }
        return mod;
    }]);
}

module.exports = withSceneWidget;
