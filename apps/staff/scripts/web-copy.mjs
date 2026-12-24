// 웹 사전 · 메뉴 설정에서 앱이 그대로 쓰는 문구만 뽑는다(메뉴 이름 · 로그인 화면 · 막힌 계정 · 점검 · 회사 바꾸기).
// 손으로 베끼지 않는다 — `npm run gen:copy` 가 src/i18n/webCopy.generated.ts 를 쓰고,
// src/i18n/__tests__/webCopy.test.ts 가 웹과 달라지면 실패한다. 앱 번들에는 이 파일이 들어가지 않는다(node 전용).
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const webSrc = resolve(here, '../../../src') + '/';

let hooked = false;
function hookWebAlias() {
  if (hooked) return;
  hooked = true;
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier.startsWith('@/')) {
        const base = webSrc + specifier.slice(2);
        for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
          if (existsSync(candidate)) return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
      }
      return nextResolve(specifier, context);
    },
  });
}

const LOCALES = ['ko', 'ja', 'en'];

/** 웹 사전에서 가져올 문구: 앱 키 → 웹 사전 경로. */
const PICKS = {
  // 로그인 화면
  welcomeTitle: 'auth.email.welcomeTitle',
  loginSubtitle: 'auth.email.loginSubtitle',
  emailLabel: 'auth.emailLabel',
  emailPlaceholder: 'auth.emailPlaceholder',
  passwordLabel: 'auth.email.passwordLabel',
  passwordPlaceholder: 'auth.email.passwordPlaceholder',
  forgot: 'auth.email.forgot',
  loginCta: 'auth.email.loginCta',
  showPassword: 'auth.email.showPassword',
  hidePassword: 'auth.email.hidePassword',
  captchaPrompt: 'auth.email.captchaPrompt',
  captchaUnavailable: 'auth.email.appCaptchaUnavailable',
  back: 'auth.email.back',
  languageSelector: 'auth.languageSelector',
  noAccount: 'auth.entry.noAccount',
  signUpEmail: 'auth.entry.signUpEmail',
  // 로그인 오류
  errGeneric: 'auth.errors.generic',
  errMissingEmail: 'auth.errors.missing_email',
  errMissingPassword: 'auth.errors.missing_password',
  errInvalid: 'auth.errors.invalid_credentials',
  errEmailNotConfirmed: 'auth.errors.email_not_confirmed',
  errIpLimited: 'auth.errors.login_ip_limited',
  errTooMany: 'auth.errors.too_many_attempts',
  errCaptchaRequired: 'auth.errors.captcha_required',
  errCaptchaFailed: 'auth.errors.captcha_failed',
  // 잠긴 · 막힌 계정
  lockedEyebrow: 'auth.locked.eyebrow',
  lockedTitle: 'auth.locked.title',
  lockedBody: 'auth.locked.body',
  lockedResetCta: 'auth.locked.resetCta',
  lockedAdminNote: 'auth.locked.adminNote',
  suspendedEyebrow: 'auth.blocked.suspendedEyebrow',
  suspendedTitle: 'auth.blocked.suspendedTitle',
  suspendedBody: 'auth.blocked.suspendedBody',
  removedEyebrow: 'auth.blocked.removedEyebrow',
  removedTitle: 'auth.blocked.removedTitle',
  removedBody: 'auth.blocked.removedBody',
  disabledEyebrow: 'auth.blocked.disabledEyebrow',
  disabledTitle: 'auth.blocked.disabledTitle',
  disabledBody: 'auth.blocked.disabledBody',
  altLogin: 'auth.blocked.disabledAltLogin',
  operatorOnlyTitle: 'mobile.unavailableTitle',
  operatorOnlyBody: 'mobile.unavailableBody',
  // 연결 · 점검 · 업데이트
  networkEyebrow: 'auth.errs.networkEyebrow',
  networkTitle: 'auth.errs.networkTitle',
  networkBody: 'auth.errs.networkBody',
  retry: 'auth.errs.networkCta',
  pauseLoginTitle: 'servicePause.loginTitle',
  pauseLoginBody: 'servicePause.loginBody',
  pauseTitle: 'servicePause.screenTitle',
  pauseBody: 'servicePause.defaultBody',
  errorTitle: 'appShell.errorTitle',
  errorBody: 'appShell.errorBody',
  offlineTitle: 'appShell.offlineTitle',
  updateTitle: 'appShell.updateTitle',
  updateBody: 'appShell.updateBody',
  updateAction: 'appShell.updateAction',
  // 틀
  menu: 'common.menu',
  close: 'common.close',
  cancel: 'common.cancel',
  tabBarLabel: 'common.tabBarLabel',
  editBottomBar: 'common.editBottomBar',
  expandMenu: 'common.expandMenu',
  collapseMenu: 'common.collapseMenu',
  accountSettings: 'common.accountSettings',
  account: 'common.account',
  notifications: 'navigation.utility.notifications',
  logout: 'common.logout',
  logoutConfirmTitle: 'common.logoutConfirmTitle',
  logoutConfirmBody: 'common.logoutConfirmBody',
  // 회사 바꾸기
  myProfile: 'orgSwitch.myProfile',
  switchCompany: 'orgSwitch.switchCompany',
  chooseCompany: 'orgSwitch.chooseCompany',
  moreCount: 'orgSwitch.moreCount',
  switching: 'orgSwitch.switching',
  switchFailed: 'orgSwitch.failed',
  switchUnavailable: 'orgSwitch.unavailable',
  tierAdmin: 'mobile.notifications.events.tierNames.admin',
  tierManager: 'mobile.notifications.events.tierNames.manager',
  tierStaff: 'mobile.notifications.events.tierNames.staff',
};

/** 손님 메시지 화면(R2-3) — 웹 사전 `guestMessages` 에서 그대로 가져오는 키. */
const GM_KEYS = [
  'title',
  'filterStatus',
  'filterBuilding',
  'filterAwaiting',
  'filterAwaitingCount',
  'filterSnoozed',
  'filterDone',
  'filterAll',
  'buildingAll',
  'filterChannel',
  'channelAll',
  'channelOtherFilter',
  'waitMinutes',
  'waitHours',
  'waitHoursOnly',
  'waitDays',
  'stateDone',
  'stateSnoozedUntil',
  'prefixGuest',
  'prefixReply',
  'attachmentOnly',
  'photoLabel',
  'photoAlt',
  'photoOpen',
  'photoLoadFailed',
  'photoUnavailable',
  'photoClose',
  'photoSentAlt',
  'outboxQueuedShort',
  'outboxFailedShort',
  'outboxUncertainShort',
  'directNoReply',
  'statusInquiry',
  'statusInquiryLong',
  'statusRequest',
  'statusConfirmed',
  'statusNew',
  'statusCancelled',
  'statusStaying',
  'statusCheckinToday',
  'statusOther',
  'channelAirbnb',
  'channelBooking',
  'channelExpedia',
  'channelAgoda',
  'channelVrbo',
  'channelDirect',
  'channelOther',
  'guestUnknown',
  'waitedFor',
  'waitedDays',
  'snoozedUntil',
  'doneState',
  'dayToday',
  'dayYesterday',
  'translatedTag',
  'internalNote',
  'sentLabel',
  'sendingLabel',
  'queuedLabel',
  'failedLabel',
  'uncertainLabel',
  'cancelledLabel',
  'errDirectBooking',
  'errUnknownChannel',
  'errRejected',
  'errInvalidBooking',
  'errPhotoChannel',
  'errBookingNotSendable',
  'errPhotoUnavailable',
  'errRateLimited',
  'errNotConfigured',
  'errOther',
  'panelLabel',
  'dates',
  'nights',
  'nightOne',
  'guests',
  'adults',
  'children',
  'guestsTotal',
  'channel',
  'language',
  'bookingNumber',
  'beds24Number',
  'unknownValue',
  'emptyAwaitingTitle',
  'emptyAwaitingBody',
  'emptyOtherTitle',
  'emptyOtherBody',
  'pickConversation',
  'loadFailed',
  'loadFailedBody',
  'retryLoad',
  'searchLabel',
  'searchPlaceholder',
  'searchClear',
  'searchLoading',
  'searchTooShort',
  'searchEmptyTitle',
  'searchEmptyBody',
  'searchFailed',
  'searchCount',
  'searchMore',
  'searchRecentOnly',
  'searchMatched',
  'searchHitName',
  'searchHitBooking',
  'searchHitPlace',
  'searchHitPhone',
  'searchHitEmail',
  'searchHitMessage',
  'notFound',
  'noMessages',
  'bookingInfo',
  'attachments',
  'authorBy',
  'listLabel',
  'listLoadingMore',
  'listLoadMore',
  'listEnd',
  'listMoreFailed',
  'threadLabel',
  'loading',
  'forbidden',
  'autoPanelTitle',
  'autoPanelEmpty',
  'autoRunScheduled',
  'autoRunPaused',
  'autoRunBlocked',
  'autoRunQueued',
  'autoRunSent',
  'autoRunFailed',
  'autoRunUncertain',
  'autoRunCancelled',
  'autoSkipDirect',
  'autoSkipUnknown',
  'autoSkipPast',
  'autoSkipNoBody',
  'varGuestName',
  'varCheckin',
  'varCheckout',
  'varNights',
  'varGuests',
  'varBuilding',
  'varRoom',
  'varEntryShared',
  'varEntryRoom',
  'fieldCheckIn',
  'fieldCheckOut',
  'fieldWifiName',
  'fieldWifiPassword',
  'fieldDirections',
  'fieldLuggage',
  'fieldParking',
  'fieldTrash',
  'fieldFreeText',
  'queuedHint',
  'queuedHintDisabled',
  'photoOpenOriginal',
];
/** 손님 메시지 화면이 다른 묶음에서 가져오는 문구: 앱 키 → 웹 사전 경로. */
const GM_EXTRA = { handoffMark: 'handoffs.inboxMark', offlineTitle: 'appShell.offlineTitle', offlineBody: 'appShell.offlineBody', back: 'auth.email.back' };

function at(tree, path) {
  let node = tree;
  for (const key of path.split('.')) node = node?.[key];
  if (typeof node !== 'string' || !node) throw new Error(`웹 사전에 문구가 없다: ${path}`);
  return node;
}

/** 웹 소스에서 앱용 문구를 뽑는다. 결과는 정렬된 순수 JSON. */
export async function buildWebCopy() {
  hookWebAlias();
  const [{ dictionaries }, navigation, { sidebarLabels }] = await Promise.all([
    import(pathToFileURL(`${webSrc}lib/i18n.ts`).href),
    import(pathToFileURL(`${webSrc}config/navigation.ts`).href),
    import(pathToFileURL(`${webSrc}lib/sidebar-i18n.ts`).href),
  ]);
  const items = new Map();
  for (const item of [...navigation.customizableBottomNavItems, navigation.mobileNavBugs, navigation.mobileNavComplaints]) {
    items.set(item.id, item);
  }
  const out = {};
  for (const locale of LOCALES) {
    const text = {};
    for (const [key, path] of Object.entries(PICKS)) text[key] = at(dictionaries[locale], path);
    const nav = {};
    for (const id of [...items.keys()].sort()) {
      const item = items.get(id);
      nav[id] = { label: navigation.getNavigationLabel(item, locale), tabLabel: navigation.getNavigationTabLabel(item, locale) };
    }
    const groups = {};
    for (const key of ['rooms', 'guests', 'work', 'people', 'ops', 'settings', 'profile']) {
      const label = sidebarLabels[locale]?.[key];
      if (typeof label !== 'string' || !label) throw new Error(`웹 묶음 이름이 없다: ${locale}.${key}`);
      groups[key] = label;
    }
    const gm = {};
    for (const key of GM_KEYS) gm[key] = at(dictionaries[locale], `guestMessages.${key}`);
    for (const [key, path] of Object.entries(GM_EXTRA)) gm[key] = at(dictionaries[locale], path);
    out[locale] = { text, nav, groups, gm };
  }
  return out;
}

export function renderWebCopy(copy) {
  return [
    '// 자동으로 만든 파일 — 손으로 고치지 않는다. 웹 문구가 바뀌면 `npm run gen:copy`.',
    '// 출처: src/lib/i18n.ts · src/config/navigation.ts · src/lib/sidebar-i18n.ts (scripts/web-copy.mjs 의 PICKS).',
    `export const webCopy = ${JSON.stringify(copy, null, 2)} as const;`,
    '',
  ].join('\n');
}
