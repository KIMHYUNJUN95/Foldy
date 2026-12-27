Pod::Spec.new do |s|
  s.name           = 'FoldyScrollTop'
  s.version        = '1.0.0'
  s.summary        = 'Reports the system scroll-to-top tap for web screens'
  s.description    = s.summary
  s.license        = 'UNLICENSED'
  s.author         = 'Foldy'
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '**/*.{h,m,swift}'
end
