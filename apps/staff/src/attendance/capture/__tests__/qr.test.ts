import assert from 'node:assert/strict';
import { test } from 'node:test';

import { URL as AppURL } from 'whatwg-url-minimum';

import { extractAttendanceToken } from '../../../../../../src/lib/attendance-qr.ts';
import { ATTENDANCE_TOKEN_MAX_LENGTH, parseAttendancePunchRequest } from '../../../../../../src/lib/app-api/contract/attendance.ts';
import { extractToken, tokenToSend } from '../qr.ts';

const HOST = 'https://foldy.example/mobile/attendance/capture';
// 깨진 % 부호(잘린 UTF-8)는 뺐다 — 대체 글자 수만 구현마다 다르고, 어느 쪽이든 서버에 없는 토큰이라 `qr` 거절이다.
const SCANNED = [
  'att_abc123', '  att_abc123\n', 'att_', 'ATT_abc', 'att_a b', '',
  '   ', 'hello', 'https://', 'http://[bad', 'mailto:a@b.c?token=att_mail',
  `${HOST}?token=att_abc`, `${HOST}?mode=in&token=att_abc#x`, `${HOST}?token=%20att_abc%20`, `${HOST}?token=att%5Fabc`, `${HOST}?token=att_a%2Bb`, `${HOST}?token=att_a+b`,
  `${HOST}?token=att_`, `${HOST}?token=other`, `${HOST}?TOKEN=att_abc`, `${HOST}?token=&token=att_abc`, `${HOST}?token=att_1&token=att_2`, `${HOST}#token=att_abc`,
  '//foldy.example/x?token=att_abc', '/mobile/attendance/capture?token=att_abc', 'foldy-staff://capture?token=att_abc', 'HTTPS://FOLDY.EXAMPLE/?token=att_abc', 'WIFI:S:att_net;T:WPA;P:x;;', 'https://xn--e1afmkfd.example/?token=att_%F0%9F%98%80',
];

test('웹과 같은 토큰을 뽑는다 — 앱에서 실제로 쓰이는 URL 구현으로도', () => {
  const native = globalThis.URL;
  for (const scanned of SCANNED) {
    const web = extractAttendanceToken(scanned);
    assert.equal(extractToken(scanned), web, JSON.stringify(scanned));
    try {
      globalThis.URL = AppURL as unknown as typeof URL;
      assert.equal(extractToken(scanned), web, `앱 URL: ${JSON.stringify(scanned)}`);
    } finally {
      globalThis.URL = native;
    }
  }
});

test('보내는 값은 늘 계약을 지킨다 — 근태 QR 이 아니면 글자 그대로, 받지 않는 글은 null', () => {
  const body = (token: string | null) => parseAttendancePunchRequest({ mode: 'in', token, location: null, gpsError: 'denied', basis: null }).ok;
  for (const scanned of [...SCANNED, 'x'.repeat(ATTENDANCE_TOKEN_MAX_LENGTH + 1), 'x'.repeat(ATTENDANCE_TOKEN_MAX_LENGTH), 'a\0b']) assert.ok(body(tokenToSend(scanned)), JSON.stringify(scanned.slice(0, 40)));
  assert.equal(tokenToSend('hello'), 'hello');
  assert.equal(tokenToSend('  '), null);
  assert.equal(tokenToSend('x'.repeat(ATTENDANCE_TOKEN_MAX_LENGTH + 1)), null);
  // 주소가 길어도 토큰만 뽑히면 보낸다.
  assert.equal(tokenToSend(`${HOST}?pad=${'x'.repeat(600)}&token=att_abc`), 'att_abc');
});
