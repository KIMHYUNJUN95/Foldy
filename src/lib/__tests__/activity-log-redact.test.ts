import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({}) }));

import { buildActivityExportInput, type ActivityLogRow } from "@/lib/activity-log-query";
import {
  ACTIVITY_REDACTED_MARKER,
  activitySubjectText,
  activityTargetText,
  activityValueText,
  localizeActivityRedaction,
} from "@/lib/activity-log-model";
import { normalizeRedactSubject } from "@/lib/activity-log-redact";
import { getDictionary } from "@/lib/i18n";

const MIGRATION = readFileSync(
  join(process.cwd(), "supabase/migrations/202612070601_activity_log_guest_privacy.sql"),
  "utf8",
);

describe("가린 이름 표시 — 날 값 `[redacted]` 를 찍지 않는다", () => {
  for (const [locale, tag] of [["ko", "ko-KR"], ["ja", "ja-JP"], ["en", "en-US"]] as const) {
    const dict = getDictionary(locale);
    const ctx = {
      buildingLabels: dict.cleaning.buildingLabels,
      localeTag: tag,
      currencyCode: "JPY",
      statusLabels: dict.admin.reservationStatusLabels,
      yes: dict.activityLog.ui.yes,
      no: dict.activityLog.ui.no,
      targetTypes: dict.activityLog.targetTypes as Record<string, string>,
      redacted: dict.activityLog.redacted,
    };
    it(`${locale}: 대상 · 바뀐 값 · subject 모두 사전 말로`, () => {
      expect(dict.activityLog.redacted).toBeTruthy();
      expect(dict.activityLog.redacted).not.toContain(ACTIVITY_REDACTED_MARKER);
      const target = activityTargetText(
        { target_label: "John [redacted] · 아라키초A 101", metadata: { guest_name: "John [redacted]", room: "아라키초A 101" } },
        ctx,
      );
      expect(target).not.toContain(ACTIVITY_REDACTED_MARKER);
      expect(target).toContain(dict.activityLog.redacted);
      expect(activityTargetText({ target_label: "[redacted]", metadata: {} }, ctx)).toBe(dict.activityLog.redacted);
      expect(activityValueText("guest_name", "[redacted]", ctx)).toBe(dict.activityLog.redacted);
      expect(activitySubjectText("[redacted]", ctx)).toBe(dict.activityLog.redacted);
    });
  }

  it("말이 없으면 그대로 · 표시가 없으면 그대로", () => {
    expect(localizeActivityRedaction("a [redacted] b [redacted]", "X")).toBe("a X b X");
    expect(localizeActivityRedaction("no marker", "X")).toBe("no marker");
    expect(localizeActivityRedaction("[redacted]", undefined)).toBe("[redacted]");
  });

  it("내보내기(Excel · PDF 같은 입력)도 사전 말로", () => {
    const d = getDictionary("ko").activityLog;
    const row = {
      id: "00000000-0000-4000-8000-000000000001",
      created_at: "2026-12-07T01:00:00Z",
      actor_kind: "system",
      actor_user_id: null,
      actor_name: null,
      system_source: "beds24",
      feature: "reservations",
      action: "reservation.updated",
      target_type: "reservation",
      target_id: null,
      target_label: "[redacted] · 아라키초A 101",
      changes: [{ field: "guest_name", before: "[redacted]", after: "Jane" }],
      summary: null,
      result: "succeeded",
      error_code: null,
      group_key: null,
      required_capability: null,
      retention_class: "money",
      metadata: { guest_name: "[redacted]", room: "아라키초A 101", redacted_at: "2026-12-07T02:00:00Z" },
      ip: null,
      user_agent: null,
    } as ActivityLogRow;
    const input = buildActivityExportInput([row], {
      dictionary: d,
      buildingLabels: getDictionary("ko").cleaning.buildingLabels,
      currencyCode: "JPY",
      statusLabels: {},
      orgName: "org",
      generatedLabel: "g",
      colNoLabel: "No",
      totalLabel: "t",
      localeTag: "ko-KR",
      timeZone: "Asia/Tokyo",
      withNetwork: false,
    });
    const out = input.sheets[0].rows[0];
    expect(JSON.stringify(out)).not.toContain(ACTIVITY_REDACTED_MARKER);
    expect(String(out.target)).toContain(d.redacted);
    expect(String(out.changes)).toContain(d.redacted);
  });
});

describe("가릴 이름 다듬기 — DB 함수와 같은 규칙", () => {
  it("2자 미만 · 200자 초과 · 제어 문자 · 글자 아님은 거절, 앞뒤 공백은 뺀다", () => {
    expect(normalizeRedactSubject(" S ")).toEqual({ ok: false });
    expect(normalizeRedactSubject("")).toEqual({ ok: false });
    expect(normalizeRedactSubject("a".repeat(201))).toEqual({ ok: false });
    expect(normalizeRedactSubject("Jo\nhn")).toEqual({ ok: false });
    expect(normalizeRedactSubject(42)).toEqual({ ok: false });
    expect(normalizeRedactSubject("  John Smith ")).toEqual({ ok: true, subject: "John Smith" });
    expect(normalizeRedactSubject("김")).toEqual({ ok: false });
    expect(normalizeRedactSubject("김철")).toEqual({ ok: true, subject: "김철" });
  });
});

describe("마이그레이션 202612070601 — 좁은 예외", () => {
  it("가리기 함수는 service_role 만 실행, search_path 비움, 2글자 미만 거절", () => {
    expect(MIGRATION).toMatch(
      /revoke all on function public\.redact_activity_log_subject\(uuid, text, uuid\) from public, anon, authenticated;/,
    );
    expect(MIGRATION).toMatch(/grant execute on function public\.redact_activity_log_subject\(uuid, text, uuid\) to service_role;/);
    expect(MIGRATION).toMatch(/char_length\(v_subject\) < 2/);
    const fn = MIGRATION.slice(MIGRATION.indexOf("create or replace function public.redact_activity_log_subject"));
    expect(fn).toMatch(/security definer\s+set search_path = ''/);
    expect(fn).toMatch(/where a\.organization_id = p_organization_id/);
  });
  it("고칠 수 없음 트리거 — 가리기 설정일 때도 글자 칸 넷 밖은 그대로여야 한다", () => {
    expect(MIGRATION).toMatch(/current_setting\('foldy\.activity_log_redact', true\) = 'on'/);
    expect(MIGRATION).toMatch(/array\['target_label', 'summary', 'changes', 'metadata'\]/);
  });
  it("가리기는 기계 값 키(id · 참조 · 키 · 시각)를 건드리지 않는다 — backfill_ref 포함", () => {
    expect(MIGRATION).toMatch(/create or replace function public\.activity_log_is_machine_key\(p_key text\)/);
    for (const key of ["'backfill_ref'", "'backfilled'", "'job_key'", "'ym'", "'slot'"]) expect(MIGRATION).toContain(key);
    expect(MIGRATION).toContain("p_key ~ '(_id|_ids|_key|_ref|_at|_code)$'");
    expect(MIGRATION).toMatch(/case when public\.activity_log_is_machine_key\(e\.key\) then e\.value/);
    // 가리기 길에서도 불러오기 키는 그대로여야 한다.
    expect(MIGRATION).toMatch(/\(new\.metadata -> 'backfill_ref'\) is not distinct from \(old\.metadata -> 'backfill_ref'\)/);
  });
  it("민감 키 채우기는 표 잠금(disable trigger) 없이 좁은 설정 예외로 — 비어 있던 칸에 넣기만", () => {
    const code = MIGRATION.split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n");
    expect(code).not.toMatch(/disable trigger/);
    expect(MIGRATION).toMatch(/current_setting\('foldy\.activity_log_policy_fill', true\) = 'on'\s+and old\.required_capability is null\s+and new\.required_capability is not null/);
    // 예외를 쓰는 DO 블록은 가드 함수 정의 뒤에 있어야 한다.
    expect(MIGRATION.indexOf("set_config('foldy.activity_log_policy_fill', 'on', true)")).toBeGreaterThan(
      MIGRATION.indexOf("create or replace function public.audit_logs_guard_immutable"),
    );
  });
  it("가린 일 한 줄은 이름 없이 줄 수만", () => {
    const insert = MIGRATION.slice(MIGRATION.indexOf("insert into public.audit_logs"));
    expect(insert).toMatch(/'activity_log\.redact'/);
    expect(insert.slice(0, insert.indexOf("return v_count"))).not.toMatch(/v_subject|p_subject/);
  });
});
