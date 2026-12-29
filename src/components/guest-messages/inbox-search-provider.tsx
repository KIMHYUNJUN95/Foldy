"use client";

import { createContext, use, type ReactNode } from "react";
import type { InboxChannelFilter } from "@/lib/guest-messages/inbox-model";
import { useInboxSearch } from "@/components/guest-messages/use-inbox-search";

type InboxSearch = ReturnType<typeof useInboxSearch>;

const InboxSearchContext = createContext<InboxSearch | null>(null);

/**
 * 손님 메시지 검색 자리(47 §5-10) — 페이지가 목록(`MobileInbox` · `MessagesConsole`)을 상태 탭 `key` 로 다시 그리므로,
 * 검색(러너 · 결과)은 그 바깥에서 산다. 상태 탭을 바꿔도 다시 묻지 않고, 탭을 바꾸기 직전 시작한 줄 다시 읽기의 답도 결과에 들어온다.
 * 건물 · 채널이 바뀌면 검색 결과도 바뀌어야 하므로 페이지가 이 자리를 `building|channel` key 로 새로 만든다(주소 `q` 로 다시 찾음).
 * `initialQuery` 는 서버가 본 `q` — 뒤로 와서 다시 마운트될 때는 훅이 주소의 `q` 를 처음 한 번 읽는다(검색어 유지).
 * `listPath` · `organizationId` · `userId` 는 서버가 세션에서 넘긴다 — 주소가 이 목록 화면인지 가르고, 떠날 때 들어 둔 결과를
 * 다른 회사 · 다른 사용자에게 쓰지 않게 한다(`use-inbox-search.ts` 의 `kept`).
 */
export function InboxSearchProvider({
  building,
  channel,
  initialQuery,
  listPath,
  organizationId,
  userId,
  children,
}: {
  building: string | null;
  channel: InboxChannelFilter;
  initialQuery: string;
  /** 이 목록 화면의 경로(`/mobile/messages` · `/admin/messages`). */
  listPath: string;
  organizationId: string;
  userId: string;
  children: ReactNode;
}) {
  const search = useInboxSearch({ building, channel }, initialQuery, { listPath, organizationId, userId });
  return <InboxSearchContext value={search}>{children}</InboxSearchContext>;
}

export function useInboxSearchContext(): InboxSearch {
  const search = use(InboxSearchContext);
  if (!search) throw new Error("useInboxSearchContext: must be used inside InboxSearchProvider");
  return search;
}
