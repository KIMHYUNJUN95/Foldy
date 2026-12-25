// 로그인 화면의 판단 — 이메일 형식 · 제목 인사말 · 링크 · 뒤로. 순수 함수(그리기는 login/).
import { withQuery } from './urls';

export type LoginStep = 'entry' | 'password';

/** 브라우저의 `type="email"` 이 쓰는 규칙(WHATWG)과 같다 — 웹 로그인 화면과 같은 주소를 받는다. */
const EMAIL_RE =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

/**
 * 이메일 칸의 문제. 첫 단계는 형식만 본다 — 계정이 있는지는 서버에 묻지도, 알려 주지도 않는다.
 * 첫 단계에서 비워 두면 웹처럼 다음 화면에서 적는다(`required` 가 아님).
 */
export function emailProblem(value: string, required: boolean): 'missing' | 'format' | null {
  const email = value.trim();
  if (!email) return required ? 'missing' : null;
  return EMAIL_RE.test(email) ? null : 'format';
}

export type GreetingPools = { always: readonly string[]; morning: readonly string[]; day: readonly string[]; evening: readonly string[] };

/** 도쿄 시(0~23). 서머타임이 없어 9시간만 더한다. */
export function tokyoHour(now: number): number {
  return new Date(now + 9 * 3_600_000).getUTCHours();
}

/** 시간대에 맞는 인사말 하나. `roll` 은 0~1 난수, `last` 는 직전 문구(뺀다). 웹 `greetingPools('login')` 과 같은 묶음. */
export function chooseGreeting(pools: GreetingPools, hour: number, last: string | null, roll: number): string {
  const timed = hour >= 5 && hour < 11 ? pools.morning : hour >= 11 && hour < 17 ? pools.day : pools.evening;
  const choices = [...timed, ...pools.always].filter((text) => text !== last);
  return choices[Math.min(choices.length - 1, Math.floor(roll * choices.length))];
}

/** 줄이 바뀌어도 되는 덩어리 — 띄어쓰기 뒤, 일본어 문장 부호 뒤. */
export function greetingChunks(text: string): string[] {
  return text.match(/[^\s、。！？]*(?:[、。！？]+\s*|\s+|$)/g)?.filter(Boolean) ?? [];
}

/** 앱 밖(브라우저)에서 여는 웹 화면. */
export function loginLinks(origin: string, lang: string) {
  const page = (path: string) => withQuery(`${origin}${path}`, { lang });
  const mode = (name: string) => withQuery(`${origin}/auth/login`, { view: 'email', mode: name, lang });
  return { terms: page('/legal/terms'), privacy: page('/legal/privacy'), support: page('/support'), reset: mode('reset'), signup: mode('signup') };
}

/** Android 뒤로 — 맨 위에 있는 것부터 하나씩 닫는다. */
export function loginBack(state: {
  /** 서버가 확인하는 중. */
  locked: boolean;
  sheet: boolean;
  /** 막힘 · 점검 안내를 보고 있다. */
  notice: boolean;
  step: LoginStep;
}): 'ignore' | 'close-sheet' | 'form' | 'entry' | 'exit' {
  if (state.locked) return 'ignore';
  if (state.sheet) return 'close-sheet';
  if (state.notice) return 'form';
  return state.step === 'password' ? 'entry' : 'exit';
}
