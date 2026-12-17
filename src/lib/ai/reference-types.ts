/** 참고 자료 액션(묶음 E2) 결과 모양 — 화면 · 액션 공용. 문구는 화면이 키로 고른다. docs/product/51a §10-13. */

import type { ReferenceLimits, ReferenceStatus, ReferenceUsage } from "@/lib/ai/reference-model";

export type ReferenceFailure = {
  ok: false;
  error:
    | "forbidden"
    /** 해외 처리 동의를 거둔 회사 — 자료를 해외 AI로 보내지 않는다(51a §12-4). */
    | "consent_required"
    | "invalid"
    | "not_found"
    | "failed"
    | "busy"
    | "duplicate"
    | "not_uploaded"
    | "unsupported_type"
    | "file_too_large"
    | "file_too_many_pages"
    | "files_full"
    | "bytes_full"
    | "pages_full"
    | "links_full"
    | "invalid_url"
    | "not_https";
};

export type ReferenceSource = {
  id: string;
  kind: "file" | "link";
  title: string;
  url: string | null;
  mime: string | null;
  pages: number | null;
  bytes: number | null;
  scope: "org" | "building" | "room";
  buildingId: string | null;
  roomId: string | null;
  refreshMode: "daily" | "manual";
  /** 지금 상태(7일 넘은 실패는 stale 로 보여 줌). */
  status: ReferenceStatus;
  lastOkAt: string | null;
  lastTriedAt: string | null;
  failSince: string | null;
  lastErrorKey: string | null;
  /** 자료 글의 주 언어(ISO 짧은 코드 · other). 모르면 null. */
  language: string | null;
  /** 다시 읽기가 지난번과 다른 내용을 만든 마지막 시각(「내용 바뀜」). */
  contentChangedAt: string | null;
  openMaskReports: number;
  createdAt: string;
};

export type ReferenceListResult =
  | { ok: true; sources: ReferenceSource[]; usage: ReferenceUsage; limits: ReferenceLimits; canManage: boolean; canReport: boolean; consentWithdrawn: boolean }
  | ReferenceFailure;

export type ReferenceUploadUrlResult = { ok: true; sourceId: string; bucket: string; path: string; token: string } | ReferenceFailure;

export type ReferenceSimpleResult = { ok: true } | ReferenceFailure;

export type ReferenceAddLinkResult = { ok: true; sourceId: string } | ReferenceFailure;
