/**
 * 「채널 추가」를 어디서 열었는지에 따라 정하는 규칙(연동 목록 개편 ③) — PC 오른쪽 패널 · 왼쪽 목록 칠하기 · 「취소」 갈 곳.
 * - `service=slack`(Slack 화면 안) = Slack 2단계(채널 → 받을 알림). 채널 설정을 못 읽어도 내리지 않는다 — 채널을 고른 뒤
 *   `router.refresh()` 한 번이 실패하면 흐름이 사라지며 방금 만든 `automation.ch_*` 자리를 지우던 것(마지막 설정으로 이어 간다 — `keptSlackSetup`).
 *   보기 권한만이면 Slack 상세(`slack-hub` — 빈 오른쪽 칸이 아니게).
 * - `service=webhook`(웹훅 목록 안) = 웹훅 2단계(URL → 받을 알림). 한도 · 못 읽음은 여기서 보지 않는다 — 흐름이 처음 열릴 때 한 번만
 *   판정해(`addFlowStart`) 까닭을 보이고, 작성 중 새로 고침에 막힘으로 바뀌어도 흐름을 내리지 않는다(서명 키 · 초안을 잃지 않게, 56b §6).
 *   채널 설정을 못 읽은 것도 여기서 보지 않는다(흐름이 마지막 설정으로 이어 간다 — `keptWebhookConfig`). 권한이 없으면 웹훅 목록.
 * - 서비스 없음(옛 주소) = 서비스 선택부터 3단계 그대로.
 */
export type AddView = "service" | "slack" | "slack-hub" | "webhook" | "webhook-list";

export function addView(input: { service: string | undefined; canManage: boolean; settingsLoaded: boolean }): AddView | null {
  if (input.service === "webhook") return input.canManage ? "webhook" : "webhook-list";
  if (input.service === "slack") return input.canManage ? "slack" : "slack-hub";
  if (!input.canManage || !input.settingsLoaded) return null;
  return "service";
}

/** 왼쪽 목록에서 칠할 서비스 줄 — 웹훅에서 연 추가는 막혀도 웹훅 줄, 서비스 선택(옛 주소)은 아무 줄도 아니다. */
export function addViewService(view: AddView): "slack" | "webhook" | null {
  if (view === "webhook" || view === "webhook-list") return "webhook";
  return view === "slack" || view === "slack-hub" ? "slack" : null;
}

/** PC 왼쪽 목록에서 칠할 줄 — 오른쪽에 열린 것이 속한 서비스(웹훅 상세 · 웹훅 목록 → 웹훅, Slack 채널 → Slack, 추가 → `addViewService`). */
export function pcSelectedService(input: { webhookOpen: boolean; slackChannelOpen: boolean; view: AddView | null; selected: "slack" | "beds24" | null }): "slack" | "beds24" | "webhook" | null {
  if (input.webhookOpen) return "webhook";
  if (input.slackChannelOpen) return "slack";
  if (input.view) return addViewService(input.view);
  return input.selected;
}

/**
 * 「채널 추가」 흐름의 첫 화면.
 * - `slack-direct` / `webhook-direct` = 그 서비스 화면 안에서 연 2단계(첫 단추 「취소」).
 * - `webhook-blocked` / `slack-blocked` = 그 서비스 화면에서 열었는데 막힘(웹훅 한도 · 못 읽음, Slack 은 여는 순간 채널 설정을 못 읽음) — 까닭만 보인다.
 * - 웹훅 설정이 없으면(채널 설정을 못 읽음) Slack 길만.
 */
export type AddFlowStart = "slack-direct" | "slack-blocked" | "webhook-direct" | "webhook-blocked" | "slack" | "service";

export function addFlowStart(input: { hasWebhook: boolean; webhookOpens: boolean; slackDirect?: boolean; slackLoaded?: boolean; webhookDirect?: boolean }): AddFlowStart {
  if (input.slackDirect) return input.slackLoaded === false ? "slack-blocked" : "slack-direct";
  if (input.webhookDirect) return input.hasWebhook && input.webhookOpens ? "webhook-direct" : "webhook-blocked";
  return input.hasWebhook ? "service" : "slack";
}

/** 첫 단계 「취소」 뒤 갈 주소(PC). 서비스 선택(옛 3단계)에는 「취소」가 없다. */
export function addCancelHref(base: string, view: AddView): string | undefined {
  if (view === "slack" || view === "slack-hub") return `${base}?item=slack`;
  if (view === "webhook" || view === "webhook-list") return `${base}?item=webhooks`;
  return undefined;
}

/** 지금 그릴 화면 — 첫 화면(`start`) · 서비스 선택에서 고른 길 · 웹훅 설정이 있는지로 정한다. */
export type AddFlowScreen = "slack-direct" | "slack-blocked" | "webhook-direct" | "webhook-blocked" | "slack" | "webhook" | "service";

export function addFlowScreen(input: { start: AddFlowStart; service: "slack" | "webhook" | null; hasWebhook: boolean }): AddFlowScreen {
  if (input.start === "slack-direct" || input.start === "slack-blocked") return input.start;
  if (input.start === "webhook-direct" && input.hasWebhook) return "webhook-direct";
  if (input.start === "webhook-blocked") return "webhook-blocked";
  if (!input.hasWebhook) return "slack";
  return input.service ?? "service";
}

/**
 * 흐름이 열린 뒤 마지막으로 읽은 웹훅 설정 — 새로 고침에서 못 읽어 비거나(`undefined`) 웹훅만 못 읽어 `failed`(빈 목록)로 오면
 * 앞의 값을 그대로 쓴다(켜 둔 받을 알림이 0 으로 보이지 않게). 앞의 값도 실패였으면 새 값.
 */
export function keptWebhookConfig<T extends object>(previous: T | undefined, next: T | undefined): T | undefined {
  if (!next) return previous;
  if (loadFailed(next) && previous && !loadFailed(previous)) return previous;
  return next;
}

function loadFailed(config: object): boolean {
  return (config as { failed?: unknown }).failed === true;
}

/** Slack 2단계가 쓰는 채널 설정 조각(자리 · 묶음 · 알림 이름) — 새로 고침에서 채널 설정을 못 읽었으면 앞의 값을 쓴다. */
export function keptSlackSetup<T>(previous: T | undefined, next: T, loaded: boolean): T {
  return loaded || previous === undefined ? next : previous;
}
