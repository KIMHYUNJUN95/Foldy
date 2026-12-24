import { describe, expect, it } from "vitest";

import {
  activateFailureText,
  finishWebhookDraft,
  logReloadFailed,
  channelListEmpty,
  createLogTracker,
  deliveryCanResend,
  deliveryParts,
  deliveryTone,
  failedFilterLabel,
  listedWebhooks,
  logLoadFailed,
  logLoaded,
  EMPTY_LOG,
  nextTryWhen,
  recentLine,
  rejectedTodayLine,
  shownLastFailure,
  testResultText,
  WEBHOOK_ERROR_KEYS,
  webhookAddState,
  webhookDisplayName,
  webhookErrorKey,
  webhookErrorText,
  webhookFailureOf,
  webhookLogoKind,
  webhookMissKind,
  webhookPreviewJson,
  webhookStopNotice,
  webhookTone,
} from "@/components/integrations/webhook-display";
import type { Locale } from "@/lib/i18n";
import { getWebhookDictionary } from "@/lib/webhook-i18n";

const LOCALES: Locale[] = ["ko", "ja", "en"];
const ko = getWebhookDictionary("ko");

function flat(value: unknown, prefix = ""): Array<[string, unknown]> {
  if (value && typeof value === "object") return Object.entries(value).flatMap(([key, inner]) => flat(inner, prefix ? `${prefix}.${key}` : key));
  return [[prefix, value]];
}

describe("웹훅 문구(ko · ja · en)", () => {
  it("세 언어가 같은 키를 갖고, 값은 모두 비어 있지 않은 글이다(함수 값 없음)", () => {
    const keys = flat(ko).map(([key]) => key).sort();
    for (const locale of LOCALES) {
      const entries = flat(getWebhookDictionary(locale));
      expect(entries.map(([key]) => key).sort()).toEqual(keys);
      for (const [key, value] of entries) {
        expect(typeof value, `${locale}.${key}`).toBe("string");
        expect((value as string).trim().length, `${locale}.${key}`).toBeGreaterThan(0);
      }
    }
  });

  it("자리 표시(`{n}` 등)가 세 언어에서 같다", () => {
    const holes = (text: string) => (text.match(/\{[a-z]+\}/g) ?? []).sort().join(",");
    const base = Object.fromEntries(flat(ko).map(([key, value]) => [key, holes(value as string)]));
    for (const locale of LOCALES) {
      for (const [key, value] of flat(getWebhookDictionary(locale))) expect(holes(value as string), `${locale}.${key}`).toBe(base[key]);
    }
  });

  it("한국어 문구에 한자가 없다", () => {
    for (const [key, value] of flat(ko)) expect(/[\u4e00-\u9fff]/.test(value as string), key).toBe(false);
  });

  it("액션의 실패 코드마다 문구가 있다", () => {
    for (const locale of LOCALES) {
      const copy = getWebhookDictionary(locale);
      expect(Object.keys(copy.errors).sort()).toEqual([...WEBHOOK_ERROR_KEYS].sort());
      for (const code of WEBHOOK_ERROR_KEYS) expect(webhookErrorText(copy, code)).toBe(copy.errors[code]);
    }
  });

  it("모르는 실패 코드는 일반 문구로", () => {
    expect(webhookErrorKey("something_new")).toBe("failed");
    expect(webhookErrorKey(null)).toBe("failed");
    expect(webhookErrorKey("overlap_active")).toBe("overlap_active");
  });
});

describe("목록 · 추가", () => {
  it("만드는 중인 웹훅은 목록에서 숨긴다", () => {
    const hooks = [{ status: "draft" as const }, { status: "active" as const }, { status: "paused_auto" as const }];
    expect(listedWebhooks(hooks).map((hook) => hook.status)).toEqual(["active", "paused_auto"]);
  });

  it("회사 한도에 닿으면 웹훅 추가를 막는다", () => {
    expect(webhookAddState(4, 5).disabled).toBe(false);
    expect(webhookAddState(5, 5).disabled).toBe(true);
    expect(webhookAddState(6, 5).disabled).toBe(true);
    expect(webhookAddState(0, 0).disabled).toBe(true);
  });

  it("로고는 서버가 정한 service 로만 고른다", () => {
    expect(webhookLogoKind("zapier")).toBe("zapier");
    expect(webhookLogoKind("make")).toBe("make");
    expect(webhookLogoKind(null)).toBe("generic");
    expect(webhookLogoKind(undefined)).toBe("generic");
  });

  it("이름이 없으면 도메인을 보인다", () => {
    expect(webhookDisplayName({ displayName: "예약 시트", urlHost: "hooks.zapier.com" }, "웹훅")).toBe("예약 시트");
    expect(webhookDisplayName({ displayName: " ", urlHost: "hooks.zapier.com" }, "웹훅")).toBe("hooks.zapier.com");
    expect(webhookDisplayName({ displayName: "", urlHost: "" }, "웹훅")).toBe("웹훅");
  });

  it("켜져 있으면 연결됨, 멈췄으면 발송 중지됨", () => {
    expect(webhookTone("active")).toBe("connected");
    expect(webhookTone("paused")).toBe("failing");
    expect(webhookTone("paused_auto")).toBe("failing");
  });
});

describe("실패 사유", () => {
  it("응답 코드가 있으면 응답, 없으면 사유", () => {
    expect(webhookFailureOf({ responseCode: 404, errorCode: "http_404" })).toEqual({ kind: "response", code: 404 });
    expect(webhookFailureOf({ responseCode: null, errorCode: "http_503" })).toEqual({ kind: "response", code: 503 });
    expect(webhookFailureOf({ responseCode: null, errorCode: "timeout" })).toEqual({ kind: "reason", key: "timeout" });
    expect(webhookFailureOf({ responseCode: null, errorCode: "dns_failed" })).toEqual({ kind: "reason", key: "address_not_allowed" });
    expect(webhookFailureOf({ responseCode: null, errorCode: "weird" })).toEqual({ kind: "reason", key: "other" });
    expect(webhookFailureOf({ responseCode: null, errorCode: null })).toEqual({ kind: "reason", key: "other" });
  });

  it("테스트 결과 글", () => {
    expect(testResultText(ko, { sent: true, responseCode: 200, errorCode: null }, "toast")).toBe("테스트 발송에 성공했습니다(응답 200).");
    expect(testResultText(ko, { sent: false, responseCode: 404, errorCode: "http_404" }, "field")).toBe(
      "연결하지 못했습니다(응답 404). URL이 변경되었거나 삭제되었는지 확인하세요.",
    );
    expect(testResultText(ko, { sent: false, responseCode: null, errorCode: "timeout" }, "toast")).toBe("테스트 발송에 실패했습니다(시간 초과).");
  });

  it("마지막 실패는 마지막 성공보다 뒤일 때만 보인다", () => {
    const failure = { responseCode: 404, errorCode: "http_404", at: "2026-12-24T00:00:00.000Z" };
    expect(shownLastFailure({ lastFailure: failure, lastSuccessAt: "2026-12-23T00:00:00.000Z" })).toEqual({ kind: "response", code: 404 });
    expect(shownLastFailure({ lastFailure: failure, lastSuccessAt: null })).toEqual({ kind: "response", code: 404 });
    expect(shownLastFailure({ lastFailure: failure, lastSuccessAt: "2026-12-24T00:00:01.000Z" })).toBeNull();
    expect(shownLastFailure({ lastFailure: failure, lastSuccessAt: failure.at })).toBeNull();
    expect(shownLastFailure({ lastFailure: null, lastSuccessAt: null })).toBeNull();
  });

  it("멈춤 안내 — 까닭별 글 뒤에 마지막 응답을 같은 문단으로 붙인다", () => {
    const base = { lastSuccessAt: "2026-12-20T00:00:00.000Z" };
    expect(webhookStopNotice(ko, { ...base, status: "active", pausedReason: null, lastFailure: null }, "x")).toBeNull();
    expect(
      webhookStopNotice(
        ko,
        { ...base, status: "paused_auto", pausedReason: "failing_3d", lastFailure: { responseCode: 404, errorCode: "http_404", at: "2026-12-24T00:00:00.000Z" } },
        "12월 24일 오전 8:05",
      ),
    ).toEqual({ body: "3일 동안 모든 발송이 실패해 12월 24일 오전 8:05에 자동으로 중지했습니다. 마지막 응답은 404입니다." });
    expect(
      webhookStopNotice(
        ko,
        { ...base, status: "paused_auto", pausedReason: "failing_3d", lastFailure: { responseCode: null, errorCode: "timeout", at: "2026-12-24T00:00:00.000Z" } },
        "T",
      )?.body,
    ).toBe("3일 동안 모든 발송이 실패해 T에 자동으로 중지했습니다. 마지막 실패 사유는 시간 초과입니다.");
    // 410 으로 멈춘 것은 본문이 이미 말한다.
    expect(
      webhookStopNotice(
        ko,
        { ...base, status: "paused_auto", pausedReason: "gone_410", lastFailure: { responseCode: 410, errorCode: "http_410", at: "2026-12-24T00:00:00.000Z" } },
        "T",
      )?.body,
    ).toBe("받는 쪽에서 이 URL을 더 이상 사용하지 않는다고 응답해(응답 410) T에 자동으로 중지했습니다.");
    // 실패가 성공보다 앞이면 마지막 응답을 숨긴다.
    expect(
      webhookStopNotice(
        ko,
        { status: "paused", pausedReason: "manual", lastSuccessAt: "2026-12-25T00:00:00.000Z", lastFailure: { responseCode: 500, errorCode: "http_500", at: "2026-12-24T00:00:00.000Z" } },
        "T",
      ),
    ).toEqual({ body: "T에 발송을 중지했습니다." });
    // 일본어는 문장 사이를 띄우지 않는다.
    expect(
      webhookStopNotice(
        getWebhookDictionary("ja"),
        { ...base, status: "paused_auto", pausedReason: "failing_3d", lastFailure: { responseCode: 404, errorCode: "http_404", at: "2026-12-24T00:00:00.000Z" } },
        "T",
      )?.body,
    ).toBe("3日間すべての送信に失敗したため、Tに自動停止しました。最後の応答は404です。");
  });

  it("멈춤 안내 — 멈춘 시각을 모르면 시각 없는 문장으로(깨진 「에 중지했습니다」 없음)", () => {
    const hook = { lastSuccessAt: null, lastFailure: null };
    for (const when of [null, "", "  "]) {
      expect(webhookStopNotice(ko, { ...hook, status: "paused_auto", pausedReason: "failing_3d" }, when)?.body).toBe("3일 동안 모든 발송이 실패해 자동으로 중지했습니다.");
      expect(webhookStopNotice(ko, { ...hook, status: "paused_auto", pausedReason: "gone_410" }, when)?.body).toBe(
        "받는 쪽에서 이 URL을 더 이상 사용하지 않는다고 응답해(응답 410) 자동으로 중지했습니다.",
      );
      expect(webhookStopNotice(ko, { ...hook, status: "paused", pausedReason: "manual" }, when)?.body).toBe("발송을 중지했습니다.");
    }
    for (const locale of LOCALES) {
      const copy = getWebhookDictionary(locale);
      for (const reason of ["failing_3d", "gone_410", "manual"]) {
        const body = webhookStopNotice(copy, { ...hook, status: "paused_auto", pausedReason: reason }, null)?.body ?? "";
        expect(body).not.toContain("{when}");
        expect(body.trim().length).toBeGreaterThan(0);
      }
    }
  });
});

describe("못 읽었을 때(웹훅)", () => {
  it("목록 — 웹훅을 못 읽었으면 빈 상태를 그리지 않는다", () => {
    expect(channelListEmpty({ channelRows: 0, webhookRows: 0, webhooksFailed: false })).toBe(true);
    expect(channelListEmpty({ channelRows: 0, webhookRows: 0, webhooksFailed: true })).toBe(false);
    expect(channelListEmpty({ channelRows: 1, webhookRows: 0, webhooksFailed: false })).toBe(false);
    expect(channelListEmpty({ channelRows: 0, webhookRows: 2, webhooksFailed: false })).toBe(false);
  });

  it("채널 추가 — 웹훅 줄을 숨기지 않고 막은 까닭을 적는다", () => {
    expect(webhookAddState(0, 5, true)).toEqual({ disabled: true, reason: "load_failed" });
    expect(webhookAddState(5, 5, true)).toEqual({ disabled: true, reason: "load_failed" });
    expect(webhookAddState(5, 5)).toEqual({ disabled: true, reason: "limit" });
    expect(webhookAddState(4, 5)).toEqual({ disabled: false, reason: null });
  });

  it("상세 — 웹훅을 못 읽은 것과 없는 것을 가른다", () => {
    expect(webhookMissKind(true)).toBe("load_failed");
    expect(webhookMissKind(false)).toBe("not_found");
    // 채널 설정만 못 읽어도 「찾을 수 없음」이 아니라 불러오기 실패
    expect(webhookMissKind(false, false)).toBe("load_failed");
    expect(webhookMissKind(false, true)).toBe("not_found");
  });

  it("완료(켜기)가 한도에 걸리면 한도 문구를 적는다", () => {
    expect(activateFailureText(ko, "limit", 5)).toBe("웹훅은 회사당 5개까지 추가할 수 있습니다. 사용하지 않는 웹훅을 삭제한 뒤 추가하세요.");
    expect(activateFailureText(ko, "not_found", 5)).toBe(ko.errors.not_found);
    expect(activateFailureText(ko, "???", 5)).toBe(ko.errors.failed);
  });
});

describe("상세 · 발송 기록", () => {
  it("최근 7일 줄 — 집계가 없으면 숨긴다", () => {
    expect(recentLine(ko, { total: 148, failed: 2 })).toBe("최근 7일 148건 · 실패 2건");
    expect(recentLine(ko, null)).toBeNull();
  });

  it("최근 7일 줄(en) — 전체에 실패가 들어 있으니 「sent」라고 적지 않는다", () => {
    expect(recentLine(getWebhookDictionary("en"), { total: 148, failed: 2 })).toBe("Last 7 days: 148 · Failed: 2");
  });

  it("다음 시도 — 오늘이면 시각만, 다른 날이면 날짜까지", () => {
    const fmt = { time: (at: Date) => `T${at.toISOString().slice(11, 16)}`, dayTime: (at: Date) => `D${at.toISOString().slice(5, 16)}` };
    const now = Date.parse("2026-12-24T01:00:00.000Z"); // 도쿄 12-24 10:00
    expect(nextTryWhen("2026-12-24T02:07:00.000Z", now, "Asia/Tokyo", fmt)).toBe("T02:07");
    // UTC 로는 같은 날이지만 도쿄로는 다음 날
    expect(nextTryWhen("2026-12-24T15:30:00.000Z", now, "Asia/Tokyo", fmt)).toBe("D12-24T15:30");
    expect(nextTryWhen("2026-12-25T02:07:00.000Z", now, "Asia/Tokyo", fmt)).toBe("D12-25T02:07");
    expect(nextTryWhen(null, now, "Asia/Tokyo", fmt)).toBeNull();
  });

  it("「더 보기」가 실패하면 받은 줄은 그대로 두고 아래에 다시 시도 줄만", () => {
    const row = (id: string) => ({ id }) as never;
    const first = logLoaded(EMPTY_LOG, "all", false, { deliveries: [row("a"), row("b")], hasMore: true, nextCursor: { c: 1 } as never, failedCount: 3, rejectedToday: 0 });
    expect(first.rows).toHaveLength(2);
    const failed = logLoadFailed(first, "all", true, "오류");
    expect(failed.status).toBe("ready");
    expect(failed.rows).toHaveLength(2);
    expect(failed.cursor).toEqual({ c: 1 });
    expect(failed.failedCount).toBe(3);
    expect(failed.moreError).toBe("오류");
    // 다시 시도해 성공하면 이어 붙고 오류 줄이 사라진다
    const more = logLoaded(failed, "all", true, { deliveries: [row("c")], hasMore: false, nextCursor: null, failedCount: 3, rejectedToday: 0 });
    expect(more.rows.map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(more.moreError).toBeNull();
    expect(more.cursor).toBeNull();
    // 처음 읽기가 실패하면 목록 자리에 오류
    const initial = logLoadFailed(EMPTY_LOG, "failed", false, "오류");
    expect(initial.status).toBe("error");
    expect(initial.filter).toBe("failed");
    expect(initial.moreError).toBeNull();
  });

  it("재발송 뒤 다시 읽기가 실패해도 보이던 줄은 그대로", () => {
    const row = (id: string) => ({ id }) as never;
    const shown = logLoaded(EMPTY_LOG, "all", false, { deliveries: [row("a"), row("b")], hasMore: true, nextCursor: { c: 1 } as never, failedCount: 1, rejectedToday: 0 });
    const kept = logReloadFailed(shown, "all", "오류");
    expect(kept).toBe(shown);
    // 그사이 필터를 바꿔 줄이 비어 있으면 목록 자리에 오류
    const switching = { ...shown, filter: "failed" as const, rows: [], cursor: null, status: "loading" as const };
    const failed = logReloadFailed(switching, "failed", "오류");
    expect(failed.status).toBe("error");
    expect(failed.error).toBe("오류");
  });

  it("「완료」 — 켜는 동안 초안을 지우지 않고, 화면을 떠났으면 옮기지 않는다", async () => {
    const run = async (opts: { ok: boolean; mounted: boolean; throws?: boolean }) => {
      const claim = { current: "d1" as string | null };
      const discarded: string[] = [];
      let during: string | null = "?";
      const result = await finishWebhookDraft({
        id: "d1",
        claim,
        activate: async () => {
          during = claim.current;
          if (opts.throws) throw new Error("x");
          return opts.ok ? { ok: true as const } : { ok: false as const, error: "limit" };
        },
        mounted: () => opts.mounted,
        discard: (id) => discarded.push(id),
      });
      return { result, claim: claim.current, discarded, during };
    };
    // 켜는 동안에는 「떠날 때 지우기」 대상이 아니다
    expect((await run({ ok: true, mounted: true })).during).toBeNull();
    expect(await run({ ok: true, mounted: true })).toMatchObject({ result: { kind: "done" }, claim: null, discarded: [] });
    // 떠난 뒤 성공 — 지우지 않고, 옮기지도 않는다
    expect(await run({ ok: true, mounted: false })).toMatchObject({ result: { kind: "left" }, claim: null, discarded: [] });
    // 실패 — 화면에 있으면 초안을 다시 잡고, 떠났으면 초안을 지운다
    expect(await run({ ok: false, mounted: true })).toMatchObject({ result: { kind: "failed", error: "limit" }, claim: "d1", discarded: [] });
    expect(await run({ ok: false, mounted: false })).toMatchObject({ result: { kind: "left" }, claim: null, discarded: ["d1"] });
    // 응답이 없음(예외) — 이미 켜졌을 수 있으니 지우지도, 다시 잡지도 않는다
    expect(await run({ ok: false, mounted: true, throws: true })).toMatchObject({ result: { kind: "failed", error: "failed" }, claim: null, discarded: [] });
    expect(await run({ ok: false, mounted: false, throws: true })).toMatchObject({ result: { kind: "left" }, claim: null, discarded: [] });
  });

  it("재발송 뒤 다시 읽기 — 그사이 바꾼 필터를 따른다", () => {
    const tracker = createLogTracker();
    const first = tracker.begin("all");
    expect(tracker.filter()).toBe("all");
    // 재발송 요청이 가 있는 동안 「실패」로 바꿨다
    const second = tracker.begin("failed");
    expect(tracker.filter()).toBe("failed");
    // 늦게 온 앞 응답은 버린다
    expect(tracker.isCurrent(first)).toBe(false);
    expect(tracker.isCurrent(second)).toBe(true);
  });

  it("실패 필터 — 건수가 없으면 숫자 없이", () => {
    expect(failedFilterLabel(ko, 2)).toBe("실패 2");
    expect(failedFilterLabel(ko, 0)).toBe("실패 0");
    expect(failedFilterLabel(ko, null)).toBe("실패");
  });

  it("하루 한도 줄 — 0건이면 숨긴다", () => {
    expect(rejectedTodayLine(ko, 3)).toBe("오늘 3건은 하루 한도를 넘어 발송하지 않음");
    expect(rejectedTodayLine(ko, 0)).toBeNull();
  });

  it("상태 — 재시도가 남았으면 「재시도 대기」", () => {
    expect(deliveryTone("sent")).toBe("sent");
    expect(deliveryTone("failed")).toBe("failed");
    expect(deliveryTone("retry_wait")).toBe("wait");
    expect(deliveryTone("not_sent")).toBe("not_sent");
    expect(deliveryTone("pending")).toBe("pending");
  });

  it("재발송 — 권한이 있고, 끝났는데 가지 않은 줄에만", () => {
    expect(deliveryCanResend({ status: "failed", eventKey: "reservation.new" }, true)).toBe(true);
    expect(deliveryCanResend({ status: "not_sent", eventKey: "reservation.new" }, true)).toBe(true);
    expect(deliveryCanResend({ status: "failed", eventKey: "reservation.new" }, false)).toBe(false);
    expect(deliveryCanResend({ status: "sent", eventKey: "reservation.new" }, true)).toBe(false);
    expect(deliveryCanResend({ status: "retry_wait", eventKey: "reservation.new" }, true)).toBe(false);
    expect(deliveryCanResend({ status: "failed", eventKey: "webhook.test" }, true)).toBe(false);
  });

  it("둘째 줄 조각", () => {
    const when = { time: "오전 8:52", nextTry: "오전 11:07" };
    expect(deliveryParts(ko, { status: "sent", responseCode: 200, errorCode: null, attempts: 1, isResend: false }, when)).toEqual(["오전 8:52", "응답 200"]);
    expect(deliveryParts(ko, { status: "retry_wait", responseCode: null, errorCode: "timeout", attempts: 2, isResend: false }, when)).toEqual([
      "오전 8:52",
      "시간 초과",
      "다음 시도 오전 11:07",
    ]);
    expect(deliveryParts(ko, { status: "failed", responseCode: 404, errorCode: "http_404", attempts: 10, isResend: true }, when)).toEqual([
      "오전 8:52",
      "응답 404",
      "10회 시도",
      "재발송",
    ]);
    expect(deliveryParts(ko, { status: "not_sent", responseCode: null, errorCode: null, attempts: 0, isResend: false }, when)).toEqual(["오전 8:52"]);
  });
});

describe("발송 데이터 예시", () => {
  const org = { timezone: "Asia/Seoul", currencyCode: "KRW" };

  it("실제 본문 모양(type · timestamp · data)이고 회사 시간대 · 통화를 싣는다", () => {
    const body = JSON.parse(webhookPreviewJson("reservation.new", org, false));
    expect(body.type).toBe("reservation.new");
    expect(typeof body.timestamp).toBe("string");
    expect(body.data).toMatchObject({ buildingName: "Sample Building", roomLabel: "101", checkInDate: "2030-01-15", timezone: "Asia/Seoul", currency: "KRW" });
    expect(body.data.booking).toBeUndefined();
  });

  it("「예약 정보 포함」을 켠 예약 알림에만 booking 칸이 붙는다", () => {
    expect(JSON.parse(webhookPreviewJson("reservation.new", org, true)).data.booking).toMatchObject({ reservationNumber: "SAMPLE-0001", adults: 2 });
    expect(JSON.parse(webhookPreviewJson("cleaning.completed", org, true)).data.booking).toBeUndefined();
  });
});
