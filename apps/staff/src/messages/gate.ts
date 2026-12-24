// 문지기 — 「세션은 준비됐는데 메시지 스토어는 비어 있다」가 남지 않게 한다. 순수 로직.
//
// 세션 흐름은 회사 바꾸기를 서버에 묻기 **전에** 스토어를 비운다(옛 회사 구독을 먼저 끊으려고). 그런데 그 바꾸기가
// 거절되거나 응답을 잃어 같은 회사로 돌아오면, 또는 401 뒤 조용한 확인이 연결 문제로 끝나면 세션은 그대로 준비 상태다.
// 그때마다(세션이 바뀔 때 · 조용한 확인이 끝났을 때 · 화면이 보이기 시작할 때) 한곳에서 다시 들어가게 한다.
import type { SessionState } from '../core/session';

import type { MessagesStore } from './store';

/** 지금 메시지를 읽어도 되는 회사 — 준비 상태이고 회사 바꾸는 중 · 끝내는 중(로그아웃을 기다리는 동안)이 아닐 때만. */
type GateSession = Pick<SessionState, 'phase' | 'switching' | 'ending'>;

export function sessionOrganization(state: GateSession): string | null {
  return state.phase.kind === 'ready' && !state.switching && !state.ending ? state.phase.me.organization.id : null;
}

export function createMessagesGate(deps: { store: Pick<MessagesStore, 'enter' | 'getState' | 'openThread'>; session: () => GateSession }) {
  let wanted = false;
  return {
    /** 화면이 보인다(또는 링크로 대화를 열려 한다) / 안 보인다. 보이기 시작하면 들어간다 — 막혔던 화면(403)도 이때 다시 묻는다. */
    want(on: boolean) {
      const first = on && !wanted;
      wanted = on;
      if (!first) return;
      const organizationId = sessionOrganization(deps.session());
      if (organizationId) deps.store.enter(organizationId);
    },
    /** 알림 · 링크로 온 대화를 연다 — 같은 문지기를 거친다(회사 바꾸는 중 · 끝내는 중이면 열지 않는다). 열었으면 true. */
    open(threadId: string): boolean {
      const organizationId = sessionOrganization(deps.session());
      if (!organizationId) return false;
      if (deps.store.getState().organizationId !== organizationId) deps.store.enter(organizationId);
      deps.store.openThread(threadId);
      return true;
    },
    /** 세션이 바뀌었거나 조용한 확인이 끝났다 — 스토어가 이 회사 것이 아니면(비워졌으면) 다시 들어간다. */
    sync() {
      if (!wanted) return;
      const organizationId = sessionOrganization(deps.session());
      if (!organizationId || deps.store.getState().organizationId === organizationId) return;
      deps.store.enter(organizationId);
    },
  };
}

export type MessagesGate = ReturnType<typeof createMessagesGate>;
