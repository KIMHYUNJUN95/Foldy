// 이 앱만의 lint 설정(저장소 루트의 웹 설정과 따로 돈다). eslint-config-expo 에 react-hooks 규칙이 들어 있다.
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['scripts/**', 'dist/**', '.expo/**', 'ios/**', 'android/**', 'node_modules/**'],
  },
  {
    // 테스트는 node 의 타입 지우기로 바로 돌리므로 .ts 확장자를 붙여 가져온다.
    files: ['src/**/__tests__/**/*.ts'],
    rules: { 'import/extensions': 'off' },
  },
]);
