// 서버와 같이 쓰는 계약 폴더(src/lib/app-api/contract) **하나만** 앱 밖에서 읽는다.
// 폴더 밖 src/lib 은 감시 대상이 아니라 Metro 가 찾지 못한다(서버 코드가 앱 번들에 섞이지 않게).
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
config.watchFolders = [path.resolve(__dirname, '../../src/lib/app-api/contract')];

module.exports = config;
