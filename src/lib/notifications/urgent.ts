/**
 * 급한 알림(사건 · 맡기 · 넘기기)의 화면 쪽 순수 함수 — 단계 N4(2026-12-14). i18n · 서버를 읽지 않아 클라이언트에서도 쓴다.
 *
 * - 사건 = `notification_acks` 줄 하나(문서 24a §2). 알림 payload 에 `incidentKey` · `incidentId` · `step` 이 있으면 급한 알림.
 * - 남은 시간 = 이 단계 시작 시각 + 이 단계 기다리는 분(`notification_step_wait_minutes` 와 같은 규칙) − 지금. 회사 · 사건 값만 쓴다
 *   (고정 분 없음). 다음 단계가 없으면(마지막 단계 · 넘기기 끝) 남은 시간도 없다.
 * - 맡기 상태는 `incidentClaimReducer` 하나가 정한다 — 화면(모바일 시트 · 대시보드 줄 · PC 토스트)이 같이 쓴다.
 *
 * 문서: docs/product/14-notification-design.md 「급한 알림 — 맡기」 · docs/planning/24a-notification-catalog.md §2
 */

/** 서버가 읽어 주는 사건 상태(직렬화 가능한 값만). */
export type IncidentSnapshot = {
  incidentId: string;
  incidentKey: string;
  /** open = 아무도 안 맡음 · taken = 누가 맡음 · closed = 원인이 해결되어 시스템이 닫음(맡은 사람 없음). */
  status: "open" | "taken" | "closed";
  takenByName: string | null;
  takenByMe: boolean;
  takenAt: string | null;
  /** 지금 단계(1 · 2 · 3). */
  step: number;
  /** 다음 단계 — 없으면 null(더 넘기지 않음). */
  nextStep: number | null;
  stepStartedAt: string;
  /** 이 단계에서 기다리는 분 — 넘기기 없는 사건이면 null. */
  waitMinutes: number | null;
  /** 지금 단계에서 이 알림을 받은 사람 수. */
  receivedNow: number;
};

/** SQL `notification_step_wait_minutes` 와 같은 규칙: ② 부터는 final ?? 기본, ① 은 기본. */
export function incidentStepWaitMinutes(
  step: number,
  escalationMinutes: number | null,
  escalationMinutesFinal: number | null,
): number | null {
  if (escalationMinutes == null) return null;
  if (step >= 2) return escalationMinutesFinal ?? escalationMinutes;
  return escalationMinutes;
}

/** 다음 사람에게 넘어갈 때까지 남은 밀리초. 넘어갈 일이 없으면 null, 이미 지났으면 0(곧 넘어감). */
export function incidentRemainingMs(
  snapshot: Pick<IncidentSnapshot, "status" | "nextStep" | "waitMinutes" | "stepStartedAt">,
  nowMs: number,
): number | null {
  if (snapshot.status !== "open" || snapshot.nextStep == null || snapshot.waitMinutes == null) return null;
  const started = Date.parse(snapshot.stepStartedAt);
  if (!Number.isFinite(started)) return null;
  return Math.max(0, started + snapshot.waitMinutes * 60_000 - nowMs);
}

/** 「7:42」 — 분:초(분은 60 을 넘어도 그대로). 1초 아래는 올림해 0:00 이 너무 일찍 보이지 않게. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** 단계 이름 키 — ① 근무 중인 담당자 · ② 담당 권한 전원 · ③ 어드민 단계(24a §2, 역할 이름 없이). */
export type IncidentStepKey = "onShift" | "everyone" | "admins";
export function incidentStepKey(step: number): IncidentStepKey {
  if (step <= 1) return "onShift";
  if (step === 2) return "everyone";
  return "admins";
}

/** 화면에 그릴 모양: 아무도 안 맡음(첫 단계) · 넘어감(② 이상, 아직 안 맡음) · 맡음 · 해결됨. */
export type IncidentPhase = "open" | "escalated" | "taken" | "closed";
export function incidentPhase(snapshot: Pick<IncidentSnapshot, "status" | "step">): IncidentPhase {
  if (snapshot.status === "taken") return "taken";
  if (snapshot.status === "closed") return "closed";
  return snapshot.step >= 2 ? "escalated" : "open";
}

/** payload 에서 사건 열쇠 — 급한 알림이 아니면 null. */
export function incidentRefOf(payload: unknown): { incidentKey: string; incidentId: string } | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const record = payload as Record<string, unknown>;
  if (typeof record.incidentKey !== "string" || !record.incidentKey) return null;
  if (typeof record.incidentId !== "string" || !record.incidentId) return null;
  return { incidentKey: record.incidentKey, incidentId: record.incidentId };
}

// ── 맡기 상태 ────────────────────────────────────────────────────────────────

export type IncidentClaimState = {
  snapshot: IncidentSnapshot | null;
  /**
   * idle = 아무것도 안 함 · pending = 서버 확인 기다림(도는 표시만) · done = 서버가 확인(체크 그리기 + 햅틱) · failed = 실패(버튼 그대로 + 한 줄)
   * · lost = 내가 맡는 중에 다른 사람이 먼저 맡음(「OO님이 먼저 맡았어요」, 문서 14).
   */
  claim: "idle" | "pending" | "done" | "failed" | "lost";
  errorKey: string | null;
};

export type IncidentClaimAction =
  | { type: "sync"; snapshot: IncidentSnapshot | null }
  | { type: "claim_start" }
  | { type: "claim_ok"; myName: string; at: string }
  | { type: "claim_fail"; errorKey: string };

export function initialClaimState(snapshot: IncidentSnapshot | null): IncidentClaimState {
  return { snapshot, claim: "idle", errorKey: null };
}

export function incidentClaimReducer(state: IncidentClaimState, action: IncidentClaimAction): IncidentClaimState {
  switch (action.type) {
    case "sync": {
      // 서버 새 값 — 내가 맡은 직후 서버가 아직 옛 값을 주면(새로 고침이 먼저 끝남) 맡음을 지우지 않는다.
      if (state.claim === "done" && state.snapshot?.status === "taken" && action.snapshot?.status === "open") return state;
      // 맡는 중에 다른 사람이 먼저 맡았다 — 실패 줄 대신 「OO님이 먼저 맡았어요」(lost). 시스템이 닫았으면 그냥 idle.
      const claim: IncidentClaimState["claim"] =
        state.claim === "pending" && action.snapshot?.status !== "open"
          ? action.snapshot?.status === "taken" && !action.snapshot.takenByMe
            ? "lost"
            : "idle"
          : state.claim;
      return { snapshot: action.snapshot, claim, errorKey: claim === state.claim ? state.errorKey : null };
    }
    case "claim_start":
      if (!state.snapshot || state.snapshot.status !== "open" || state.claim === "pending") return state;
      return { ...state, claim: "pending", errorKey: null };
    case "claim_ok":
      if (!state.snapshot) return state;
      return {
        snapshot: { ...state.snapshot, status: "taken", takenByMe: true, takenByName: action.myName, takenAt: action.at },
        claim: "done",
        errorKey: null,
      };
    case "claim_fail":
      return { ...state, claim: "failed", errorKey: action.errorKey };
    default:
      return state;
  }
}

// ── 목록 탭 · 줄 둘째 줄 ─────────────────────────────────────────────────────

/** N4 알림 목록 탭 — 전체 · 긴급 · 따라가는 것(예전 종류 탭 5개 대신, 4차 시안 7). */
export const LIST_TABS = ["all", "urgent", "following"] as const;
export type ListTab = (typeof LIST_TABS)[number];
/** 주소 `?tab=` → 탭. 모르는 값 · 없음은 「전체」(예전 `?filter=unread` 주소도 전체로 열린다). */
export function parseListTab(value: string | null | undefined): ListTab {
  return (LIST_TABS as readonly string[]).includes(value ?? "") ? (value as ListTab) : "all";
}

export function isUrgentView(view: { incidentId?: string | null }): boolean {
  return Boolean(view.incidentId);
}

/** 급한 줄의 둘째 줄 상태 — 사전 키 + 이름. 사건 상태를 못 읽었으면 null(보통 줄처럼). */
export type IncidentRowStatus =
  | { key: "takenByMe" }
  | { key: "takenBy"; name: string }
  | { key: "takenSomeone" }
  | { key: "nobody" }
  | { key: "resolved" };
export function incidentRowStatus(snapshot: IncidentSnapshot | null | undefined): IncidentRowStatus | null {
  if (!snapshot) return null;
  if (snapshot.status === "closed") return { key: "resolved" };
  if (snapshot.status === "taken") {
    if (snapshot.takenByMe) return { key: "takenByMe" };
    // 맡은 사람 이름을 못 읽었어도(탈퇴 · 이름 없음) 「맡음」 — 「처리됨」과 섞지 않는다.
    return snapshot.takenByName ? { key: "takenBy", name: snapshot.takenByName } : { key: "takenSomeone" };
  }
  return { key: "nobody" };
}

/** 지금 맡을 수 있나 — 열린 사건이고 서버 확인을 기다리는 중이 아닐 때만. */
export function canClaim(state: IncidentClaimState): boolean {
  return state.snapshot?.status === "open" && state.claim !== "pending";
}

// ── 시트 「자세히」 · 시각 ───────────────────────────────────────────────────

/** 「자세히 보기」 — 지금 받은 단계 · 다음 · 그다음(③ 이 마지막). */
export function incidentDetailSteps(snapshot: Pick<IncidentSnapshot, "step" | "nextStep">): {
  now: IncidentStepKey;
  next: IncidentStepKey | null;
  after: IncidentStepKey | null;
} {
  const next = snapshot.nextStep;
  return {
    now: incidentStepKey(snapshot.step),
    next: next == null ? null : incidentStepKey(next),
    after: next == null || next >= 3 ? null : incidentStepKey(next + 1),
  };
}

const incidentClocks = new Map<string, Intl.DateTimeFormat>();
/**
 * 「15:42」 — 회사 시간대(`organizations.timezone`, 서버가 `getOrgLocale` 로 읽어 props 로 넘김)로 맡은 시각을 그린다.
 * 시간대 값이 이상하면 빈 글자(시각만 빠지고 줄은 그대로).
 */
export function formatIncidentClock(iso: string | null, timeZone: string): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  let format = incidentClocks.get(timeZone);
  if (!format) {
    try {
      format = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false });
    } catch {
      return "";
    }
    incidentClocks.set(timeZone, format);
  }
  return format.format(new Date(ms));
}

/** 사전 글의 `{name}` 같은 자리를 채운다 — 알림 화면(목록 · 시트 · 대시보드 · PC 토스트)이 같이 쓴다. */
export function fillTemplate(template: string, values: Record<string, string | number>): string {
  return Object.entries(values).reduce((text, [key, value]) => text.split(`{${key}}`).join(String(value)), template);
}
