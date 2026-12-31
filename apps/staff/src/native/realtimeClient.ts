// 실시간 소켓 하나 — supabase-js 를 `messages/realtime.ts` 의 `LiveClient` 모양으로 감싼다. 판단은 하지 않는다.
// 로그인 저장 · 자동 갱신은 끈다(토큰은 vault 가 맡는다). 앱 접근 토큰으로 붙는다 — 토큰은 메모리에만 둔다.
//
// 토큰은 `accessToken` 함수로 준다. supabase-js 는 구독할 때마다 이 함수로 토큰을 다시 묻는데, 함수가 없으면
// 공개 키를 답으로 삼아 붙어 있는 채널에 끼워 넣고, 서버는 그 비공개 채널을 닫는다(소켓을 다시 쓰는 두 번째 구독부터 끊김).
//
// 메시지 · 홈 · 「오늘 내 방」이 소켓과 토큰을 같이 쓴다. 쓰는 곳마다 `lane()` 으로 제 몫을 받고, 토큰은 **마지막 몫이 끝났을 때만** 지운다 —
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

type User = { event: string; onMessage: (payload: unknown) => void; onStatus: (status: LiveStatus) => void };
type Room = { channel: RealtimeChannel | null; status: 'joining' | LiveStatus; users: Set<User> };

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
  // 같은 주제는 supabase-js 가 이미 있는 채널을 돌려준다(`RealtimeClient.channel`). 따로 여닫으면 한쪽이 닫을 때 다른 쪽까지 끊기고,
  // 나중에 붙은 쪽은 상태도 못 받는다. 그래서 주제마다 채널 하나를 두고 쓰는 곳을 세어 신호 · 상태를 모두에게 나눠 준다.
  const rooms = new Map<string, Room>();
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
          const user: User = { event, onMessage, onStatus };
          let room = rooms.get(topic);
          if (!room) rooms.set(topic, (room = { channel: null, status: 'joining', users: new Set() }));
          const mine = room;
          mine.users.add(user);
          if (!mine.channel || mine.status === 'down') {
            // 처음이거나 끊긴 채널이다 — 새로 붙는다. 같이 쓰던 쪽은 끊지 않고 새 채널로 옮겨 간다.
            // 옛 채널은 없애는 자리에서 바로 CLOSED 를 낸다 — 먼저 손을 떼어 그 상태가 「끊김」으로 퍼지지 않게 한다.
            const old = mine.channel;
            mine.channel = null;
            mine.status = 'joining';
            if (old) void supabase.removeChannel(old);
            const channel = supabase.channel(topic, { config: { private: true } }).on('broadcast', { event: '*' }, (message: { event?: string; payload?: unknown }) => {
              if (mine.channel !== channel) return;
              for (const each of [...mine.users]) if (message.event === undefined || message.event === each.event) each.onMessage(message.payload ?? message);
            });
            mine.channel = channel;
            channel.subscribe((status) => {
              // 바꿔 끼운 옛 채널 · 다 나간 채널이 늦게 내는 상태는 버린다.
              if (mine.channel !== channel) return;
              mine.status = status === 'SUBSCRIBED' ? 'subscribed' : 'down';
              for (const each of [...mine.users]) each.onStatus(mine.status);
            });
          } else if (mine.status === 'subscribed') {
            // 이미 붙은 채널에 나중에 들어왔다 — 「붙음」을 따로 알려 준다(놓친 변화를 따라잡게).
            void Promise.resolve().then(() => {
              if (mine.users.has(user) && mine.status === 'subscribed') onStatus('subscribed');
            });
          }
          return {
            close() {
              if (!mine.users.delete(user) || mine.users.size > 0) return;
              // 마지막으로 쓰던 곳이 나갔다 — 이때만 채널을 닫는다.
              const channel = mine.channel;
              mine.channel = null;
              if (rooms.get(topic) === mine) rooms.delete(topic);
              if (channel) void supabase.removeChannel(channel);
            },
          };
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
