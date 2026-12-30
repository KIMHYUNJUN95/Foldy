// QR 글에서 근태 토큰을 뽑는 규칙 — 웹 `extractAttendanceToken`(src/lib/attendance-qr.ts)과 같은 결과여야 한다.
// 앱 번들은 계약 폴더 말고는 웹 소스를 읽지 못해 같은 규칙을 여기 둔다. 두 결과가 같은지는 `__tests__/qr.test.ts` 가 견준다. 순수 함수.
import { ATTENDANCE_TOKEN_MAX_LENGTH } from '../../core/contract';

const PREFIX = 'att_';
const looksLikeToken = (value: string) => value.startsWith(PREFIX) && value.length > PREFIX.length;

/** 새 QR(주소)과 옛 인쇄물(토큰만)을 모두 받는다. 근태 QR 이 아니면 null. */
export function extractToken(scanned: string): string | null {
  const value = scanned.trim();
  if (looksLikeToken(value)) return value;
  try {
    const token = new URL(value).searchParams.get('token')?.trim() ?? '';
    return looksLikeToken(token) ? token : null;
  } catch {
    return null;
  }
}

/** 서버에 보낼 값 — 근태 QR 이 아니면 글자 그대로(웹과 같다). 계약이 받지 않는 글은 null, 서버가 `qr` 로 답한다. */
export function tokenToSend(scanned: string): string | null {
  const token = extractToken(scanned) ?? scanned;
  return token.trim() && token.length <= ATTENDANCE_TOKEN_MAX_LENGTH && !token.includes('\0') ? token : null;
}
