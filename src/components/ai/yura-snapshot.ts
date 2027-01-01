"use client";

/**
 * 떠 있는 유라 · 「유라에게 묻기」 입구가 읽는 서버 한 장 — 문서(창) 하나에 하나. 화면 전환으로 셸이 다시 그려져도 다시 묻지 않게 모듈에 둔다.
 * 창이 보일 때만 `YURA_MOTION.pollMs` 마다 다시 읽고(유라가 보이는 사람만 — `yuraSnapshotPolls`), 창으로 돌아오면 오래됐으면 바로 읽는다.
 */

import { useEffect, useSyncExternalStore } from "react";
import { endYuraChat } from "@/components/ai/yura-chat/yura-chat-owner";
import { YURA_MOTION } from "@/components/ai/yura-motion";
import { readYuraSnapshotOutcome, settleYuraSnapshotRead, yuraChatShouldEnd, yuraSnapshotPolls, type YuraSnapshot } from "@/components/ai/yura-float-model";

/** `retry` = 마지막 조회가 실패했다(들고 있는 값은 그 전에 받은 것이거나 숨김) — 제대로 받을 때까지 주기로 다시 읽는다. */
type Entry = { owner: string; value: YuraSnapshot; at: number; retry: boolean } | null;

let entry: Entry = null;
let inFlight: { owner: string; promise: Promise<void> } | null = null;
/** 다른 사람 요청이 도는 중에 사람이 바뀌면 — 끝나는 대로 이 사람 것을 바로 다시 묻는다. */
let queuedOwner: string | null = null;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((fn) => fn());
}

async function fetchSnapshot(): Promise<{ answered: boolean; value: YuraSnapshot }> {
  const res = await fetch("/api/yura/snapshot", { cache: "no-store", credentials: "same-origin" });
  return readYuraSnapshotOutcome(res);
}

function load(owner: string): Promise<void> {
  if (inFlight) {
    // A→B→A 처럼 돌던 사람으로 돌아오면 줄 세운 것을 지운다.
    queuedOwner = inFlight.owner !== owner ? owner : null;
    return inFlight.promise;
  }
  const promise = fetchSnapshot()
    .then((outcome) => {
      const previous = entry?.owner === owner ? entry.value : null;
      // 조회 실패(503 · 로그인 HTML · 깨진 응답)는 마지막 좋은 한 장을 덮지 않는다 — 다음 주기에 다시 읽는다.
      entry = { owner, ...settleYuraSnapshotRead(previous, outcome), at: Date.now() };
      // 서버가 제대로 답한 숨김(AI 끔 · 회사에서 빠짐) — 물을 수도 없게 됐으니 채팅을 닫고 흐르던 답을 끊는다(다시 켜도 저절로 안 열린다).
      if (yuraChatShouldEnd(outcome.answered, outcome.value)) endYuraChat();
      emit();
    })
    .catch(() => {
      // 네트워크가 끊기면 지난 한 장 그대로(처음이면 안 보임) — 다음 주기에 다시 읽는다. 값이 그대로라 알리지 않는다.
      if (entry?.owner === owner) entry = { ...entry, retry: true };
    })
    .finally(() => {
      inFlight = null;
      const next = queuedOwner;
      queuedOwner = null;
      if (next && next !== owner) void load(next);
    });
  inFlight = { owner, promise };
  return promise;
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/**
 * `owner` = 사람 · 회사 — 바뀌면 지난 사람의 한 장은 쓰지 않는다.
 * `enabled` = 맨 위 창인가(칸 안에서는 묻지 않는다). 스태프도 묻는다 — 「유라에게 묻기」 입구(`chat`)는 권한과 따로라서(Y4b).
 * 실제 판정은 서버 한 장의 `visible`(떠 있는 유라) · `chat`(묻기 입구).
 */
export function useYuraSnapshot(owner: string, enabled: boolean): YuraSnapshot | null {
  const current = useSyncExternalStore(
    subscribe,
    () => entry,
    () => null,
  );
  useEffect(() => {
    if (!enabled) return;
    const refresh = (force: boolean) => {
      if (document.visibilityState !== "visible") return;
      const stale = !entry || entry.owner !== owner || Date.now() - entry.at > YURA_MOTION.staleMs;
      if (force || stale) void load(owner);
    };
    refresh(false);
    // 주기 읽기는 유라가 보이는 사람만(기다리는 손님 숫자). 채팅 줄만 필요한 스태프 · AI 가 꺼진 회사는 첫 읽기 + 창 복귀 때만.
    // 마지막 조회가 실패했으면 제대로 받을 때까지 누구든 계속 읽는다.
    const timer = window.setInterval(() => {
      const mine = entry?.owner === owner ? entry : null;
      if (yuraSnapshotPolls(mine?.value ?? null, mine?.retry)) refresh(true);
    }, YURA_MOTION.pollMs);
    const onReturn = () => refresh(false);
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
    };
  }, [owner, enabled]);
  if (!enabled || !current || current.owner !== owner) return null;
  return current.value;
}

/**
 * 들고 있는 한 장이 서버가 제대로 답한 것인가 — 아직 못 받았거나 마지막 조회가 실패했으면(`retry`) 거짓.
 * 직원 앱 동반 화면이 「안 보임」을 확정된 뒤에만 알리려고 본다(`staffYuraState`).
 */
export function useYuraSnapshotSettled(owner: string, enabled: boolean): boolean {
  return useSyncExternalStore(
    subscribe,
    () => enabled && entry?.owner === owner && !entry.retry,
    () => false,
  );
}

/**
 * 읽기만(묻지 않음) — 셸 메뉴 줄(「유라에게 묻기」 = `chat` · 「유라 다시 보이기」 = `visible`)이 진입(`YuraFloat`)이 이미 묻고 있는 한 장을 같이 볼 때.
 * 한 장 전체가 아니라 불리언 하나만 돌려준다 — 다시 읽을 때마다 새 한 장이 와도 값이 같으면 셸이 다시 그려지지 않는다.
 */
export function useYuraSnapshotFlag(owner: string, enabled: boolean, flag: "chat" | "visible"): boolean {
  return useSyncExternalStore(
    subscribe,
    () => enabled && entry?.owner === owner && entry.value[flag],
    () => false,
  );
}
