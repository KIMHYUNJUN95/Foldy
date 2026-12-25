/** 점수에 들어가는 답(51d §5-10) — 모든 이유 코드를 어느 쪽인지 정해 두고, DB 함수 · 직원 확인 규칙과 어긋나지 않는지 본다. */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { AUTO_REPLY_RUN_REASONS } from "@/lib/ai/auto-reply-run";
import type { DecisionReason } from "@/lib/ai/decide";

type Reason = Exclude<DecisionReason, `forbidden.${string}`> | (typeof AUTO_REPLY_RUN_REASONS)[number] | (typeof SQL_REASONS)[number];

/** 큐에 넣기 · 보내기 직전 확인(DB 함수)이 더하는 이유 — 아래 시험이 SQL 과 맞춰 본다. */
const SQL_REASONS = ["switch_off", "ai_off", "not_started", "consent_required", "auto_paused", "conversation_paused", "new_guest_message", "staff_replied", "stale", "no_reply_row", "no_body", "failed"] as const;

/** true = 설정 · 스위치 · 때 때문에 막힘(점수에 넣음), false = 그 메시지 · 그 답 때문에 막힘(뺌). 새 이유를 더하면 여기서 타입 오류가 난다. */
const COUNTS: Record<Reason, boolean> = {
  policy_not_auto: true, topic_never_auto: true, auto_quality_low: true, platform_switch_off: true, org_send_off: true, consent_required: true,
  switch_off: true, ai_off: true, not_started: true,
  org_ai_off: true, org_paused: true, auto_not_started: true, auto_paused: true, budget_exhausted: true,
  auto_building_off: true, auto_topic_excluded: true, auto_outside_hours: true, auto_channel_off: true, auto_stage_off: true,
  staff_replied: true, stale: true, reference_only: true, reference_conflict: true,
  // 넘김
  channel_not_replyable: false, channel_window_closed: false, booking_self_service: false, prompt_injection: false, access_info_inquiry: false,
  topic_off: false, topic_unknown: false, no_evidence: false, handoff_word: false,
  // 그 답 · 그 대화
  model_not_confident: false, model_checks: false, no_model_output: false, conversation_paused: false, human_active: false, consecutive_auto_limit: false,
  airbnb_inquiry_link: false, booking_link: false, contact_requested: false, access_info_too_early: false, reference_not_auto: false,
  secret_unfilled: false, too_long: false, no_guest_text: false, no_answer: false, guest_text_long: false, guest_attachment: false, answer_changed: false,
  new_guest_message: false, no_reply_row: false, no_body: false, failed: false,
};

/** 가장 늦은 정의(적용된 파일은 고치지 않으므로 새 파일이 이긴다). */
function latest(name: string): string {
  const dir = "supabase/migrations";
  const file = readdirSync(dir).sort().reverse().map((each) => readFileSync(`${dir}/${each}`, "utf8")).find((sql) => new RegExp(`create (?:or replace )?function public\\.${name}\\(`).test(sql));
  if (!file) throw new Error(`${name} missing`);
  const from = file.search(new RegExp(`create (?:or replace )?function public\\.${name}\\(`));
  const bodyStart = file.indexOf("$$", from) + 2;
  return file.slice(bodyStart, file.indexOf("$$", bodyStart));
}

describe("점수에 넣는 이유", () => {
  it("DB 함수의 목록이 정해 둔 표와 같다 — 모르는 이유는 목록에 없어 빠진다", () => {
    const listed = [...latest("ai_auto_reply_counts").replace(/--.*$/gm, "").matchAll(/'([a-z_]+)'/g)].map((match) => match[1]);
    expect(listed.sort()).toEqual(Object.entries(COUNTS).filter(([, counts]) => counts).map(([reason]) => reason).sort());
  });

  it("DB 함수가 이유로 남길 수 있는 말은 모두 표에 있다", () => {
    // 줄을 그대로 두는 응답은 이유로 남지 않는다.
    const answers = new Set(["ok", "not_found", "already_done", "not_due"]);
    const found = [latest("ai_auto_reply_enqueue"), latest("ai_auto_reply_drop_stale")].flatMap((sql) =>
      [...sql.matchAll(/(?::= |select )'([a-z_]+)'/g)].map((match) => match[1]).filter((reason) => !answers.has(reason)),
    );
    expect(found).toEqual(expect.arrayContaining(["switch_off", "ai_off", "stale"]));
    expect([...new Set(found)].filter((reason) => !(reason in COUNTS))).toEqual([]);
  });

  it("직원 확인 후 발송으로 갈 수 있는 답은 모두 점수에 들어간다", () => {
    const source = readFileSync("src/lib/ai/auto-reply-run.ts", "utf8");
    const ok = [...(/CONFIRM_OK[^=]*= new Set\(\[([^\]]+)\]/.exec(source)?.[1] ?? "").matchAll(/"([a-z_]+)"/g)].map((match) => match[1] as Reason);
    expect(ok.length).toBeGreaterThan(0);
    for (const reason of ok) expect([reason, COUNTS[reason]]).toEqual([reason, true]);
  });

  it("점수를 세는 두 함수가 모두 뺀 줄을 거른다", () => {
    expect(latest("ai_auto_quality").match(/count\(\*\)/g)).toHaveLength(7);
    expect(latest("ai_auto_quality").match(/filter \(where (?:not )?s\.counted/g)).toHaveLength(7);
    expect(latest("ai_auto_set_topic_mode")).toContain("and s.counted");
  });
});
