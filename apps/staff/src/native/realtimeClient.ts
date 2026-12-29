// 실시간 소켓 하나 — supabase-js 를 `messages/realtime.ts` 의 `LiveClient` 모양으로 감싼다. 판단은 하지 않는다.
// 로그인 저장 · 자동 갱신은 끈다(토큰은 vault 가 맡는다). 앱 접근 토큰으로 붙는다 — 토큰은 메모리에만 둔다.
//
// 토큰은 `accessToken` 함수로 준다. supabase-js 는 구독할 때마다 이 함수로 토큰을 다시 묻는데, 함수가 없으면
// 공개 키를 답으로 삼아 붙어 있는 채널에 끼워 넣고, 서버는 그 비공개 채널을 닫는다(소켓을 다시 쓰는 두 번째 구독부터 끊김).
//
// 메시지 · 홈이 소켓과 토큰을 같이 쓴다. 쓰는 곳마다 `lane()` 으로 제 몫을 받고, 토큰은 **마지막 몫이 끝났을 때만** 지운다 —
// 전에는 메시지 구독이 끝나면 토큰이 지워져, 같이 쓰던 구독이 다음 확인 때 끊길 수 있었다.
import { createClient, type RealtimeChannel } from '@supabase/supabase-js';

import type { AppConfig } from '../core/config';
import type { AppHomeLive } from '../core/contract';
import type { LiveClient, LiveStatus } from '../messages/realtime';

type Made = Pick<ReturnType<typeof createClient>, 'channel' | 'removeChannel'> & { realtime: { setAuth(): Promise<void> } };
type Make = (url: string, key: string, options: Parameters<typeof createClient>[2]) => Made;

export type RealtimeLane = LiveClient & {
  /** 표 변경 구독(RLS 가 볼 수 있는 행만). 행 내용은 넘기지 않는다 — 바뀌었다는 것만 알린다. */
  openTables(tables: AppHomeLive['tables'], onChange: () => void, onStatus: (status: LiveStatus) => void): { close(): void };
};

export function createRealtimeHub(config: AppConfig, make: Make = createClient): { lane(): RealtimeLane } {
  let client: Made | null = null;
  let token: string | null = null;
  let channels = 0;
  /** 토큰을 넣고 아직 끝내지 않은 몫. */
  const holders = new Set<object>();
  const ensure = () => {
    client ??= make(config.supabaseUrl, config.supabaseKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      accessToken: async () => token,
    });
    return client;
  };
  const join = (supabase: Made, channel: RealtimeChannel, onStatus: (status: LiveStatus) => void) => {
    channel.subscribe((status) => onStatus(status === 'SUBSCRIBED' ? 'subscribed' : 'down'));
    return {
      close() {
        void supabase.removeChannel(channel);
      },
    };
  };
  return {
    lane() {
      const me = {};
      return {
        async setAuth(next) {
          holders.add(me);
          token = next;
          await ensure().realtime.setAuth();
        },
        open(topic, event, onMessage, onStatus) {
          const supabase = ensure();
          const channel = supabase
            .channel(topic, { config: { private: true } })
            .on('broadcast', { event }, (message: { payload?: unknown }) => onMessage(message.payload ?? message));
          return join(supabase, channel, onStatus);
        },
        openTables(tables, onChange, onStatus) {
          const supabase = ensure();
          // 같은 이름이면 supabase-js 가 닫는 중인 채널을 돌려줄 수 있다 — 열 때마다 새 이름.
          let channel = supabase.channel(`staff-tables:${(channels += 1)}`);
          for (const { table, filter } of tables) channel = channel.on('postgres_changes', { event: '*', schema: 'public', table, filter }, () => onChange());
          return join(supabase, channel, onStatus);
        },
        // 구독을 끊을 때(`LiveManager.stop`) 부른다 — 붙기 전에 끊겨도 토큰이 메모리에 남지 않는다. 다시 붙을 때 `setAuth` 가 새로 넣는다.
        forget() {
          holders.delete(me);
          if (holders.size === 0) token = null;
        },
      };
    },
  };
}
