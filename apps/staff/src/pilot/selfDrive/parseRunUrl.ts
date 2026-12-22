/**
 * 측정용 실행 주소 해석(순수 함수).
 *   foldy-staff-pilot://run?at=end|old&lines=1|4&n=10&hold=900&busy=1
 * 이 주소로 열었을 때만 측정 모드가 켜진다. 다른 주소 · 잘못된 주소는 null.
 */
export const RUN_SCHEME = 'foldy-staff-pilot';

export type RunConfig = {
  /** end = 맨 아래에서, old = 옛 메시지를 읽는 위치에서 */
  at: 'end' | 'old';
  /** 입력칸에 미리 넣을 줄 수(1 = 비워 둠) */
  lines: number;
  /** 열고 닫기 반복 횟수 */
  n: number;
  /** 열린 · 닫힌 상태를 유지하는 시간(ms). 250 쯤으로 줄이면 「닫히는 중 다시 열기」 */
  holdMs: number;
  /** 도는 동안 React 화면 갱신을 계속 일으킨다 — 갱신과 키보드가 겹칠 때 입력 바가 먼저 튀는지 보는 조건 */
  busy: boolean;
};

export const RUN_DEFAULTS: RunConfig = { at: 'end', lines: 1, n: 10, holdMs: 900, busy: false };

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (raw === undefined || !/^\d+$/.test(raw)) return fallback;
  return Math.min(Math.max(Number.parseInt(raw, 10), min), max);
}

export function parseRunUrl(url: string | null | undefined): RunConfig | null {
  if (!url) return null;
  const prefix = `${RUN_SCHEME}://`;
  if (!url.toLowerCase().startsWith(prefix)) return null;

  const rest = url.slice(prefix.length).split('#')[0];
  const queryStart = rest.indexOf('?');
  const target = (queryStart === -1 ? rest : rest.slice(0, queryStart)).replace(/^\/+|\/+$/g, '');
  if (target !== 'run') return null;

  const params = new Map<string, string>();
  if (queryStart !== -1) {
    for (const pair of rest.slice(queryStart + 1).split('&')) {
      if (!pair) continue;
      const [key, value = ''] = pair.split('=');
      try {
        params.set(decodeURIComponent(key), decodeURIComponent(value));
      } catch {
        // 깨진 인코딩은 그 항목만 버린다.
      }
    }
  }

  return {
    at: params.get('at') === 'old' ? 'old' : RUN_DEFAULTS.at,
    lines: clampInt(params.get('lines'), RUN_DEFAULTS.lines, 1, 6),
    n: clampInt(params.get('n'), RUN_DEFAULTS.n, 1, 50),
    holdMs: clampInt(params.get('hold'), RUN_DEFAULTS.holdMs, 100, 5000),
    busy: params.get('busy') === '1',
  };
}

/** 측정용 초안. 1줄은 빈 입력칸(자리 글자), 2줄 이상은 그만큼 줄바꿈한 글. */
export function buildDraft(lines: number): string {
  if (lines <= 1) return '';
  return Array.from({ length: lines }, (_, index) => `Draft line ${index + 1}`).join('\n');
}
