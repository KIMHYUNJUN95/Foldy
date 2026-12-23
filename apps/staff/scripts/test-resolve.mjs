// 테스트 전용: 확장자 없는 경로 가져오기(`./errors`)를 node 가 .ts 로 찾게 한다.
// 앱 소스와 서버 계약 폴더(src/lib/app-api/contract)는 Metro · tsc 기준으로 확장자를 쓰지 않는다.
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

registerHooks({
  resolve(name, context, nextResolve) {
    // 웹 소스의 `@/` — 앱 시험이 웹과 어긋났는지 볼 때 그 파일을 그대로 가져온다.
    const specifier = name.startsWith('@/') ? new URL(`../../../src/${name.slice(2)}`, import.meta.url).href : name;
    if (/^(\.|file:)/.test(specifier) && context.parentURL?.startsWith('file:') && !/\.[cm]?[jt]sx?$|\.json$/.test(specifier)) {
      for (const suffix of ['.ts', '.tsx', '/index.ts']) {
        const url = new URL(specifier + suffix, context.parentURL);
        if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});
