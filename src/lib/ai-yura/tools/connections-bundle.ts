/**
 * 유라 연결 · 자동화 · AI 설정 보기 묶음(Y5-9a) — 문서 51c 「Y5-9a 에서 정한 세부」. 읽기만(연결 · 켜고 끄기 · 시험 발송은 화면에서만).
 *
 * - **묶음 넷은 문이 다르다**(화면과 같다): 연결 = `integrations.read` · 자동화 = `ops_admin.access`(둘 다 관리자 웹 접근도) ·
 *   AI 설정 = `guest_messages.view`(대시보드는 관리자 웹 접근도) · 자동 응답 = 같은 권한이지만 **모바일 화면이 없어** 대시보드에서만.
 * - 받는 곳은 서비스 이름으로 도구를 나누지 않는다 — 「알림 채널」 하나로 보고 서비스는 자료(`service`)로 준다.
 * - 웹훅 주소 · 끝자리 · 토큰 · 오류 글은 로더가 넘기지 않는다. 까닭은 종류로만.
 */
import { hasAdminWebAccess, type Capability } from "@/config/capabilities";
import { AUTOMATION_JOB_KEYS, isAutomationJobKey } from "@/lib/automation/jobs";
import { isRealIsoDate } from "@/lib/iso-date-param";
import { hasOrganizationContext } from "@/lib/session-context";
import { ymdShift } from "@/lib/tokyo-date";
import type { YuraEvidenceRef } from "../chat/chat-model";
import { YURA_USAGE_RANGES, type YuraAutomationArgs, type YuraLinkProblem, type YuraUsageRange } from "./connections-types";
import { refuse } from "./core-bundle";
import { YURA_MATERIAL_NOTE } from "./guest-messages-bundle";
import type { YuraBundle, YuraTool, YuraToolContext, YuraToolResult } from "./types";

export const CHANNELS_MAX = 30;
export const CHANNEL_EVENTS_MAX = 40;
export const AUTOMATION_RANGE_DAYS_MAX = 31;
const DEFAULT_DAYS = 7;

const compact = <T extends Record<string, unknown>>(row: T) => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null && value !== undefined && value !== "" && value !== false)) as Partial<T>;
const answer = (data: Record<string, unknown>, evidence: YuraEvidenceRef[]): YuraToolResult => ({ data, evidence, ok: true });
const seen = ({ surface, today }: YuraToolContext, kind: string, path: string, label = today): YuraEvidenceRef[] => [{ href: `/${surface}${path}`, kind, label }];
const problem = (value: YuraLinkProblem | null) => (value ? compact(value) : undefined);

type Input = Record<string, unknown>;
type Door = { adminWeb: "always" | "dashboard"; dashboardOnly?: boolean; key: Capability };
const CONNECTIONS: Door = { adminWeb: "always", key: "integrations.read" };
const AUTOMATION: Door = { adminWeb: "always", key: "ops_admin.access" };
const AI: Door = { adminWeb: "dashboard", key: "guest_messages.view" };
const AUTO_REPLY: Door = { ...AI, dashboardOnly: true };
/** 문(화면과 같다) → 모르는 열쇠. */
function gate(input: Input, { session, surface }: YuraToolContext, door: Door, known: readonly string[] = []): YuraToolResult | null {
  if (session.supportMode || !hasOrganizationContext(session)) return refuse("no_permission");
  if (door.dashboardOnly && surface !== "admin") return refuse("no_permission");
  if ((door.adminWeb === "always" || surface === "admin") && !hasAdminWebAccess(session)) return refuse("no_permission");
  if (!session.capabilities.includes(door.key)) return refuse("no_permission");
  return Object.keys(input).some((key) => !known.includes(key)) ? refuse("invalid_input") : null;
}

/** 회사의 「오늘」 은 로더가 안다 — 여기서는 어느 시간대에서도 앞날인 날만 거른다. */
function automationArgs(input: Input, today: string): YuraAutomationArgs | null {
  const { from, job, to } = input;
  if (job !== undefined && !(typeof job === "string" && isAutomationJobKey(job))) return null;
  for (const day of [from, to]) if (day !== undefined && !(typeof day === "string" && isRealIsoDate(day) && day <= ymdShift(today, 1))) return null;
  const args: YuraAutomationArgs = job === undefined ? {} : { job };
  if (typeof to === "string") args.to = to;
  if (typeof from === "string") {
    const latest = ymdShift(today, 1);
    const end = args.to ?? (ymdShift(from, DEFAULT_DAYS - 1) < latest ? ymdShift(from, DEFAULT_DAYS - 1) : latest);
    if (from > end || ymdShift(from, AUTOMATION_RANGE_DAYS_MAX - 1) < end) return null;
    Object.assign(args, { from, to: end });
  }
  return args;
}

/** 이 묶음에서 회사 사람이 붙인 글이 오는 칸까지. */
const MATERIAL_NOTE = `${YURA_MATERIAL_NOTE} Here the same goes for receiver, host, buildings and title fields, and for the names of channels, webhooks and messenger workspaces.`;
const PLATFORM_LINK_NOTE = "This company's bookings arrive through a connection the platform prepared, so the screen shows it as not connected although bookings do come in. Say exactly that; never say bookings have stopped.";
const PLATFORM_BROKEN_NOTE = "This company uses a booking connection the platform prepared, and that connection is not working now, so new bookings do not come in through it. The company cannot fix it on the screen; tell them to contact platform support.";
const LINK_BROKEN_NOTE = "The booking connection is broken and must be reconnected, so there is no usage to show. Do not say the usage is 0, and do not say there is no connection.";
const NO_LINK_NOTE = "No booking connection, so there is no usage to show. Do not say the usage is 0.";
const UNREADABLE_NOTE = "The parts in unreadable could not be read just now. Their state is unknown: say so, and never say they are off, missing or fine.";
const unreadable = (...parts: string[]) => ({ unreadable: parts, unreadableNote: UNREADABLE_NOTE });
/** `consent` 하나로는 AI 가 도는 회사(옛 판에 동의)와 돌지 않는 회사(동의 없음)가 갈리지 않는다. */
const consentNote = (consent: string) =>
  consent === "old_version"
    ? "The company agreed to an older version of the overseas processing terms. AI still works, but a person should agree to the new version."
    : "The company has not agreed to the overseas processing terms, so AI does not work until a person agrees.";
const PROBLEM_NOTE = "lastProblem.kind is only the kind of problem (other = unknown kind). solved means it worked again after that, so do not call it a current problem.";
const CHANNEL_NOTE = "An event without buildings goes for every building, and without language in companyLanguage. buildings none_left: every chosen building was deleted, so nothing is sent for it. onlyWhen limits it to bookings that match (amounts in currencyCode). A channel that is not `on` does not receive its events.";

const RUN = {
  async integration_status(input, ctx, loaders) {
    const refused = gate(input, ctx, CONNECTIONS);
    if (refused) return refused;
    const found = await loaders.integrationStatus(ctx.session);
    if (!found.ok) return refuse(found.error);
    const { booking } = found;
    return answer(
      {
        booking: {
          state: booking.state,
          links: booking.links.map((link) => ({ ...compact(link), lastProblem: problem(link.lastProblem) })),
          ...compact({ guestMessagesUseBookingLink: booking.guestMessagesUseBookingLink, runsOnPlatformLink: booking.runsOnPlatformLink }),
          ...(booking.liveUpdates ? { liveUpdates: { setUp: booking.liveUpdates.setUp, ...compact({ lastSignalAt: booking.liveUpdates.lastSignalAt }) } } : {}),
        },
        ...(found.messengers === "unreadable"
          ? unreadable("messengers")
          : { messengers: found.messengers.map((item) => ({ ...compact(item), lastProblem: problem(item.lastProblem), missingPermissions: item.missingPermissions })) }),
        ...(booking.runsOnPlatformLink ? { platformLinkNote: booking.state === "reconnect" ? PLATFORM_BROKEN_NOTE : PLATFORM_LINK_NOTE } : {}),
        note: PROBLEM_NOTE,
        timeZone: found.timeZone,
        materialNote: MATERIAL_NOTE,
      },
      seen(ctx, "integrations", "/settings/integrations"),
    );
  },

  async notification_channels(input, ctx, loaders) {
    const refused = gate(input, ctx, CONNECTIONS);
    if (refused) return refused;
    const found = await loaders.notificationChannels(ctx.session);
    if (!found.ok) return refuse(found.error);
    return answer(
      {
        channels: found.channels.slice(0, CHANNELS_MAX).map((channel) => ({
          name: channel.name,
          service: channel.service,
          state: channel.state,
          ...compact({ bookingDetails: channel.bookingDetails, lastProblem: problem(channel.lastProblem), lastSentAt: channel.lastSentAt }),
          events: channel.events.slice(0, CHANNEL_EVENTS_MAX).map((event) => ({
            title: event.title,
            ...compact({ buildings: event.buildings === "all" ? null : event.buildings, language: event.language === found.companyLanguage ? null : event.language, onlyWhen: event.onlyWhen }),
          })),
          ...(channel.events.length > CHANNEL_EVENTS_MAX ? { eventsOmitted: channel.events.length - CHANNEL_EVENTS_MAX } : {}),
        })),
        channelsOmitted: Math.max(0, found.channels.length - CHANNELS_MAX),
        companyLanguage: found.companyLanguage,
        currencyCode: found.currencyCode,
        unfinished: found.unfinished,
        note: `${CHANNEL_NOTE} ${PROBLEM_NOTE}`,
        timeZone: found.timeZone,
        materialNote: MATERIAL_NOTE,
      },
      seen(ctx, "integrations", "/settings/integrations"),
    );
  },

  async webhook_delivery_status(input, ctx, loaders) {
    const refused = gate(input, ctx, CONNECTIONS);
    if (refused) return refused;
    const found = await loaders.webhookStatus(ctx.session);
    if (!found.ok) return refuse(found.error);
    return answer(
      {
        from: found.from,
        to: found.to,
        webhooks: found.webhooks.map((hook) => {
          const { failureKindsCapped, ...counts } = hook.last7Days;
          return { ...compact(hook), last7Days: { ...counts, ...compact({ failureKindsCapped }) }, lastFailure: problem(hook.lastFailure) };
        }),
        rejectedToday: found.rejectedToday,
        timeZone: found.timeZone,
        materialNote: MATERIAL_NOTE,
      },
      seen(ctx, "integrations", "/settings/integrations", `${found.from} ~ ${found.to}`),
    );
  },

  async automation_status(input, ctx, loaders) {
    const refused = gate(input, ctx, AUTOMATION, ["from", "job", "to"]);
    if (refused) return refused;
    const args = automationArgs(input, ctx.today);
    if (!args) return refuse("invalid_input");
    const found = await loaders.automationStatus(ctx.session, args);
    if (!found.ok) return refuse(found.error);
    return answer(
      {
        today: found.today,
        from: found.from,
        to: found.to,
        jobs: found.jobs.map((job) => ({
          job: job.job,
          on: job.on,
          sendTime: job.sendTime,
          weekdays: job.weekdays,
          retryUntil: job.retryUntil,
          ...compact({ dueNow: job.dueNow, lastSentAt: job.lastSentAt, nextSendAt: job.nextSendAt, resendsOnChange: job.resendsOnChange }),
          receivers: job.receivers,
          results: job.results,
          reasons: job.reasons,
        })),
        runs: found.runs.map(compact),
        runsOmitted: found.runsOmitted,
        bookingData: compact(found.bookingData),
        timeZone: found.timeZone,
        materialNote: MATERIAL_NOTE,
      },
      seen(ctx, "automation", "/ops/automation", `${found.from} ~ ${found.to}`),
    );
  },

  async connection_usage(input, ctx, loaders) {
    const refused = gate(input, ctx, AUTOMATION, ["range"]);
    if (refused) return refused;
    const { range = "today" } = input;
    if (!(YURA_USAGE_RANGES as readonly unknown[]).includes(range)) return refuse("invalid_input");
    const found = await loaders.connectionUsage(ctx.session, range as YuraUsageRange);
    if (!found.ok) return refuse(found.error);
    const evidence = seen(ctx, "automation", "/ops/automation");
    if (!found.connected) return answer({ connected: false, state: found.state, note: found.state === "reconnect" ? LINK_BROKEN_NOTE : NO_LINK_NOTE }, evidence);
    const { limit, needsReconnect, pausedUntil, recordedAt, refillsAt, remaining, state, ...used } = found;
    return answer(
      {
        connected: true,
        ...compact({ needsReconnect }),
        range,
        since: used.since,
        used: { total: used.total, bySource: used.bySource, byFeature: used.byFeature },
        now: { state, limit, ...compact({ pausedUntil, recordedAt, refillsAt, remaining }) },
        pausesToday: used.pausesToday,
      },
      evidence,
    );
  },

  async ai_settings_status(input, ctx, loaders) {
    const refused = gate(input, ctx, AI);
    if (refused) return refused;
    const found = await loaders.aiSettingsStatus(ctx.session, ctx.surface);
    if (!found.ok) return refuse(found.error);
    const { month, percentOfLimit, counts } = found.usage;
    return answer(
      {
        status: found.status,
        ...(found.status === "consent" ? { statusNote: consentNote(found.consents.overseasProcessing) } : {}),
        ...compact({ pausedAt: found.pausedAt, setupCompletedAt: found.setupCompletedAt }),
        setupStep: found.setupStep,
        consents: found.consents,
        usage: { month, ...(percentOfLimit === null ? {} : { percentOfLimit }), counts },
        ...(found.pastImport === undefined ? {} : found.pastImport === "unreadable" ? unreadable("pastImport") : { pastImport: found.pastImport ? compact(found.pastImport) : "never" }),
        timeZone: found.timeZone,
      },
      seen(ctx, "ai_settings", "/settings/ai"),
    );
  },

  async auto_reply_status(input, ctx, loaders) {
    const refused = gate(input, ctx, AUTO_REPLY);
    if (refused) return refused;
    const found = await loaders.autoReplyStatus(ctx.session);
    if (!found.ok) return refuse(found.error);
    return answer(
      {
        state: found.state,
        notSendingBecause: found.notSendingBecause,
        ...compact({ pausedAt: found.pausedAt, startedAt: found.startedAt }),
        waiting: found.waiting,
        today: found.today,
        topics: found.topics.map((topic) => ({ ...compact(topic), samples: topic.samples, ...(topic.matchPct === null ? {} : { matchPct: topic.matchPct, reaskPct: topic.reaskPct }) })),
        thresholds: found.thresholds,
        buildings: found.buildings,
        conditions: { channels: found.channels, hours: found.hours, stages: found.stages, waitMinutes: found.waitMinutes },
        timeZone: found.timeZone,
        materialNote: MATERIAL_NOTE,
      },
      seen(ctx, "auto_reply", "/ai-replies/auto"),
    );
  },
} satisfies Record<string, YuraTool["run"]>;

const NO_INPUT = { additionalProperties: false, properties: {}, type: "object" } as const;
const READ = { guard: "loader", outside: "none", permissionSource: "db", risk: "read", secretOutput: false } as const;
const NOT_SAID = "Addresses, tokens and raw error text are never available.";

const INTEGRATION_TOOLS: YuraTool[] = [
  {
    ...READ,
    action: "src/lib/beds24/integration-status.ts#readBeds24Connections",
    capability: ["integrations.read", "admin_web.access"],
    capabilityMode: "all",
    description: `Is the company connected to its booking service and messenger services: state (connected, reconnect = broken and a person must reconnect, off = not connected), last time it worked, last problem. booking.state is reconnect when any link is broken; links shows which one. booking.liveUpdates = instant booking updates; setUp without lastSignalAt means no signal has arrived yet. missingPermissions = number of messenger permissions still missing. This reads the last saved state and does not test the connection now. ${NOT_SAID}`,
    input_schema: NO_INPUT,
    name: "integration_status",
    run: RUN.integration_status,
  },
  {
    ...READ,
    action: "src/lib/notification-channels/subscription-view.ts#channelSubscriptionViews",
    capability: ["integrations.read", "admin_web.access"],
    capabilityMode: "all",
    description: `Which company notification goes to which channel (messenger channels and webhooks in one list; service says which service). Not booking channels, and not a person's own notification settings. state: on, failing = the channel cannot be reached, needs_channel = no channel chosen yet, reconnect = the service is disconnected, off = nothing is sent, paused = stopped by a person, paused_auto = stopped after failures, unknown. bookingDetails = booking alerts include guest name and amount. unfinished = webhooks not finished setting up. For webhooks, lastSentAt may be a test send. ${NOT_SAID}`,
    input_schema: NO_INPUT,
    name: "notification_channels",
    run: RUN.notification_channels,
  },
  {
    ...READ,
    action: "src/lib/ai-yura/chat/connections-loaders.ts#readWebhookDeliveryStatus",
    capability: ["integrations.read", "admin_web.access"],
    capabilityMode: "all",
    description: `Webhook sending over the last 7 days per webhook: total, failed, failure kinds (http_404 = the receiver answered 404; timeout, connect_failed, address_not_allowed, invalid_url, other), waitingRetry = will be tried again, why it is paused, last failure (solved = it worked after that). failureKindsCapped = kinds cover only the newest failures. rejectedToday = not sent today because the daily limit was reached (whole company). Test sends are not counted, but lastSuccessAt may be a test send. ${NOT_SAID}`,
    input_schema: NO_INPUT,
    name: "webhook_delivery_status",
    run: RUN.webhook_delivery_status,
  },
];

const DATE = (description: string) => ({ description, pattern: "^\\d{4}-\\d{2}-\\d{2}$", type: "string" });
const AUTOMATION_TOOLS: YuraTool[] = [
  {
    ...READ,
    action: "src/lib/automation/data.ts#loadJobs",
    capability: ["ops_admin.access", "admin_web.access"],
    capabilityMode: "all",
    description:
      "Scheduled automations: daily_report = daily operations report, cleaning_list = cleaning and setup list. on/off, send time, weekdays (1 = Monday ... 7 = Sunday), next send, who receives it, and results in a period: sent, failed, skipped, in_progress. lastSentAt = last time it was really sent, in any period. dueNow = inside today's sending window and not sent yet. No nextSendAt and no dueNow = nothing is scheduled. Reason kinds: gate_stale = booking data was too old, channel_missing / no_destination = no receiver, interrupted = stopped while sending, http_500 = the service answered 500, other = unknown, correction_pending = the list changed and changes are being collected before one corrected send (normal, not a problem). results count every run in the period; runs lists the newest ones. bookingData: stale = the next report may be held back, reconnect = the booking connection is broken, not_connected = none; needsReconnect = the connection has an error and must be reconnected, even if state is fresh. The message text is not available here. Turning on, changing and sending are done on the screen.",
    input_schema: {
      additionalProperties: false,
      properties: {
        from: DATE("First day, company date. Default: 7 days up to `to`."),
        job: { description: "Only this automation. Default: all.", enum: [...AUTOMATION_JOB_KEYS], type: "string" },
        to: DATE(`Last day. Default: today. At most ${AUTOMATION_RANGE_DAYS_MAX} days.`),
      },
      type: "object",
    },
    name: "automation_status",
    run: RUN.automation_status,
  },
  {
    ...READ,
    action: "src/lib/beds24/credit-usage-read.ts#getBeds24CreditDetail",
    capability: ["ops_admin.access", "admin_web.access"],
    capabilityMode: "all",
    description:
      "Credits used on the booking connection (the service allows a limited number per 5 minutes; credits are not money). used = credits in the range by source (staff, automatic, outside = used by other programs on the same account) and feature. now = the latest known balance: state ok / warn / stop / unknown, remaining of limit, refillsAt, pausedUntil = calls are resting until then. needsReconnect = the connection has an error and must be reconnected. pausesToday = how often calls had to rest today. Who used them is not available here.",
    input_schema: { additionalProperties: false, properties: { range: { description: "now = the current 5 minutes. Default: today.", enum: [...YURA_USAGE_RANGES], type: "string" } }, type: "object" },
    name: "connection_usage",
    run: RUN.connection_usage,
  },
];

const AI_TOOLS: YuraTool[] = [
  {
    ...READ,
    action: "src/lib/ai/ai-settings-model.ts#aiSettingsStatus",
    capability: ["guest_messages.view"],
    description:
      "The company's AI: status new = never set up, resume = setup unfinished, on, paused = stopped by a person, withdrawn = stopped because consent was withdrawn, pausedConsent = stopped and consent is needed, consent = see statusNote (AI may still work), capReached = this month's limit is used up, capZero = the limit is 0. Consents, usage this month (percentOfLimit and how many times each feature was used; money amounts are not available, percentOfLimit missing = no limit to compare with; autoReplies counts AI runs, not replies sent to guests), and importing past conversations (never = not done; shown on the dashboard only). This is not the auto-reply status: use auto_reply_status when you have it, otherwise say it is on the dashboard. Changing settings or consent is done on the screen by a person.",
    input_schema: NO_INPUT,
    name: "ai_settings_status",
    run: RUN.ai_settings_status,
  },
];

const AUTO_REPLY_TOOLS: YuraTool[] = [
  {
    ...READ,
    action: "src/lib/ai/auto-reply-server.ts#loadAutoReplyView",
    capability: ["guest_messages.view", "admin_web.access"],
    capabilityMode: "all",
    description:
      "AI auto-reply to guests. state on alone does not mean AI sends by itself: it does only when notSendingBecause is empty, for topics with mode auto, in buildings that are on. monthly_limit_reached = the AI limit is used up or 0. Topic mode: off, draft = suggestion only, confirm = staff checks then sends, auto = sent after waitMinutes. Topic state: ready, collecting = too few comparisons, low_match = often differs from staff answers, high_reask = guests ask again, no_answer = no approved answer, staff_only. matchPct = same as the staff answer, reaskPct = guest asked again, samples = comparisons, thresholds = needed for auto. stopped = the system moved it back to staff check. waiting = replies waiting now; waiting.sendsByItself go out only when notSendingBecause is empty. today = answered by AI / handed to staff. Guest text and answers are not available here.",
    input_schema: NO_INPUT,
    name: "auto_reply_status",
    run: RUN.auto_reply_status,
  },
];

/** 회사가 이은 서비스가 아닌 것 — 객실의 와이파이 · 전화 연결, 옆방과 이어진 객실 이야기. */
const NOT_A_SERVICE = {
  en: ["wifi", "wi-fi", "internet", "phone", "tv", "bluetooth", "connecting room", "connected room", "door lock", "smart lock", "kiosk", "tablet", "printer", "remote control", "boiler", "air con", "flight", "train"],
  ja: ["wi-fi", "wifi", "ネット", "電話", "テレビ", "客室", "部屋", "ドアロック", "スマートロック", "キオスク", "タブレット", "プリンタ", "リモコン", "ボイラー", "給湯", "エアコン", "フライト", "電車"],
  ko: ["와이파이", "wifi", "wi-fi", "인터넷", "전화", "티비", "블루투스", "객실", "옆 방", "옆방", "도어락", "도어록", "키오스크", "태블릿", "프린터", "리모컨", "리모콘", "보일러", "에어컨", "항공", "비행기"],
} as const;
const NOT_CARD = { en: ["credit card", "guest"], ja: ["カード", "ゲスト", "お客"], ko: ["카드", "손님", "고객"] } as const;

export const YURA_INTEGRATIONS_BUNDLE: YuraBundle = {
  allCapability: ["integrations.read", "admin_web.access"],
  anyCapability: [],
  defaultLevel: "read",
  excludeKeywords: NOT_A_SERVICE,
  key: "integrations",
  keywords: {
    en: ["integration", "connection", "connected", "disconnect", "reconnect", "webhook", "slack", "zapier", "notification channel", "notifications go", "go to which channel", "alerts go", "notification sent to", "beds24 work", "beds24 ok", "beds24 down"],
    ja: ["接続", "連携", "webhook", "ウェブフック", "slack", "スラック", "zapier", "通知チャンネル", "どの通知", "通知はどこ", "通知の送信先", "beds24は正常", "beds24は大丈夫", "beds24は動"],
    ko: ["연결 잘", "연결 상태", "연결됐", "연결되", "연결돼", "연결 끊", "연결이 끊", "연결 안", "연결 문제", "연결 오류", "연동", "웹훅", "webhook", "슬랙", "slack", "zapier", "재피어", "알림 채널", "어떤 알림", "알림이 어디", "알림 어디로", "알림은 어디", "알림 받는", "새 예약 알림", "연결 정상", "연결 괜찮", "beds24 잘", "beds24 괜찮", "beds24 정상"],
  },
  screens: ["/admin/settings/integrations", "/mobile/settings/integrations"],
  summary: "Company connections: booking service and messenger connection state, which notification goes to which channel, webhook delivery results",
  surfaces: ["admin", "mobile"],
  tools: INTEGRATION_TOOLS,
};

export const YURA_AUTOMATION_BUNDLE: YuraBundle = {
  allCapability: ["ops_admin.access", "admin_web.access"],
  anyCapability: [],
  defaultLevel: "read",
  excludeKeywords: NOT_CARD,
  key: "automation",
  keywords: {
    en: ["automation", "automated", "scheduled report", "operations report", "scheduled send", "daily report go", "daily report sent", "daily report be sent", "cleaning list go", "cleaning list sent", "cleaning list be sent", "credits", "credit usage", "connection usage"],
    ja: ["自動化", "定時レポート", "定時配信", "運営レポート", "清掃リストは送", "清掃リストはいつ送", "清掃リストの送信", "清掃リストの配信", "クレジット", "接続の使用量"],
    ko: ["자동화", "정시 리포트", "정시 발송", "운영 리포트", "일일 리포트", "청소 명단 자동", "청소 명단 언제", "청소 명단 나갔", "청소 명단 안 왔", "청소 명단 보내", "청소 리스트 자동", "청소 리스트 언제", "청소 리스트 나갔", "청소 리스트 안 왔", "청소 리스트 보내", "셋팅 명단", "세팅 명단", "크레딧", "연결 사용량"],
  },
  screens: ["/admin/ops/automation", "/mobile/ops/automation"],
  summary: "Scheduled automations (daily operations report, cleaning list): on or off, next send, recent results; credits used on the booking connection",
  surfaces: ["admin", "mobile"],
  tools: AUTOMATION_TOOLS,
};

export const YURA_AI_SETTINGS_BUNDLE: YuraBundle = {
  anyCapability: ["guest_messages.view"],
  defaultLevel: "read",
  // 대화 하나의 AI 는 「답장 AI」, 가져오기 이력은 「지식베이스 관리」 묶음이 답한다.
  excludeKeywords: { en: ["import history", "this conversation", "this chat", "conversations with", "conversation with"], ja: ["取り込み履歴", "この会話", "このチャット"], ko: ["가져오기 이력", "가져오기 기록", "이 대화", "이 채팅", "이 손님"] },
  key: "ai_settings",
  keywords: {
    en: ["ai setting", "ai setup", "ai usage", "ai consent", "ai limit", "ai budget", "ai enabled", "much ai", "import past conversation", "importing past conversation", "conversation import"],
    ja: ["ai設定", "aiの設定", "ai利用", "aiの利用", "aiの使用", "aiの同意", "ai同意", "aiの上限", "aiは今月", "aiをどれ", "過去の会話の取", "会話の取り込"],
    ko: ["ai 설정", "ai 세팅", "ai 이번 달", "ai 사용", "ai 얼마나", "ai 동의", "ai 한도", "ai 켜", "ai 멈", "지난 대화 가져", "과거 대화 가져", "대화 가져오"],
  },
  screens: ["/admin/settings/ai", "/mobile/settings/ai"],
  summary: "The company's AI settings: on or paused, consents, this month's usage percent, importing past conversations",
  surfaces: ["admin", "mobile"],
  tools: AI_TOOLS,
};

export const YURA_AUTO_REPLY_BUNDLE: YuraBundle = {
  allCapability: ["guest_messages.view", "admin_web.access"],
  anyCapability: [],
  defaultLevel: "read",
  key: "auto_reply",
  keywords: {
    en: ["auto reply", "auto-reply", "auto replies", "auto-replies", "autoreply", "automatic repl", "automatically repl", "replies automatically", "ai auto-send", "ai auto send"],
    ja: ["自動応答", "自動返信", "自動回答", "aiの自動送信", "ai自動送信"],
    ko: ["자동 응답", "자동응답", "자동 답변", "자동답변", "자동 답장", "자동으로 답", "ai 자동 발송"],
  },
  screens: ["/admin/ai-replies/auto"],
  summary: "AI auto-reply to guests: whether it sends by itself and why not, topic scores and modes, replies waiting",
  surfaces: ["admin"],
  tools: AUTO_REPLY_TOOLS,
};
