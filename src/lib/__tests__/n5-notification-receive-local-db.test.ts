// N5 시험 1 · 2번 — 로컬 Supabase 에서 실제 엔진 경로(enqueue → 받는 사람 계산 → 대기열 → 넘기기 · 웹 푸시 글)를 돌린다.
// 설계: docs/planning/24-notification-batch-plan.md §8 N5 · 24a §2(18칸 규칙).
//
// 돌리는 법(로컬 스택이 떠 있을 때만 — 없으면 건너뜀):
//   set -a; . ./.env.local; set +a; FOLDY_LOCAL_SUPABASE=1 npx vitest run src/lib/__tests__/n5-notification-receive-local-db.test.ts
// - 주소가 127.0.0.1 · localhost 가 아니면 돌지 않는다(운영 DB 에 쓰지 않는다).
// - 회사 · 계정은 시험마다 새로 만들고 afterAll 에서 지운다(회사 삭제 = 알림 · 사건 · 대기열 cascade).
// - 웹 푸시는 가짜 send 로 글만 잡는다(실제 푸시 서비스로 나가지 않음). 코드에 가짜를 남기지 않는다.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const sessionState: { session: unknown } = { session: null };
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => sessionState.session,
  hasOrganizationContext: (s: { organization?: { id?: string } } | null) => Boolean(s?.organization?.id),
}));

const URL_OK = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");
const RUN = process.env.FOLDY_LOCAL_SUPABASE === "1" && URL_OK && Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);

type Tier = "admin" | "manager" | "staff";
type Lang = "ko" | "ja" | "en";
type Member = { id: string; tier: Tier; lang: Lang; name: string };

describe.skipIf(!RUN)("N5 알림 받기 시험(로컬 DB)", () => {
  // 모듈은 건너뛸 때 읽지 않게 안에서 불러온다(서비스 키 없으면 import 자체는 되지만 쓰면 던짐).
  let mods: {
    db: ReturnType<typeof import("@/lib/supabase/service").getSupabaseServiceClient>;
    enqueueNotification: typeof import("@/lib/notifications/enqueue").enqueueNotification;
    escalateIncident: typeof import("@/lib/notifications/dispatch").escalateIncident;
    createWebPushSender: typeof import("@/lib/notifications/web-push-sender").createWebPushSender;
    runMorningSummary: typeof import("@/lib/notifications/morning-summary").runMorningSummary;
    runNotificationDailyChecks: typeof import("@/lib/notifications/daily-checks").runNotificationDailyChecks;
    runAttendanceReminders: typeof import("@/lib/notifications/attendance-reminders").runAttendanceReminders;
    attendanceOperatingDate: typeof import("@/lib/attendance-operating-date").attendanceOperatingDate;
    getDictionary: typeof import("@/lib/i18n").getDictionary;
    actions: typeof import("@/actions/notification-settings");
    loadNotificationSettingsView: typeof import("@/lib/notifications/settings-view").loadNotificationSettingsView;
    TIER_CAPABILITIES: typeof import("@/config/capabilities").TIER_CAPABILITIES;
  };

  const RUN_TAG = `n5-${Date.now().toString(36)}`;
  const createdUsers: string[] = [];
  const createdOrgs: string[] = [];
  let operatorRowId: string | null = null;

  // 회사 R(받기) — 시간대 Asia/Tokyo. 회사 E(빈 회사) — America/New_York · USD, 어드민 1명뿐.
  let ORG_R = "";
  let ORG_E = "";
  let today = ""; // 회사 R 의 근태 운영일(근무 중 판정에 쓰는 날짜)
  let NOON = new Date(); // 회사 R 12:00(근무 시간 안)
  let NIGHT = new Date(); // 회사 R 23:00(근무 시간 밖)

  const m: Record<string, Member> = {};
  const fakePhone = () => `+1-555-${Math.floor(1_000_000 + Math.random() * 8_999_999)}`;

  async function createUser(key: string, org: string, tier: Tier, lang: Lang, opts: { status?: "active" | "suspended"; banned?: boolean } = {}) {
    const { db } = mods;
    const email = `${RUN_TAG}-${key}@example.invalid`;
    const created = await db.auth.admin.createUser({
      email,
      password: `pw-${RUN_TAG}-${key}-X9!`,
      email_confirm: true,
      ...(opts.banned ? { ban_duration: "48h" } : {}),
    });
    if (created.error || !created.data.user) throw new Error(`createUser ${key}: ${created.error?.message}`);
    const id = created.data.user.id;
    createdUsers.push(id);
    const name = `Zz${key}Person`;
    const prof = await db.from("profiles").upsert({ id, name, phone_number: fakePhone(), preferred_language: lang });
    if (prof.error) throw new Error(`profile ${key}: ${prof.error.message}`);
    const role = tier === "admin" ? "office_admin" : tier === "manager" ? "field_manager" : "staff";
    const mem = await db.from("memberships").insert({ organization_id: org, user_id: id, role, tier, status: opts.status ?? "active" });
    if (mem.error) throw new Error(`membership ${key}: ${mem.error.message}`);
    m[key] = { id, tier, lang, name };
    return m[key];
  }

  async function clockIn(userIds: string[]) {
    for (const userId of userIds) {
      const res = await mods.db
        .from("attendance_sessions")
        .insert({ organization_id: ORG_R, user_id: userId, operating_date: today, status: "open", clock_in_at: NOON.toISOString() });
      if (res.error) throw new Error(`clockIn: ${res.error.message}`);
    }
  }
  async function clockOutAll() {
    await mods.db.from("attendance_sessions").delete().eq("organization_id", ORG_R);
  }
  async function setPref(userId: string, eventKey: string, fields: Record<string, unknown>) {
    const res = await mods.db
      .from("notification_preferences")
      .upsert({ organization_id: ORG_R, user_id: userId, event_key: eventKey, ...fields }, { onConflict: "organization_id,user_id,event_key" });
    if (res.error) throw new Error(`pref: ${res.error.message}`);
  }
  async function setOrg(eventKey: string, fields: Record<string, unknown>, org = ORG_R) {
    const res = await mods.db
      .from("notification_org_settings")
      .upsert({ organization_id: org, event_key: eventKey, ...fields }, { onConflict: "organization_id,event_key" });
    if (res.error) throw new Error(`org setting: ${res.error.message}`);
  }
  async function clearOrg(eventKey: string) {
    await mods.db.from("notification_org_settings").delete().eq("organization_id", ORG_R).eq("event_key", eventKey);
  }

  /** 한 사건의 받는 사람별 결과 — 앱 안 알림 줄 · 푸시 대기열 줄 · 요약 표시. */
  async function deliveredFor(sourceId: string) {
    const notes = await mods.db
      .from("notifications")
      .select("id, recipient_user_id, payload, type")
      .eq("organization_id", ORG_R)
      .eq("source_id", sourceId);
    if (notes.error) throw new Error(notes.error.message);
    const ids = (notes.data ?? []).map((n) => n.id);
    const del = ids.length
      ? await mods.db.from("notification_deliveries").select("notification_id, recipient_user_id, channel").in("notification_id", ids)
      : { data: [], error: null };
    if (del.error) throw new Error(del.error.message);
    const out = new Map<string, { inApp: boolean; push: boolean; digest: boolean; notificationId: string }>();
    for (const n of notes.data ?? []) {
      const payload = (n.payload ?? {}) as Record<string, unknown>;
      out.set(n.recipient_user_id, {
        inApp: true,
        push: (del.data ?? []).some((d) => d.notification_id === n.id && d.channel === "push"),
        digest: payload.digest === true,
        notificationId: n.id,
      });
    }
    return out;
  }

  function event(eventKey: string, extra: Record<string, unknown> = {}) {
    const sourceId = randomUUID();
    return {
      sourceId,
      input: {
        organizationId: ORG_R,
        eventKey,
        actorUserId: m.reporter.id,
        href: `/mobile/test/${sourceId}`,
        sourceType: "n5_test",
        sourceId,
        dedupeKey: `n5:${eventKey}:${sourceId}`,
        payload: {},
        ...extra,
      },
    };
  }

  beforeAll(async () => {
    const service = await import("@/lib/supabase/service");
    mods = {
      db: service.getSupabaseServiceClient(),
      enqueueNotification: (await import("@/lib/notifications/enqueue")).enqueueNotification,
      escalateIncident: (await import("@/lib/notifications/dispatch")).escalateIncident,
      createWebPushSender: (await import("@/lib/notifications/web-push-sender")).createWebPushSender,
      runMorningSummary: (await import("@/lib/notifications/morning-summary")).runMorningSummary,
      runNotificationDailyChecks: (await import("@/lib/notifications/daily-checks")).runNotificationDailyChecks,
      runAttendanceReminders: (await import("@/lib/notifications/attendance-reminders")).runAttendanceReminders,
      attendanceOperatingDate: (await import("@/lib/attendance-operating-date")).attendanceOperatingDate,
      getDictionary: (await import("@/lib/i18n")).getDictionary,
      actions: await import("@/actions/notification-settings"),
      loadNotificationSettingsView: (await import("@/lib/notifications/settings-view")).loadNotificationSettingsView,
      TIER_CAPABILITIES: (await import("@/config/capabilities")).TIER_CAPABILITIES,
    };
    const { db } = mods;

    const r = await db
      .from("organizations")
      .insert({ name: `${RUN_TAG} recv`, timezone: "Asia/Tokyo", currency_code: "JPY", country_code: "JP", default_locale: "ko" })
      .select("id")
      .single();
    if (r.error) throw new Error(r.error.message);
    ORG_R = r.data.id;
    createdOrgs.push(ORG_R);
    const e = await db
      .from("organizations")
      .insert({ name: `${RUN_TAG} empty`, timezone: "America/New_York", currency_code: "USD", country_code: "US", default_locale: "en" })
      .select("id")
      .single();
    if (e.error) throw new Error(e.error.message);
    ORG_E = e.data.id;
    createdOrgs.push(ORG_E);

    // 오늘(도쿄) 12:00 · 23:00 — 실제 날짜를 써서 DB now() 와 같은 날에 둔다.
    const tokyoDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    NOON = new Date(`${tokyoDay}T12:00:00+09:00`);
    NIGHT = new Date(`${tokyoDay}T23:00:00+09:00`);
    today = await mods.attendanceOperatingDate(ORG_R, NOON);

    // 단계 · 언어 3 × 3
    await createUser("adminKo", ORG_R, "admin", "ko");
    await createUser("managerJa", ORG_R, "manager", "ja");
    await createUser("staffEn", ORG_R, "staff", "en");
    await createUser("reporter", ORG_R, "staff", "ko");
    // 빠져야 하는 사람
    await createUser("suspendedMgr", ORG_R, "manager", "ko", { status: "suspended" });
    await createUser("bannedMgr", ORG_R, "manager", "ko", { banned: true });
    await createUser("operatorMgr", ORG_R, "manager", "ko");
    const op = await db.from("platform_admins").insert({ user_id: m.operatorMgr.id, is_active: true }).select("id").single();
    if (op.error) throw new Error(`platform_admins: ${op.error.message}`);
    operatorRowId = op.data.id;
    // 18칸 — 매니저 6명(방식 3 × 근무 중/아님)
    for (const style of ["all", "on_duty", "important"] as const) {
      for (const duty of ["on", "off"] as const) {
        const key = `m_${style}_${duty}`;
        await createUser(key, ORG_R, "manager", "en");
        await setPref(m[key].id, "*", { delivery_style: style });
      }
    }
    // 모두 웹 푸시 구독(가짜 주소) — 빠져야 하는 사람도 구독은 있다(구독이 있어도 안 받아야 함).
    for (const mem of Object.values(m)) {
      const sub = await db.from("push_subscriptions").insert({
        organization_id: ORG_R,
        user_id: mem.id,
        endpoint: `https://push.example.invalid/${RUN_TAG}/${mem.id}`,
        p256dh: "test-p256dh",
        auth: "test-auth",
      });
      if (sub.error) throw new Error(`sub: ${sub.error.message}`);
    }

    // 빈 회사 — 어드민 1명(데이터 0)
    const emptyAdmin = await mods.db.auth.admin.createUser({
      email: `${RUN_TAG}-emptyadmin@example.invalid`,
      password: `pw-${RUN_TAG}-empty-X9!`,
      email_confirm: true,
    });
    if (emptyAdmin.error || !emptyAdmin.data.user) throw new Error(emptyAdmin.error?.message);
    createdUsers.push(emptyAdmin.data.user.id);
    await db.from("profiles").upsert({ id: emptyAdmin.data.user.id, name: "ZzEmptyAdmin", phone_number: fakePhone(), preferred_language: "en" });
    const em = await db
      .from("memberships")
      .insert({ organization_id: ORG_E, user_id: emptyAdmin.data.user.id, role: "office_admin", tier: "admin", status: "active" });
    if (em.error) throw new Error(em.error.message);
    m.emptyAdmin = { id: emptyAdmin.data.user.id, tier: "admin", lang: "en", name: "ZzEmptyAdmin" };
  }, 120_000);

  afterAll(async () => {
    if (!mods) return;
    const { db } = mods;
    if (operatorRowId) await db.from("platform_admins").delete().eq("id", operatorRowId);
    for (const org of createdOrgs) {
      // cascade 가 없는 표가 있어도 남지 않게 먼저 지운다.
      await db.from("notification_deliveries").delete().eq("organization_id", org);
      await db.from("notifications").delete().eq("organization_id", org);
      await db.from("notification_acks").delete().eq("organization_id", org);
      await db.from("attendance_sessions").delete().eq("organization_id", org);
      const del = await db.from("organizations").delete().eq("id", org);
      if (del.error) console.error("[n5] org cleanup failed", del.error.message);
    }
    for (const id of createdUsers) {
      await db.from("profiles").delete().eq("id", id);
      const del = await db.auth.admin.deleteUser(id);
      if (del.error) console.error("[n5] user cleanup failed", del.error.message);
    }
  }, 120_000);

  // ───────────────────────── 1) 받기 시험 ─────────────────────────

  it("받는 사람 — 단계 · 권한대로, 정지 · 차단 · 운영자 · 보낸 사람은 빠짐 (근무 시간 · 아무도 출근 안 함 → ② 전원)", async () => {
    await clockOutAll();
    const ev = event("order.requested", { payload: { orderId: "x", orderTitle: "t", buildingName: "b", itemCount: 1, urgent: false } });
    const res = await mods.enqueueNotification(mods.db, { ...ev.input, now: NOON });
    expect(res.status).toBe("queued");
    const got = await deliveredFor(ev.sourceId);
    expect(got.has(m.adminKo.id)).toBe(true);
    expect(got.has(m.managerJa.id)).toBe(true);
    expect(got.has(m.staffEn.id)).toBe(false); // 스태프 = order_processor 없음
    expect(got.has(m.reporter.id)).toBe(false); // 보낸 사람
    expect(got.has(m.suspendedMgr.id)).toBe(false);
    expect(got.has(m.bannedMgr.id)).toBe(false);
    expect(got.has(m.operatorMgr.id)).toBe(false);

    const leave = event("leave.requested", { payload: { requestId: "x", applicantName: "ZzreporterPerson", leaveType: "annual", startDate: today, endDate: today, daysCount: 1 } });
    const lr = await mods.enqueueNotification(mods.db, { ...leave.input, now: NOON });
    expect(lr.status).toBe("queued");
    const lgot = await deliveredFor(leave.sourceId);
    expect([...lgot.keys()].sort()).toEqual([m.adminKo.id]); // leave.approve = 어드민만
  });

  it("18칸 — 방식 × 근무 중 × 급함/보통/요약 (근무 시간, 3명 출근)", async () => {
    await clockOutAll();
    await clockIn([m.m_all_on.id, m.m_on_duty_on.id, m.m_important_on.id]);
    const cells: Record<string, Record<string, boolean>> = {};
    const record = (col: string, got: Map<string, { push: boolean; digest: boolean }>) => {
      for (const style of ["all", "on_duty", "important"]) {
        for (const duty of ["on", "off"]) {
          const key = `m_${style}_${duty}`;
          const row = got.get(m[key].id);
          (cells[col] ??= {})[key] = Boolean(row?.push);
          if (col === "digest") expect(row?.digest, key).toBe(true);
          expect(row, `${col} ${key} 앱 안`).toBeTruthy();
        }
      }
    };

    // 급함 — checkin.staff_check(★ · 잠금 아님) ② 단계(권한 전원)
    const urgent = event("checkin.staff_check", { payload: { propertyKey: "nope" } });
    const ur = await mods.enqueueNotification(mods.db, { ...urgent.input, now: NOON }, { step: 2 });
    expect(ur.status).toBe("queued");
    record("urgent", await deliveredFor(urgent.sourceId));

    // 보통 — order.requested(2순위, 회사 기본 앱 안)
    const normal = event("order.requested");
    expect((await mods.enqueueNotification(mods.db, { ...normal.input, now: NOON })).status).toBe("queued");
    record("normal", await deliveredFor(normal.sourceId));

    // 요약 — 회사가 order.requested 를 「아침에 한 번에」
    await setOrg("order.requested", { digest: true });
    const digest = event("order.requested");
    expect((await mods.enqueueNotification(mods.db, { ...digest.input, now: NOON })).status).toBe("queued");
    record("digest", await deliveredFor(digest.sourceId));
    await clearOrg("order.requested");

    expect(cells).toEqual({
      urgent: { m_all_on: true, m_all_off: true, m_on_duty_on: true, m_on_duty_off: false, m_important_on: true, m_important_off: true },
      normal: { m_all_on: true, m_all_off: true, m_on_duty_on: false, m_on_duty_off: false, m_important_on: false, m_important_off: false },
      digest: { m_all_on: false, m_all_off: false, m_on_duty_on: false, m_on_duty_off: false, m_important_on: false, m_important_off: false },
    });
  });

  it("사건별 개인 「푸시 켬」은 방식보다 먼저 · 「끔」은 이 사건에서 빠짐 · 회사 잠금은 개인 끔을 무시", async () => {
    await clockOutAll();
    await setPref(m.m_important_off.id, "order.requested", { push: true });
    await setPref(m.m_all_off.id, "order.requested", { mode: "off" });
    const ev = event("order.requested");
    await mods.enqueueNotification(mods.db, { ...ev.input, now: NOON });
    const got = await deliveredFor(ev.sourceId);
    expect(got.get(m.m_important_off.id)?.push).toBe(true);
    expect(got.has(m.m_all_off.id)).toBe(false);

    await setOrg("order.requested", { locked: true });
    const ev2 = event("order.requested");
    await mods.enqueueNotification(mods.db, { ...ev2.input, now: NOON });
    expect((await deliveredFor(ev2.sourceId)).has(m.m_all_off.id)).toBe(true);
    await clearOrg("order.requested");
    await mods.db.from("notification_preferences").delete().eq("organization_id", ORG_R).eq("event_key", "order.requested");
  });

  it("회사 끔 → 아무도 안 받음, 잠금이면 끔을 무시", async () => {
    await setOrg("order.requested", { enabled: false });
    const ev = event("order.requested");
    const res = await mods.enqueueNotification(mods.db, { ...ev.input, now: NOON });
    expect(res).toMatchObject({ status: "skipped", reason: "suppressed" });
    await setOrg("order.requested", { enabled: false, locked: true });
    const ev2 = event("order.requested");
    expect((await mods.enqueueNotification(mods.db, { ...ev2.input, now: NOON })).status).toBe("queued");
    await clearOrg("order.requested");
  });

  it("조용한 시간 — 푸시만 멈춤, 잠금 사건은 근무 시간 안이면 울림", async () => {
    await clockOutAll();
    await setPref(m.m_all_off.id, "*", { delivery_style: "all", quiet_start: "11:00", quiet_end: "13:00" });
    const ev = event("order.requested");
    await mods.enqueueNotification(mods.db, { ...ev.input, now: NOON });
    const got = await deliveredFor(ev.sourceId);
    expect(got.get(m.m_all_off.id)).toMatchObject({ inApp: true, push: false });
    expect(got.get(m.m_all_on.id)?.push).toBe(true);

    // 🔒 maintenance.urgent — 근무 시간 + 조용한 시간 → 그래도 푸시(② 단계 전원에서 확인)
    const mu = event("maintenance.urgent", { payload: { maintenanceId: randomUUID(), buildingName: "B1", roomLabel: "101", isBuildingOnly: false } });
    await mods.enqueueNotification(mods.db, { ...mu.input, now: NOON }, { step: 2 });
    expect((await deliveredFor(mu.sourceId)).get(m.m_all_off.id)?.push).toBe(true);
    await setPref(m.m_all_off.id, "*", { delivery_style: "all", quiet_start: null, quiet_end: null });
  });

  it("★ 넘기기 maintenance.urgent — ① 근무 중 → 10분 뒤 ② 권한 전원 → ③ 어드민, 사건 줄 · 대기 분 · 확인하면 멈춤", async () => {
    await clockOutAll();
    await clockIn([m.m_on_duty_on.id]);
    const maintenanceId = randomUUID();
    const ev = event("maintenance.urgent", { payload: { maintenanceId, buildingName: "B1", roomLabel: "101", isBuildingOnly: false } });
    const res = await mods.enqueueNotification(mods.db, { ...ev.input, now: NOON });
    expect(res.status).toBe("queued");
    if (res.status !== "queued") return;
    expect(res.plan.urgent).toMatchObject({ step: 1, nextStep: 2, escalateAfterMinutes: 10 });
    const step1 = await deliveredFor(ev.sourceId);
    expect([...step1.keys()]).toEqual([m.m_on_duty_on.id]);

    const ackRead = async () =>
      (await mods.db.from("notification_acks").select("*").eq("organization_id", ORG_R).eq("incident_key", res.incidentKey!).single()).data!;
    let ack = await ackRead();
    expect(ack).toMatchObject({ current_step: 1, next_step: 2, escalation_minutes: 10 });

    // 대기 분 — DB 함수(넘기기 크론이 쓰는 것)
    const wait1 = await mods.db.rpc("notification_step_wait_minutes", { p_current_step: 1, p_escalation_minutes: 10, p_escalation_minutes_final: ack.escalation_minutes_final ?? 10 });
    expect(wait1.data).toBe(10);
    // 9분 전 시작 → 아직 아님, 11분 전 → 때가 됨(전역 크론 RPC 대신 내 회사 줄만 같은 식으로 본다)
    const isDue = async (minutesAgo: number) => {
      await mods.db.from("notification_acks").update({ step_started_at: new Date(Date.now() - minutesAgo * 60_000).toISOString() }).eq("id", ack.id);
      const row = await ackRead();
      const wait = await mods.db.rpc("notification_step_wait_minutes", {
        p_current_step: row.current_step,
        p_escalation_minutes: row.escalation_minutes!,
        p_escalation_minutes_final: row.escalation_minutes_final ?? row.escalation_minutes!,
      });
      return new Date(row.step_started_at).getTime() + (wait.data as number) * 60_000 <= Date.now();
    };
    expect(await isDue(9)).toBe(false);
    expect(await isDue(11)).toBe(true);

    ack = await ackRead();
    expect(await mods.escalateIncident(mods.db, ack, new Date(NOON.getTime() + 11 * 60_000))).toBe(true);
    const step2 = await deliveredFor(ev.sourceId);
    for (const key of ["adminKo", "managerJa", "m_all_on", "m_all_off", "m_on_duty_off", "m_important_on", "m_important_off"]) {
      expect(step2.has(m[key].id), key).toBe(true);
    }
    for (const key of ["staffEn", "reporter", "suspendedMgr", "bannedMgr", "operatorMgr"]) expect(step2.has(m[key].id), key).toBe(false);
    // 같은 사람 두 번 안 받음
    const dup = await mods.db.from("notifications").select("id").eq("organization_id", ORG_R).eq("source_id", ev.sourceId).eq("recipient_user_id", m.m_on_duty_on.id);
    expect(dup.data?.length).toBe(1);
    ack = await ackRead();
    expect(ack).toMatchObject({ current_step: 2, next_step: 3 });
    // 잠금 사건은 근무 중에만 방식(off 근무)도 울림
    expect(step2.get(m.m_on_duty_off.id)?.push).toBe(true);

    // 매니저가 확인 → 다음 단계 없음(크론이 다시 집지 않음)
    sessionState.session = { organization: { id: ORG_R, name: "x" }, user: { id: m.managerJa.id, orgTier: "manager" }, capabilities: [...mods.TIER_CAPABILITIES.manager], supportMode: null };
    const acked = await mods.actions.acknowledgeNotificationIncident(res.incidentKey!);
    expect(acked).toMatchObject({ ok: true, acknowledged: true });
    ack = await ackRead();
    expect(ack.next_step).toBeNull();
    expect(ack.acked_by).toBe(m.managerJa.id);
    expect(ack.acked_at).not.toBeNull(); // 크론(notification_due_escalations)은 acked_at is null · next_step 있음만 집는다
  });

  it("★ 받은 적 없는 사람은 확인 못 함 · ③ 어드민 단계로 넘김", async () => {
    await clockOutAll();
    await clockIn([m.m_on_duty_on.id]);
    const ev = event("maintenance.urgent", { payload: { maintenanceId: randomUUID(), buildingName: "B1", roomLabel: "101", isBuildingOnly: false } });
    const res = await mods.enqueueNotification(mods.db, { ...ev.input, now: NOON });
    if (res.status !== "queued") throw new Error("not queued");
    sessionState.session = { organization: { id: ORG_R, name: "x" }, user: { id: m.staffEn.id, orgTier: "staff" }, capabilities: [...mods.TIER_CAPABILITIES.staff], supportMode: null };
    const denied = await mods.actions.acknowledgeNotificationIncident(res.incidentKey!);
    expect(denied.ok).toBe(false);

    const read = async () => (await mods.db.from("notification_acks").select("*").eq("organization_id", ORG_R).eq("incident_key", res.incidentKey!).single()).data!;
    await mods.escalateIncident(mods.db, await read(), NOON);
    await mods.escalateIncident(mods.db, await read(), NOON);
    const row = await read();
    expect(row).toMatchObject({ current_step: 3, next_step: null });
  });

  it("★ 근무 시간 밖 — 회사 기본(요약): 푸시 없음 · 넘기기 없음 · 요약 표시, 회사가 「푸시」로 바꾸면 울림", async () => {
    await clockOutAll();
    const ev = event("maintenance.urgent", { payload: { maintenanceId: randomUUID(), buildingName: "B1", roomLabel: "101", isBuildingOnly: false } });
    const res = await mods.enqueueNotification(mods.db, { ...ev.input, now: NIGHT });
    if (res.status !== "queued") throw new Error("not queued");
    expect(res.plan.urgent?.nextStep).toBeNull();
    const got = await deliveredFor(ev.sourceId);
    expect(got.size).toBeGreaterThan(0);
    for (const [, row] of got) expect(row).toMatchObject({ push: false, digest: true });

    await setOrg("*", { off_hours_urgent: "push" });
    const ev2 = event("maintenance.urgent", { payload: { maintenanceId: randomUUID(), buildingName: "B1", roomLabel: "101", isBuildingOnly: false } });
    const res2 = await mods.enqueueNotification(mods.db, { ...ev2.input, now: NIGHT });
    if (res2.status !== "queued") throw new Error("not queued");
    expect(res2.plan.urgent).toMatchObject({ step: 2, nextStep: 3 });
    expect((await deliveredFor(ev2.sourceId)).get(m.adminKo.id)?.push).toBe(true);
    await clearOrg("*");
  });

  it("★ guest_message.stalled — 손님 메시지 알림 저장 · 근무 중 수신자 · 단계별 대기 5분 → 10분", async () => {
    await clockOutAll();
    await clockIn([m.m_on_duty_on.id]);
    const ev = event("guest_message.stalled", { payload: { conversationId: randomUUID(), minutes: 10 } });
    const res = await mods.enqueueNotification(mods.db, { ...ev.input, now: NOON });
    if (res.status !== "queued") throw new Error(`not queued ${JSON.stringify(res)}`);
    expect(res.plan.urgent).toMatchObject({ step: 1, nextStep: 2, escalateAfterMinutes: 5, escalationMinutes: 5, escalationMinutesFinal: 10 });
    const ack = (await mods.db.from("notification_acks").select("*").eq("organization_id", ORG_R).eq("incident_key", res.incidentKey!).single()).data!;
    expect(ack).toMatchObject({ current_step: 1, next_step: 2, escalation_minutes: 5, escalation_minutes_final: 10 });
    if (ack.escalation_minutes == null || ack.escalation_minutes_final == null) throw new Error("missing escalation minutes");
    for (const [step, minutes] of [[1, 5], [2, 10]] as const) {
      const wait = await mods.db.rpc("notification_step_wait_minutes", {
        p_current_step: step,
        p_escalation_minutes: ack.escalation_minutes,
        p_escalation_minutes_final: ack.escalation_minutes_final,
      });
      expect(wait.error).toBeNull();
      expect(wait.data).toBe(minutes);
    }
    const saved = await mods.db
      .from("notifications")
      .select("type, recipient_user_id")
      .eq("organization_id", ORG_R)
      .eq("source_id", ev.sourceId);
    expect(saved.error).toBeNull();
    expect(saved.data).toEqual([{ type: "guest_message_activity", recipient_user_id: m.m_on_duty_on.id }]);
    // 받는 사람 = 근무 중 ∩ guest_messages.reply+view(매니저) — 스태프 · 어드민(출근 안 함)은 ①에 없음
    expect([...(await deliveredFor(ev.sourceId)).keys()]).toEqual([m.m_on_duty_on.id]);
    await mods.db.from("notification_acks").update({ next_step: null }).eq("id", ack.id);
  });

  it("푸시 글 — 받는 사람 언어(ko · ja · en) · 잠금 화면에 사람 이름 · 손님 정보 없음", async () => {
    await clockOutAll();
    const sent: Array<{ endpoint: string; payload: { title: string; body: string; url: string; tag: string } }> = [];
    const sender = mods.createWebPushSender({
      config: { publicKey: "test-public", privateKey: "test-private", subject: "mailto:test@example.invalid" },
      send: async (sub, payload) => {
        sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
        return {};
      },
    });
    expect(sender).toBeTruthy();

    // ★ 수리(② 전원, 어드민 ko · 매니저 ja) + 퇴근 미등록(당사자 스태프 en) + 연차 신청(사람 이름 payload, 어드민 ko)
    const mu = event("maintenance.urgent", { payload: { maintenanceId: randomUUID(), buildingName: "B1", roomLabel: "101", isBuildingOnly: false } });
    await mods.enqueueNotification(mods.db, { ...mu.input, now: NOON }, { step: 2 });
    await mods.db.from("notification_acks").update({ next_step: null }).eq("organization_id", ORG_R);

    // 퇴근 미등록은 실제 크론 함수로 — 스태프 en 출근 중, 회사 시간 18:45
    await clockIn([m.staffEn.id]);
    const reminders = await mods.runAttendanceReminders(mods.db, { organizationId: ORG_R, now: new Date(NOON.getTime() + (6 * 60 + 45) * 60_000) });
    expect(reminders.remindersCreated).toBeGreaterThanOrEqual(1);
    const reminderRow = await mods.db
      .from("notifications")
      .select("id")
      .eq("organization_id", ORG_R)
      .eq("recipient_user_id", m.staffEn.id)
      .eq("type", "attendance_activity")
      .order("created_at", { ascending: false })
      .limit(1)
      .single();
    expect(reminderRow.error).toBeNull();

    const leave = event("leave.requested", { payload: { requestId: "r", applicantName: "ZzreporterPerson", leaveType: "annual", startDate: today, endDate: today, daysCount: 1 } });
    await setPref(m.adminKo.id, "leave.requested", { push: true });
    await mods.enqueueNotification(mods.db, { ...leave.input, now: NOON });
    await mods.db.from("notification_preferences").delete().eq("organization_id", ORG_R).eq("event_key", "leave.requested");

    const muRows = await deliveredFor(mu.sourceId);
    const leaveRows = await deliveredFor(leave.sourceId);
    const targets: Array<{ who: Member; notificationId: string; kind: "maintenance" | "reminder" | "leave" }> = [
      { who: m.adminKo, notificationId: muRows.get(m.adminKo.id)!.notificationId, kind: "maintenance" },
      { who: m.managerJa, notificationId: muRows.get(m.managerJa.id)!.notificationId, kind: "maintenance" },
      { who: m.staffEn, notificationId: reminderRow.data!.id, kind: "reminder" },
      { who: m.adminKo, notificationId: leaveRows.get(m.adminKo.id)!.notificationId, kind: "leave" },
    ];
    const allNames = Object.values(m).map((x) => x.name);
    for (const t of targets) {
      const delivery = await mods.db
        .from("notification_deliveries")
        .select("*")
        .eq("notification_id", t.notificationId)
        .eq("channel", "push")
        .single();
      expect(delivery.error, `${t.kind} ${t.who.lang} 대기열`).toBeNull();
      const before = sent.length;
      const result = await sender!(delivery.data!, mods.db);
      expect(result).toEqual({ ok: true });
      const msg = sent[before]!.payload;
      const copy = mods.getDictionary(t.who.lang).mobile.notifications;
      if (t.kind === "maintenance") {
        expect(msg.title).toBe(copy.maintenanceUrgentTitle);
        expect(msg.body).toContain("101");
      } else if (t.kind === "leave") {
        expect(msg.body).toBe(copy.fallbackBody);
      } else {
        expect(msg.body).not.toBe("");
      }
      for (const name of allNames) {
        expect(msg.title, `${t.kind} title`).not.toContain(name);
        expect(msg.body, `${t.kind} body`).not.toContain(name);
      }
      expect(msg.url.startsWith("/")).toBe(true);
    }
    // 언어별로 제목이 다름(같은 수리 사건 ko ≠ ja)
    const muTitles = sent.slice(0, 2).map((s) => s.payload.title);
    expect(new Set(muTitles).size).toBe(2);
    await clockOutAll();
  });

  it("아침 요약 — 「요약으로」 받은 알림이 있는 사람만, 회사 시간 기준 · 같은 날 두 번 안 보냄", async () => {
    await clockOutAll();
    await setOrg("order.requested", { digest: true });
    const ev = event("order.requested");
    await mods.enqueueNotification(mods.db, { ...ev.input, now: NOON });
    await clearOrg("order.requested");
    const morning = new Date(NOON.getTime() + 24 * 60 * 60_000 - 3 * 60 * 60_000 - 50 * 60_000); // 다음 날 08:10
    const first = await mods.runMorningSummary(mods.db, { now: morning, organizationId: ORG_R });
    expect(first.failed).toBe(0);
    expect(first.sent).toBeGreaterThan(0);
    const again = await mods.runMorningSummary(mods.db, { now: morning, organizationId: ORG_R });
    expect(again.sent).toBe(0);
    expect(again.failed).toBe(0);
  });

  // ───────────────────────── 2) 빈 회사 시험 ─────────────────────────

  const nyNoon = () => new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date())}T12:00:00-05:00`);

  function emptySession() {
    return {
      organization: { id: ORG_E, name: `${RUN_TAG} empty` },
      user: { id: m.emptyAdmin.id, orgTier: "admin" as const },
      capabilities: [...mods.TIER_CAPABILITIES.admin],
      supportMode: null,
      enabledFeatures: [],
    };
  }

  it("빈 회사(데이터 0) — 아침 요약 · 매일 확인 · 퇴근 미등록 크론이 오류 없이 · 보낼 것 없음", async () => {
    const ny8 = new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date())}T08:10:00-05:00`);
    const summary = await mods.runMorningSummary(mods.db, { now: ny8, organizationId: ORG_E });
    expect(summary.failed).toBe(0);
    expect(summary.failedOrganizations ?? 0).toBe(0);
    expect(summary.sent).toBe(0);
    const daily = await mods.runNotificationDailyChecks(mods.db, { organizationId: ORG_E, now: ny8 });
    expect(daily.failed).toBe(0);
    expect(daily.orgErrors ?? 0).toBe(0);
    const reminders = await mods.runAttendanceReminders(mods.db, { organizationId: ORG_E, now: ny8 });
    expect(reminders.remindersFailed).toBe(0);
    expect(reminders.openSessions).toBe(0);
  });

  it("빈 회사 — 기본 받는 사람 계산(어드민 1명)", async () => {
    const sourceId = randomUUID();
    const res = await mods.enqueueNotification(mods.db, {
      organizationId: ORG_E,
      eventKey: "leave.requested",
      actorUserId: null,
      href: "/mobile/attendance/leave",
      sourceType: "n5_test",
      sourceId,
      dedupeKey: `n5:empty:${sourceId}`,
      payload: { requestId: "x", applicantName: null, leaveType: "annual", startDate: "2026-12-14", endDate: "2026-12-14", daysCount: 1 },
    });
    expect(res.status).toBe("queued");
    if (res.status === "queued") expect(res.plan.recipients.map((r) => r.userId)).toEqual([m.emptyAdmin.id]);
    const urgent = await mods.enqueueNotification(mods.db, {
      organizationId: ORG_E,
      eventKey: "maintenance.urgent",
      actorUserId: null,
      href: "/mobile/requests/maintenance/x",
      sourceType: "n5_test",
      sourceId: randomUUID(),
      dedupeKey: `n5:empty:mu:${sourceId}`,
      now: nyNoon(),
      payload: { maintenanceId: "x", buildingName: "B", roomLabel: "1", isBuildingOnly: false },
    });
    // 근무 중 없음 → ② 권한 전원(어드민) → 푸시 닿는 사람 0명(구독 없음) → ③ 어드민, 넘기기 끝
    if (urgent.status === "queued") {
      expect(urgent.plan.recipients.map((r) => r.userId)).toEqual([m.emptyAdmin.id]);
      expect(urgent.plan.urgent?.nextStep ?? null).toBeNull();
    } else {
      expect(urgent.status).toBe("queued");
    }
  });

  it("빈 회사 — 설정 화면 읽기(줄 0개) · 저장 액션 · 다시 읽기", async () => {
    const session = emptySession();
    const view0 = await mods.loadNotificationSettingsView(session as never);
    expect(view0.personal.storedStyle).toBeNull();
    expect(view0.personal.style).toBe("important");
    expect(view0.company).not.toBeNull();
    expect(view0.company!.memberCount).toBe(1);
    expect(view0.company!.adminCount).toBe(1);
    expect(view0.company!.wide.offHoursUrgent).toBe("digest");
    expect(view0.company!.events.length).toBeGreaterThan(0);

    sessionState.session = session;
    expect(await mods.actions.saveNotificationDeliveryStyle({ style: "all" })).toEqual({ ok: true });
    expect(await mods.actions.saveNotificationQuietHours({ quietStart: "22:00", quietEnd: "07:00" })).toEqual({ ok: true });
    expect(await mods.actions.saveNotificationPreference({ eventKey: "leave.requested", mode: "digest" })).toEqual({ ok: true });
    expect(
      await mods.actions.saveNotificationCompanySettings({
        events: [{ eventKey: "order.requested", urgency: "digest" }],
        wide: { offHoursUrgent: "push", workDayStart: "08:00", workDayEnd: "17:00", morningSummaryTime: "07:30" },
      }),
    ).toEqual({ ok: true });

    const view1 = await mods.loadNotificationSettingsView(session as never);
    expect(view1.personal).toMatchObject({ storedStyle: "all", style: "all", quietStart: "22:00", quietEnd: "07:00" });
    expect(view1.personal.events.find((e) => e.key === "leave.requested")?.mode).toBe("digest");
    expect(view1.company!.wide).toMatchObject({ offHoursUrgent: "push", workDayStart: "08:00", workDayEnd: "17:00", morningSummaryTime: "07:30", changed: true });

    // 되돌리기
    expect(await mods.actions.saveNotificationCompanySettings({ reset: ["order.requested"], wide: { offHoursUrgent: "digest", workDayStart: null, workDayEnd: null, morningSummaryTime: null } })).toEqual({ ok: true });
    const view2 = await mods.loadNotificationSettingsView(session as never);
    expect(view2.company!.wide.changed).toBe(false);
  });

});
