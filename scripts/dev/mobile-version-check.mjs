// 직원 앱만 같은 빌드 번호를 쓴다. 별도 앱인 키오스크는 제외한다.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const read = path => readFileSync(new URL("../../" + path, import.meta.url), "utf8");
const android = read("android/app/build.gradle").match(/^\s*versionCode\s+([1-9]\d*)\s*$/m)?.[1];
const ios = [...read("ios/App/App.xcodeproj/project.pbxproj").matchAll(/CURRENT_PROJECT_VERSION = (\d+);/g)];
assert.ok(android && ios.length >= 2, "직원 앱 빌드 번호를 찾지 못했습니다.");
for (const [, build] of ios) assert.equal(build, android, "Android와 iOS 직원 앱 빌드 번호가 다릅니다.");
console.log("Foldy Android / iOS", android);
