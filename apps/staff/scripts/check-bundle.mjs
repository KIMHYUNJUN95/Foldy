// 정식 번들에 개발 전용 대화 시험판(가짜 대화 · 자동 조작)이 들어가지 않는지 본다 — `npm run check:bundle`.
// 찾는 글자가 시험판 소스에 그대로 있는지(이름이 바뀌면 실패), 앱 글자는 번들에 있는지(빈 번들이라 통과하지 않게)도 본다.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
/** 글자 값이라 줄이기를 거쳐도 남는다. */
const FORBIDDEN = {
  'src/pilot/data/fakeThread.ts': 'Alex Morgan',
  'src/pilot/selfDrive/useSelfDrive.ts': '[pilot-run]',
  // 네이티브 손님 메시지 화면(읽기 전용)은 시험용 스위치를 켠 빌드에만 — 운영 기본은 웹 화면이다.
  'src/messages/ui/MessagesScreen.tsx': 'native-messages-screen',
  // 카메라 없이 QR 글을 넣어 보는 길 — 정식 앱에 있으면 현장에 가지 않고도 토큰을 넣을 수 있다.
  'src/attendance/capture/ui/DevScan.tsx': '[dev-scan]',
};
const REQUIRED = { 'src/native/tokenStore.ts': 'foldy.session', 'src/attendance/store.ts': 'attendance/punches', 'src/cleaning/store.ts': 'cleaning/my-rooms', 'src/cleaning/boardStore.ts': 'cleaning/board', 'src/requests/store.ts': 'requests/photo-urls' };

const problems = [];
for (const [path, text] of Object.entries({ ...FORBIDDEN, ...REQUIRED })) {
  if (!readFileSync(join(root, path), 'utf8').includes(text)) problems.push(`${path} 에 "${text}" 가 없다 — 이 검사가 찾을 글자를 고친다`);
}

for (const platform of ['ios', 'android']) {
  const out = mkdtempSync(join(tmpdir(), 'foldy-bundle-'));
  try {
    // 바이트코드로 바꾸면 글자를 그대로 찾을 수 없는 경우가 있어 JS 로 본다.
    const args = ['expo', 'export', '--platform', platform, '--no-bytecode', '--output-dir', out];
    const run = spawnSync('npx', args, { cwd: root, encoding: 'utf8' });
    if (run.status !== 0) {
      problems.push(`${platform}: 번들을 만들지 못했다\n${run.stderr}`);
      continue;
    }
    const files = readdirSync(out, { recursive: true }).filter((name) => /\.(js|hbc)$/.test(name));
    const code = files.map((name) => readFileSync(join(out, name), 'utf8')).join('\n');
    for (const text of Object.values(FORBIDDEN)) if (code.includes(text)) problems.push(`${platform}: 시험판 글자 "${text}" 가 들어 있다`);
    for (const text of Object.values(REQUIRED)) if (!code.includes(text)) problems.push(`${platform}: 앱 글자 "${text}" 가 없다`);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log('정식 번들 확인 — iOS · Android 모두 시험판 없음');
