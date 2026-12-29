// 홈의 실시간 — 서버가 `/home` 에 실어 준 `live` 그대로 구독한다: private broadcast 하나와 표 변경 몇 개. 순수 로직.
// 신호는 「다시 읽어라」일 뿐이다. 내용은 그리지도 남기지도 않는다. 붙기 · 토큰 갱신 · 다시 붙기는 메시지와 같은 `LiveManager` 가 한다.
import type { AppHomeLive } from '../core/contract';
import type { LiveClient, LiveManager } from '../messages/realtime';

type Tables = AppHomeLive['tables'];

/** 서버가 준 구독이 모두 이 회사 것일 때만 그대로, 하나라도 다르면 null(구독하지 않는다). 막는 것은 서버 RLS 이고 이것은 한 겹 더다. */
export function liveOfOrganization(live: AppHomeLive | null, organizationId: string): AppHomeLive | null {
  if (!live?.broadcast.topic.endsWith(`:${organizationId}`)) return null;
  return live.tables.every(({ filter }) => filter === `organization_id=eq.${organizationId}`) ? live : null;
}

/** 모르는 종류의 신호는 버린다. 종류가 없는 신호는 받는다(계약). */
export function signalMatters(payload: unknown, kinds: readonly string[]): boolean {
  const kind = typeof payload === 'object' && payload !== null ? (payload as { kind?: unknown }).kind : undefined;
  return typeof kind !== 'string' || !kind || kinds.includes(kind);
}

/** 표 변경을 `LiveManager` 가 아는 모양으로 — 토픽 자리에 표 목록을 글자로 싣는다(같은 목록이면 다시 붙지 않는다). */
export function tablesClient(lane: LiveClient & { openTables(tables: Tables, onChange: () => void, onStatus: Parameters<LiveClient['open']>[3]): { close(): void } }): LiveClient {
  return {
    setAuth: (token) => lane.setAuth(token),
    open: (topic, _event, onMessage, onStatus) => lane.openTables(JSON.parse(topic) as Tables, () => onMessage(null), onStatus),
    forget: () => lane.forget(),
  };
}

export type HomeLive = {
  /** `onChange` — 볼 만한 신호가 왔거나 (다시) 붙었다. 붙을 때마다 부른다: 읽은 뒤 붙기까지의 틈을 메운다. */
  start(live: AppHomeLive, onChange: () => void): void;
  stop(): void;
  tokenChanged(): void;
  paused(): void;
  resumed(): void;
};

export function createHomeLive(deps: { broadcast: LiveManager; tables: LiveManager }): HomeLive {
  const both = [deps.broadcast, deps.tables];
  let kinds: readonly string[] = [];
  return {
    start(live, onChange) {
      kinds = live.broadcast.kinds;
      deps.broadcast.start(live.broadcast, { onSignal: (payload) => signalMatters(payload, kinds) && onChange(), onCatchUp: onChange });
      if (live.tables.length > 0) deps.tables.start({ topic: JSON.stringify(live.tables), event: '*' }, { onSignal: onChange, onCatchUp: onChange });
      else deps.tables.stop();
    },
    stop: () => both.forEach((manager) => manager.stop()),
    tokenChanged: () => both.forEach((manager) => manager.tokenChanged()),
    paused: () => both.forEach((manager) => manager.paused()),
    resumed: () => both.forEach((manager) => manager.resumed()),
  };
}
