// 삭제는 아직 네이티브에 없다 — 웹 목록(그 종류 탭)의 줄에 있는 삭제 단추로 잇는다.
// 누르면 어디로 가는지 먼저 알리고(공용 확인 창 ui/confirm), 사람이 고른 뒤에만 웹 화면을 연다.
import { useCallback } from 'react';

import { REQUESTS_HREF, type RequestRef } from '../core/requests';
import type { Copy } from '../i18n/copy';
import { useConfirm } from '../ui/confirm';

/** 웹 목록의 종류 탭 이름(`type`). */
const WEB_TYPE: Record<RequestRef['kind'], string> = { maintenance: 'maintenance', 'lost-found': 'lost-found', orders: 'order' };

export const requestDeleteHref = (kind: RequestRef['kind']): string => `${REQUESTS_HREF}?type=${WEB_TYPE[kind]}&app=web`;

/** 「삭제는 웹 화면에서」를 알리고, 「웹에서 열기」를 고르면 그 종류의 웹 목록을 연다. */
export function useWebDelete(t: Copy, onOpenHref: (href: string) => void): (kind: RequestRef['kind']) => void {
  const confirm = useConfirm('requests');
  return useCallback(
    (kind) => {
      void confirm({ title: t.requestsDeleteWebTitle, body: t.requestsDeleteWebBody, confirmLabel: t.requestsOpenWeb, cancelLabel: t.requestsCancel }).then((yes) => {
        if (yes) onOpenHref(requestDeleteHref(kind));
      });
    },
    [confirm, t, onOpenHref],
  );
}
