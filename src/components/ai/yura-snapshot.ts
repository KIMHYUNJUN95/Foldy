"use client";

/**
 * 떠 있는 유라가 읽는 서버 한 장 — 문서(창) 하나에 하나. 화면 전환으로 셸이 다시 그려져도 다시 묻지 않게 모듈에 둔다.
 * 보일 때만 `YURA_MOTION.pollMs` 마다 다시 읽고, 창으로 돌아오면 오래됐으면 바로 읽는다.
 */

import { useEffect, useSyncExternalStore } from "react";
import { endYuraChat } from "@/components/ai/yura-chat/yura-chat-owner";
import { YURA_MOTION } from "@/components/ai/yura-motion";
import { keepYuraSnapshotWhileHeld, readYuraSnapshotOutcome, type YuraSnapshot } from "@/components/ai/yura-float-model";

type Entry = { owner: string; value: YuraSnapshot; at: number } | null;

let entry: Entry = null;
let inFlight: { owner: string; promise: Promise<void> } | null = null;
/** 다른 사람 요청이 도는 중에 사람이 바뀌면 — 끝나는 대로 이 사람 것을 바로 다시 묻는다. */
let queuedOwner: string | null = null;
/** 「유라에게 묻기」가 열려 있는 사람 — 그동안은 조회 실패로 온 숨김 한 장이 보이는 한 장을 덮지 않는다(`keepYuraSnapshotWhileHeld`). */
let heldOwner: string | null = null;
const listeners = new Set<() => void>();

/** 채팅이 열리면 그 사람(`owner`)으로, 닫히면 `null` 로 부른다. */
export function holdYuraSnapshot(owner: string | null) {
  heldOwner = owner;
}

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
    .then(({ answered, value }) => {
      const previous = entry?.owner === owner ? entry.value : null;
      entry = { owner, value: keepYuraSnapshotWhileHeld(previous, value, heldOwner === owner, answered), at: Date.now() };
      // 서버가 제대로 답한 숨김(AI 끔 · 권한 회수) — 층이 내려가니 채팅도 닫고 흐르던 답을 끊는다(다시 켜도 저절로 안 열린다).
      if (answered && !value.visible) endYuraChat();
      emit();
    })
    .catch(() => {
      /* 네트워크가 끊기면 지난 한 장 그대로(처음이면 안 보임) — 응답이 이상하면 위에서 숨김 한 장 */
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
 * `enabled` = 셸이 세션으로 먼저 거르는 값(스태프는 서버에 묻지도 않는다). 실제 판정은 서버 한 장의 `visible`.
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
    const timer = window.setInterval(() => refresh(true), YURA_MOTION.pollMs);
    const onVisible = () => refresh(false);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [owner, enabled]);
  if (!enabled || !current || current.owner !== owner) return null;
  return current.value;
}

/** 읽기만(묻지 않음) — 셸 메뉴의 「유라 다시 보이기」처럼 진입(`YuraFloat`)이 이미 묻고 있는 한 장을 같이 볼 때. */
export function useYuraSnapshotPeek(owner: string, enabled: boolean): YuraSnapshot | null {
  const current = useSyncExternalStore(
    subscribe,
    () => entry,
    () => null,
  );
  if (!enabled || !current || current.owner !== owner) return null;
  return current.value;
}
