import type { IntegrationStatus } from "@/lib/org-integration-rules";
import type { Beds24IntegrationPurpose } from "@/lib/beds24/integration-rules";

/**
 * Beds24 연결 저장소 모양(PMS 0-C-1). 어댑터는 이 모양만 안다 — 실제 구현은 integration-store.ts(service 클라이언트),
 * 테스트는 메모리 흉내. 비밀값은 writeRefreshToken · readRefreshToken 으로만 오가고, 기록(Record)에는 없다.
 */

export type Beds24IntegrationMethod = "invite_code" | "partner";

/** organization_integrations.metadata 중 Beds24 가 쓰는 칸 — 비밀 없음. */
export type Beds24IntegrationMetadata = {
  property_ids?: string[];
  visible_property_count?: number;
  total_property_count?: number | null;
  room_count?: number;
  partial_view?: boolean;
  partial_view_acknowledged?: boolean;
  only_property_id?: string | null;
  /** 숙소 목록 쪽 상한(MAX_PROPERTY_PAGES)에 걸려 끝까지 못 셌다 — visible_property_count 는 「적어도」 값. */
  truncated?: boolean;
  /** 다시 연결(같은 계정 · 비밀만 교체)한 때 · 사람. 사람 id 는 비밀 아님. */
  last_reconnected_at?: string;
  last_reconnected_by?: string | null;
  /** 판단 안 되는 refresh 거절(refresh_rejected_unknown)이 연속 몇 번인가 — 성공하면 0. 3번째에 운영 경보 한 번. */
  refresh_rejected_unknown_streak?: number;
  /** 연결 때 본 숙소 중 마지막 보정에서 토큰이 못 본 것(PMS 0-C-2b-2 ⑦) · 그 확인 시각. 다시 보이면 빠진다. */
  missing_property_ids?: string[];
  property_ids_checked_at?: string;
  [key: string]: unknown;
};

export type Beds24IntegrationRecord = {
  id: string;
  organizationId: string;
  purpose: Beds24IntegrationPurpose;
  method: Beds24IntegrationMethod;
  status: IntegrationStatus;
  externalAccountId: string | null;
  scopes: string[];
  metadata: Beds24IntegrationMetadata;
  lastErrorCode: string | null;
};

export type Beds24IntegrationInsert = Omit<Beds24IntegrationRecord, "status" | "lastErrorCode"> & {
  createdBy: string | null;
};

export type Beds24InsertResult = { ok: true } | { ok: false; reason: "already_connected" | "other_org" };

export type Beds24RefreshFailure = {
  code: string;
  status?: Extract<IntegrationStatus, "needs_reconnect" | "error">;
  /** 주면 metadata 를 이 값으로 바꾼다(읽은 metadata + 바꿀 칸 — 반드시 guard 와 같이 쓴다). */
  metadata?: Beds24IntegrationMetadata;
};

/**
 * 조건부 update(2026-12-02 재검토 1번) — refresh 시작 때 읽은 값과 지금 줄이 같을 때만 쓴다.
 * status 가 같고, metadata 의 각 칸(`metadata->>칸` 글자 값, 없으면 null)이 같아야 한다.
 * 다시 연결은 status=connected · last_reconnected_at 을 새로 쓰므로, 그 사이 다시 연결이 끼면 0줄 → no_match.
 */
export type Beds24RowGuard = {
  status: IntegrationStatus;
  metadata: Record<string, string | null>;
};

/** applied = 썼음 · no_match = 조건이 안 맞아 0줄(다른 쓰기가 끼어듦) · failed = DB 오류(로그에 코드만). */
export type Beds24MarkResult = "applied" | "no_match" | "failed";

/** 다시 연결 성공 — 같은 줄을 connected 로, 마지막 오류를 비우고, 범위 · metadata(누가 · 언제 다시 연결했나 포함)를 바꾼다. */
export type Beds24ReconnectPatch = { scopes: string[]; metadata: Beds24IntegrationMetadata };

export interface Beds24IntegrationStore {
  /** 끊긴 줄 빼고 이 회사의 Beds24 연결. */
  listActive(organizationId: string): Promise<Beds24IntegrationRecord[]>;
  /** 회사 id 로도 거른다 — 다른 회사 연결 id 는 null(2026-12-02 검토 B10). */
  getById(organizationId: string, id: string): Promise<Beds24IntegrationRecord | null>;
  /** 같은 Beds24 계정을 다른 회사가 살아 있는 연결로 쓰는가(어느 회사인지는 돌려주지 않는다). */
  isAccountActiveInOtherOrg(organizationId: string, externalAccountId: string): Promise<boolean>;
  /** 유니크 · 다른 회사 가드에 걸리면 reason 으로 돌려준다(그 밖의 오류는 throw). */
  insertConnection(row: Beds24IntegrationInsert): Promise<Beds24InsertResult>;
  deleteConnection(organizationId: string, id: string): Promise<void>;
  /** actorUserId = 누가 넣었나(organization_secret_refs.updated_by). 시스템(토큰 새로 받기)이면 null. */
  writeRefreshToken(
    organizationId: string,
    purpose: Beds24IntegrationPurpose,
    token: string,
    actorUserId: string | null,
  ): Promise<void>;
  readRefreshToken(organizationId: string, purpose: Beds24IntegrationPurpose): Promise<string | null>;
  /** 끊기 — 이 용도의 refresh token 비밀값을 지운다(없으면 그대로). 실패하면 throw. */
  deleteRefreshToken(organizationId: string, purpose: Beds24IntegrationPurpose): Promise<void>;
  /** 회사 웹훅 비밀(`beds24.webhook_secret`, 회사당 하나 · 0-C-2a) — 새로 만들기 · 바꾸기. 실패하면 throw. */
  writeWebhookSecret(organizationId: string, secret: string, actorUserId: string | null): Promise<void>;
  /** 끊기 — 회사의 마지막 연결을 끊을 때 웹훅 비밀을 지운다(없으면 그대로). 실패하면 throw. */
  deleteWebhookSecret(organizationId: string): Promise<void>;
  /** 끊기 — 줄 상태를 disconnected 로(이미 끊긴 줄은 그대로 · false). 실패하면 throw. */
  markDisconnected(organizationId: string, id: string): Promise<boolean>;
  /** 마지막 성공 시각 · 오류 비움(상태는 바꾸지 않음). metadata 를 주면 그것도. guard 가 있으면 조건부. */
  markRefreshSuccess(
    organizationId: string,
    id: string,
    options?: { guard?: Beds24RowGuard; metadata?: Beds24IntegrationMetadata },
  ): Promise<Beds24MarkResult>;
  markRefreshFailure(
    organizationId: string,
    id: string,
    failure: Beds24RefreshFailure,
    guard?: Beds24RowGuard,
  ): Promise<Beds24MarkResult>;
  /**
   * 그 회사의 7일 넘은 대기 가격 · 최소숙박 작업을 `failed` · `stale:reconnected` 로(PMS 0-C-2b-2 세 번째 수정) — 예약 연결을
   * 다시 연결해 줄이 connected 가 되기 전에 부른다. 끝낸 수. 실패하면 throw(부르는 쪽은 기록만 — 보내는 순간에도 나이를 본다).
   */
  expireStalePriceJobs(organizationId: string): Promise<number>;
  /** 다시 연결 성공 표시(끊긴 줄은 건드리지 않음). 실패하면 throw. */
  markReconnected(organizationId: string, id: string, patch: Beds24ReconnectPatch): Promise<void>;
  readGuestMessagesFallback(organizationId: string): Promise<boolean>;
  /**
   * 다시 연결 잠금(PMS 0-C-2b-2) — 연결 하나에 다시 연결은 한 번에 하나만. 잡으면 true, 남이 들고 있으면 false, 확인 못 하면 throw.
   * 잠금 줄 이름 `beds24_reconnect:<연결 id>`(beds24_try_integration_lock). 연결 줄이 지워지면 같이 지워진다.
   */
  tryReconnectLock(integrationId: string, lockId: string): Promise<boolean>;
  /** 내 잠금일 때만 푼다(lockId 비교). 실패는 삼킨다 — TTL 이 지나면 저절로 풀린다. */
  releaseReconnectLock(integrationId: string, lockId: string): Promise<void>;
  /**
   * refresh 잠금(PMS 0-C-2b-2 수정 F) — 프로세스 사이에서도 연결 하나의 refresh 는 한 번에 하나만. 이름 `beds24_refresh:<연결 id>`,
   * 다시 연결 잠금과 같은 함수(beds24_try_integration_lock). 잡으면 true, 남이 들고 있으면 false, 확인 못 하면 throw.
   */
  tryRefreshLock(integrationId: string, lockId: string): Promise<boolean>;
  releaseRefreshLock(integrationId: string, lockId: string): Promise<void>;
}
