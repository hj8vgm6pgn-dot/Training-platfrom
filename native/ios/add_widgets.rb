# Adds BTC5's widget extension (home/lock-screen widget + round Live Activity) and the app's Live Activity plugin
# to the generated iOS project. ios/ is generated fresh on every Codemagic build, so the sources live in
# native/ios/ and this script wires them in.  Run from app/ after `npx cap add ios`:
#   ruby ../native/ios/add_widgets.rb ios/App
require 'fileutils'
require 'xcodeproj'

here = File.expand_path(__dir__)
ios = File.expand_path(ARGV[0] || 'ios/App')
WIDGET = 'BTC5Widgets'
WIDGET_ID = 'app.btc5.practice.BTC5Widgets'

# 1. Copy the sources in.
FileUtils.mkdir_p(File.join(ios, WIDGET))
Dir[File.join(here, WIDGET, '*')].each { |f| FileUtils.cp(f, File.join(ios, WIDGET)) }
app_sources = Dir[File.join(here, 'App', '*.swift')].map { |f| File.basename(f) }.sort
app_sources.each { |f| FileUtils.cp(File.join(here, 'App', f), File.join(ios, 'App')) }

# 2. Use BTC5's view controller (it registers the plugin) instead of Capacitor's plain one.
sb = File.join(ios, 'App', 'Base.lproj', 'Main.storyboard')
s = File.read(sb)
unless s.include?('customClass="BTC5ViewController"')
  abort "#{sb}: CAPBridgeViewController not found" unless s.include?('customClass="CAPBridgeViewController"')
  s = s.sub('customClass="CAPBridgeViewController"', 'customClass="BTC5ViewController"')
  s = s.sub('customModule="Capacitor"', 'customModule="App" customModuleProvider="target"')
  File.write(sb, s)
  puts 'Main.storyboard now uses BTC5ViewController'
end

# 3. The app may show Live Activities.
plist = File.join(ios, 'App', 'Info.plist')
system('/usr/libexec/PlistBuddy', '-c', 'Add :NSSupportsLiveActivities bool true', plist) ||
  system('/usr/libexec/PlistBuddy', '-c', 'Set :NSSupportsLiveActivities true', plist) ||
  abort('could not set NSSupportsLiveActivities')

# 4. The Xcode project: plugin files in the App target, a new widget extension target embedded in the app.
proj = Xcodeproj::Project.open(File.join(ios, 'App.xcodeproj'))
app = proj.targets.find { |t| t.name == 'App' } or abort('no App target')
if proj.targets.any? { |t| t.name == WIDGET }
  puts 'widget target already present'
  exit 0
end

app_group = proj.main_group['App'] or abort('no App group')
app.add_file_references(app_sources.map { |f| app_group.new_reference(f) })

ext = proj.new_target(:app_extension, WIDGET, :ios, '16.2', nil, :swift)
group = proj.main_group.new_group(WIDGET, WIDGET)
swift = Dir[File.join(ios, WIDGET, '*.swift')].map { |f| File.basename(f) }.sort
refs = swift.map { |f| group.new_reference(f) }
group.new_reference('Info.plist')
ext.add_file_references(refs)
shared = refs.find { |r| r.path == 'BTC5RoundAttributes.swift' } or abort('shared attributes file missing')
app.add_file_references([shared])

base = app.build_configurations.first.build_settings
ext.build_configurations.each do |c|
  b = c.build_settings
  b['PRODUCT_BUNDLE_IDENTIFIER'] = WIDGET_ID
  b['PRODUCT_NAME'] = '$(TARGET_NAME)'
  b['INFOPLIST_FILE'] = "#{WIDGET}/Info.plist"
  b['GENERATE_INFOPLIST_FILE'] = 'YES'
  b['INFOPLIST_KEY_CFBundleDisplayName'] = 'BTC5'
  b['INFOPLIST_KEY_NSHumanReadableCopyright'] = ''
  b['MARKETING_VERSION'] = base['MARKETING_VERSION'] || '1.0'
  b['CURRENT_PROJECT_VERSION'] = base['CURRENT_PROJECT_VERSION'] || '1'
  b['VERSIONING_SYSTEM'] = 'apple-generic'
  b['IPHONEOS_DEPLOYMENT_TARGET'] = '16.2'
  b['SWIFT_VERSION'] = '5.0'
  b['TARGETED_DEVICE_FAMILY'] = '1,2'
  b['SKIP_INSTALL'] = 'YES'
  b['APPLICATION_EXTENSION_API_ONLY'] = 'YES'
  b['LD_RUNPATH_SEARCH_PATHS'] = ['$(inherited)', '@executable_path/Frameworks', '@executable_path/../../Frameworks']
  b['CODE_SIGN_STYLE'] = base['CODE_SIGN_STYLE'] || 'Automatic'
  b['DEVELOPMENT_TEAM'] = base['DEVELOPMENT_TEAM'] if base['DEVELOPMENT_TEAM']
end

app.add_dependency(ext)
embed = app.new_copy_files_build_phase('Embed Foundation Extensions')
embed.symbol_dst_subfolder_spec = :plug_ins
bf = embed.add_file_reference(ext.product_reference, true)
bf.settings = { 'ATTRIBUTES' => ['RemoveHeadersOnCopy'] }

proj.save
puts "added #{WIDGET} (#{WIDGET_ID}) with #{swift.join(', ')}; app plugin files #{app_sources.join(', ')}"
