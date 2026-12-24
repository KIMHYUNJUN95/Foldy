// 실시간 소켓 — supabase-js 를 `messages/realtime.ts` 의 `LiveClient` 모양으로 감싼다. 판단은 하지 않는다.
// 로그인 저장 · 자동 갱신은 끈다(토큰은 vault 가 맡는다). 비공개 채널에 앱 접근 토큰으로 붙는다 — 토큰은 메모리에만 둔다.
//
// 토큰은 `accessToken` 함수로 준다. supabase-js 는 구독할 때마다 이 함수로 토큰을 다시 묻는데, 함수가 없으면
// 공개 키를 답으로 삼아 붙어 있는 채널에 끼워 넣고, 서버는 그 비공개 채널을 닫는다(소켓을 다시 쓰는 두 번째 구독부터 끊김).
import { createClient, type RealtimeChannel } from '@supabase/supabase-js';

import type { AppConfig } from '../core/config';
import type { LiveClient } from '../messages/realtime';

type Made = Pick<ReturnType<typeof createClient>, 'channel' | 'removeChannel'> & { realtime: { setAuth(): Promise<void> } };
type Make = (url: string, key: string, options: Parameters<typeof createClient>[2]) => Made;

export function createRealtimeClient(config: AppConfig, make: Make = createClient): LiveClient {
  let client: Made | null = null;
  let token: string | null = null;
  const ensure = () => {
    client ??= make(config.supabaseUrl, config.supabaseKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      accessToken: async () => token,
    });
    return client;
  };
  return {
    async setAuth(next) {
      token = next;
      await ensure().realtime.setAuth();
    },
    open(topic, event, onMessage, onStatus) {
      const supabase = ensure();
      const channel: RealtimeChannel = supabase
        .channel(topic, { config: { private: true } })
        .on('broadcast', { event }, (message: { payload?: unknown }) => onMessage(message.payload ?? message))
        .subscribe((status) => onStatus(status === 'SUBSCRIBED' ? 'subscribed' : 'down'));
      return {
        close() {
          void supabase.removeChannel(channel);
        },
      };
    },
    // 구독을 끊을 때(`LiveManager.stop`) 부른다 — 붙기 전에 끊겨도 토큰이 메모리에 남지 않는다. 다시 붙을 때 `setAuth` 가 새로 넣는다.
    forget() {
      token = null;
    },
  };
}
