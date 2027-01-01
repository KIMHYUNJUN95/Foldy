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
      // 웹 소스 안의 확장자 없는 상대 길(`./place-label`).
      if (specifier.startsWith('.') && context.parentURL?.startsWith(pathToFileURL(webSrc).href) && !/\.[a-z]+$/.test(specifier)) {
        const base = fileURLToPath(new URL(specifier, context.parentURL));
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
  welcomeLede: 'auth.console.welcomeLede',
  continueEmail: 'auth.entry.continueEmail',
  inviteNote: 'auth.entry.inviteNote',
  termsLink: 'auth.entry.termsLink',
  privacyLink: 'auth.entry.privacyLink',
  helpLink: 'auth.entry.helpLink',
  tabLogin: 'auth.email.tabLogin',
  tabSignup: 'auth.email.tabSignup',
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
  noAccount: 'auth.entry.noAccount',
  signUpEmail: 'auth.entry.signUpEmail',
  continueGoogle: 'auth.entry.continueGoogle',
  loginDivider: 'auth.divider',
  // 로그인 오류
  errGeneric: 'auth.errors.generic',
  errMissingEmail: 'auth.errors.missing_email',
  errInvalidEmail: 'auth.errors.invalid_email',
  errMissingPassword: 'auth.errors.missing_password',
  errInvalid: 'auth.errors.invalid_credentials',
  errGoogleFailed: 'auth.errors.google_signin_failed',
  errSignupDisabled: 'auth.errors.signup_disabled',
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
  // 로고 화면의 한 줄 소개
  splashTagline: 'mobile.splashTagline',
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
  // 떠 있는 유라(네이티브 화면 위) — 웹 유라와 같은 말
  yuraOpen: 'guestMessages.assist.yura.float.open',
  yuraShowAgain: 'guestMessages.assist.yura.float.showAgain',
  yuraHiddenToast: 'guestMessages.assist.yura.float.hiddenToast',
  yuraUndo: 'guestMessages.assist.yura.float.undo',
  // 회사 바꾸기
  myProfile: 'orgSwitch.myProfile',
  switchCompany: 'orgSwitch.switchCompany',
  chooseCompany: 'orgSwitch.chooseCompany',
  moreCount: 'orgSwitch.moreCount',
  // 메뉴 찾기 · 하단 탭 편집 · 빠른 실행
  menuSearch: 'common.menuSearch',
  menuSearchEmpty: 'common.menuSearchEmpty',
  clear: 'common.clear',
  tabEditTitle: 'common.tabEditTitle',
  tabEditSub: 'common.tabEditSub',
  tabEditAddable: 'common.tabEditAddable',
  tabEditDone: 'common.tabEditDone',
  tabEditRemove: 'common.tabEditRemove',
  bottomBarFull: 'common.bottomBarFull',
  bottomNavSaveFailed: 'common.bottomNavSaveFailed',
  quickTitle: 'mobile.homeQuickActionsTitle',
  quickCleaning: 'mobile.homeQuickLabels.cleaning',
  quickMaintenance: 'mobile.homeQuickLabels.maintenance',
  quickLostItem: 'mobile.homeQuickLabels.lostItem',
  quickOrder: 'mobile.homeQuickLabels.order',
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
  // 메시지 쓰기(R2-4)
  'channelHint',
  'channelHintTranslated',
  'sendTo',
  'replyLabelTranslate',
  'copyEmail',
  'photoAdd',
  'photoRemove',
  'photoUploading',
  'photoRetryUpload',
  'photoRetryShort',
  'photoRetryAria',
  'photoSeparateHint',
  'photoMax',
  'photoWaitUpload',
  'photoUploadFailed',
  'photoCancelled',
  'photoNoteBlocked',
  'photoTooLarge',
  'photoUnreadable',
  'photoDiscarded',
  'photoAttached',
  'snooze',
  'done',
  'reopen',
  'unsnooze',
  'viewOriginal',
  'viewTranslation',
  'translateOne',
  'translating',
  'translateFailed',
  'translateBudget',
  'translateConsent',
  'retry',
  'retryUncertainTitle',
  'retryUncertainBody',
  'retryUncertainConfirm',
  'confirmCancel',
  'errAssistPlaceholder',
  'errTooManyPhotos',
  'errPhotoMissing',
  'errPhotoTooLarge',
  'errPhotoType',
  'errCancelledHint',
  'replyLabel',
  'noteLabel',
  'replyPlaceholder',
  'notePlaceholder',
  'noteToggleShort',
  'translateToggle',
  'translateToggleGuest',
  'translateNone',
  'translateTargetLabel',
  'noteHint',
  'send',
  'saveNote',
  'sending',
  'previewTitle',
  'previewHint',
  'previewYourText',
  'sendTranslated',
  'sendOriginalInstead',
  'backToEdit',
  'translateFailedAsk',
  'previewTooLong',
  'translateBudgetAsk',
  'translateConsentAsk',
  'queuedToast',
  'queuedDisabledToast',
  'noteSaved',
  'tooLong',
  'actionFailed',
  'stale',
  'directBlocked',
  'unknownBlocked',
  'noEmail',
  'writeNote',
  'snoozeTitle',
  'snooze1h',
  'snooze3h',
  'snoozeTomorrow',
  'snoozeCustom',
  'snoozeDate',
  'snoozeTime',
  'snoozeApply',
  'snoozeInvalid',
  'snoozeTokyo',
  'snoozedToast',
  'doneToast',
  'reopenToast',
  'undo',
  'retryToast',
  'more',
  'liveNewMessages',
  // 메시지 쓰기 2차(R2-4) — 넣기 · 출입 번호 · 업무 만들기 · 받는 통로 멈춤
  'autoMessageLabel','checkNow','checkingNow','checkNowDone','checkNowSkipped','checkNowTooSoon','checkNowFailed',
  'stallLine','stallLineNever','stallLineChecked',
  'reasonPaused','reasonCooldown','reasonLowCredit','reasonMissingEnv','reasonToken','reasonRateLimited','reasonHttp','reasonRequest',
  'reasonMaxPages','reasonTimeBudget','reasonOther',
  'insertSaved','insertBuildingShort','insertBuildingTitle','insertSavedTitle','insertInLang','insertEmpty','insertNoBuilding',
  'insertStaffTitle','insertStaffNote','insertSavedEmpty','insertNoLang','insertMissingVars','insertLoadFailed',
  'accessCodesTitle','accessCodesHint','accessCodesShow','accessCodesHide','accessCodesEmpty','accessCodesFailed',
  'fieldWifi',
  'taskMake','taskKindsLabel','taskOnlyAllowed','taskNoKinds','taskSelectHint','taskSelectedTag','taskPickedCount','taskPickedNone',
  'taskPickMessages','taskSelectDone','taskSelectCancel','taskSelectAria','taskFieldPlace','taskFieldGuest','taskFromReservation',
  'taskFieldBuilding','taskFieldRoom','taskBuildingOnly','taskPickBuilding','taskPickRoom','taskFieldTitle','taskFieldItemName',
  'taskFieldBody','taskFieldMemo','taskFieldCategory','taskUrgent','taskUrgentStaying','taskPhotosInBeds24','taskSaveHint',
  'taskCreate','taskCreating','taskCreated','taskOpen','taskLinkFailed','taskErrMissingTitle','taskErrMissingBuilding',
  'taskErrInvalidRoom','taskClose','taskBack','taskGuestSaid','taskOriginal',
];
/**
 * 묶음째 가져오는 문구 — 앱 키는 점으로 이은 길(`assist.draft` · `aiState.topics.wifi`). `skip` 은 앱에 없는 가지.
 * `from` 이 없으면 `guestMessages` 아래.
 */
const GM_TREES = [
  { prefix: 'assist', skip: ['yura'] },
  { prefix: 'aiState', skip: ['refEvidenceOpen'] },
  { prefix: 'taskKind' },
  { prefix: 'taskKindHint' },
  { prefix: 'maintenanceCategory', from: 'maintenance.form.categories' },
  { prefix: 'lostCategory', from: 'lostFound.categoryLabels' },
];
/** 손님 메시지 화면이 다른 묶음에서 가져오는 문구: 앱 키 → 웹 사전 경로. */
const GM_EXTRA = { handoffMark: 'handoffs.inboxMark', offlineTitle: 'appShell.offlineTitle', offlineBody: 'appShell.offlineBody', back: 'auth.email.back' };

/** 네이티브 홈 — 웹 홈(src/app/mobile/page.tsx)이 쓰는 문구 그대로: 앱 키 → 웹 사전 경로. */
const HOME_PICKS = {
  title: 'mobile.homeTitle',
  clockTitle: 'attendance.pageTitle',
  clockBefore: 'mobile.homeClockBefore',
  clockWorking: 'attendance.ringWorking',
  clockOnBreak: 'attendance.ringOnBreak',
  clockIdleTitle: 'mobile.homeClockIdleTitle',
  clockIdleSub: 'mobile.homeClockIdleSub',
  clockIn: 'mobile.homeClockIn',
  clockOpenTitle: 'mobile.homeClockOpenTitle',
  clockOpenSub: 'mobile.homeClockOpenSub',
  clockBreakSub: 'mobile.homeClockBreakSub',
  clockOpenCta: 'mobile.homeClockOpenCta',
  clockSite: 'attendance.clockInSite',
  clockTime: 'attendance.clockInTime',
  noticeImportant: 'mobile.homeAnnouncementImportant',
  noticeTitle: 'mobile.homeAnnouncementTitle',
  stays: 'mobile.homeStatsSectionLabel',
  stayIn: 'mobile.homeStatsCheckIn',
  stayOut: 'mobile.homeStatsCheckOut',
  stayInToday: 'admin.stats.checkIns',
  stayOutToday: 'admin.stats.checkOuts',
  stayInEmpty: 'mobile.homeCheckInEmpty',
  stayOutEmpty: 'mobile.homeCheckOutEmpty',
  guestUnknown: 'mobile.homeGuestUnknown',
  cleaning: 'mobile.homeActiveTaskTitle',
  cleaningNone: 'mobile.homeActiveTaskNone',
  cleaningElapsed: 'mobile.homeActiveTaskElapsed',
  quick: 'mobile.homeQuickActionsTitle',
  log: 'mobile.homeTodayActivityTitle',
  logEmpty: 'mobile.homeActivityEmpty',
  loadError: 'mobile.homeSectionLoadError',
  retry: 'mobile.homeRetry',
  retrying: 'board.loadingMore',
  bandDismiss: 'platformNotice.dismiss',
  bandInfo: 'platformNotice.severityInfo',
  bandWarning: 'platformNotice.severityWarning',
  bandCritical: 'platformNotice.severityCritical',
  support: 'supportAccess.homeBand',
  supportMore: 'supportAccess.homeBandMore',
  supportOperator: 'supportAccess.operatorFallback',
  taskUnknown: 'cleaning.taskUnknown',
  // 건물 지도(관리자) — 웹 카드(dashboard-building-map.tsx)가 실제로 그리는 글만. 용어 표가 덮는 글은 아래 `mapTerm.*`.
  'map.title': 'admin.console.dhMapTitle',
  'map.live': 'admin.console.dhRealtime',
  'map.filterLabel': 'admin.console.dhMapFilterAria',
  'map.inout': 'admin.console.dhMapFilterInOut',
  'map.inN': 'admin.console.dhMapInN',
  'map.outN': 'admin.console.dhMapOutN',
  'map.inOutN': 'admin.console.dhMapInOutN',
  'map.full': 'mobile.calendarW.mapFull',
  'map.feedEmpty': 'admin.console.dhMapFeedEmpty',
  'map.now': 'admin.console.dhMapEvNow',
  'map.nights': 'admin.console.dhMapNights',
  'map.floors': 'admin.console.dhMapFloors',
  'map.roomsN': 'admin.console.dhMapRoomsN',
  'map.statIn': 'admin.console.dhMapStatIn',
  'map.statOut': 'admin.console.dhMapStatOut',
  'map.legStay': 'admin.console.dhMapLegStay',
  'map.legIn': 'admin.console.dhMapLegIn',
  'map.schedule': 'admin.console.dhMapSchedule',
  'map.schOut': 'admin.console.dhMapSchOut',
  'map.schIn': 'admin.console.dhMapSchIn',
  'map.schNone': 'admin.console.dhMapSchNone',
  'map.openCal': 'admin.console.dhMapOpenCal',
  'map.back': 'admin.console.dhMapBack',
};
/** 오늘 내 방 — 웹 화면(today-rooms-view.tsx)이 그리는 글만. 사전은 `cleaning-assign-i18n.ts`(웹 사전과 따로 있는 파일). 앱 키는 사전 키 그대로. */
const CLEANING_KEYS = [
  'todayTitle', 'staleHead', 'staleBody', 'staleHint', 'staleCleaned', 'staleNotCleaned', 'staleClosing', 'staleClosed',
  'staleAlreadyClosed', 'emptyTitle', 'emptyBodyCancelled', 'emptyBodyNone', 'emptyBodyWaiting', 'emptyBodyFree', 'tomorrowLine', 'goMyShift',
  'myOtherCleaning', 'changedLastNight', 'changedBody', 'allSkippedTitle', 'allSkippedBody', 'startAt', 'progressDone', 'stateProgressRoom',
  'nowRoom', 'restRooms', 'doneRooms', 'skippedRooms', 'matesHead', 'roomsN', 'upWaiting', 'upNone',
  'stateHeldRoom', 'stateResolvedRoom', 'stateChangedRoom', 'stateDoneRoom', 'stateWaitingRoom', 'taskLongStay', 'taskSimple', 'factCheckin',
  'factTask', 'factWith', 'factNote', 'factDoor', 'alone', 'mateStateProgress', 'mateStateDone', 'myHeldNote',
  'myResolvedNote', 'myChangedNote', 'startCleaning', 'startRoom', 'myStarting', 'myFinish', 'myFinishRoom', 'myFinishing',
  'myMateCleaning', 'viewRecord', 'myTimerLabel', 'myStartedAt', 'myLost', 'myIssue', 'myNoClockIn', 'myClockInGo',
  'myFinishedToast', 'myUndo', 'myErrProcessed', 'myErrActive', 'myErrFinish', 'myErrUndo', 'myErrClose', 'myErrChanged',
  'myErrHeld', 'myErrResolved', 'myErrStart', 'bigRoom',
  // 청소 현황(현황판) — 웹 화면(cleaning-board-view.tsx)이 그리는 글.
  'boardTitle', 'boardLive', 'boardProgress', 'boardFilterLabel', 'boardFilterAll', 'boardFilterDone', 'boardFilterProgress', 'boardFilterWaiting',
  'boardFilterOpen', 'boardNoIn', 'boardAdd', 'boardMinutes', 'boardWaiting', 'boardRecords', 'boardWork', 'boardEmpty',
  'boardEmptyFilter', 'boardSheetQ', 'boardSheetEdit', 'boardPeopleHead', 'boardOthers', 'boardRoomsN', 'boardNoRooms', 'boardSaveOne',
  'boardSaveMany', 'boardSavedOne', 'boardSavedMany', 'boardFailed', 'boardConflict', 'boardDayCancelled', 'boardPartlySaved', 'boardCancelledTag',
  'boardWillShow', 'boardPaneEmpty', 'boardNoPeople', 'boardUnchanged', 'boardHasRecordTag', 'boardCantAdd', 'statusPartial', 'errHasRecord',
  'errRoomChanged', 'capConfirm', 'capManyTitle', 'capManyBody', 'overManyBody', 'overTitle', 'overConfirm', 'overKeep',
];
/** 근태 홈 — 웹 화면(attendance-home.tsx · clock-in-gate-panel.tsx)이 그리는 글만. 앱 키는 사전 키 그대로. */
const ATTENDANCE_KEYS = [
  'ringIdleLabel', 'ringWorking', 'ringOnBreak', 'ringAccumLabel', 'ringScaleNote', 'ringWorkLabel',
  'clockIn', 'clockOut', 'clockOutDisabled', 'startBreak', 'endBreak', 'clockInSite', 'clockInTime', 'breakTotal', 'breakCount', 'breakWarning',
  'breakErrorNoSession', 'breakErrorAlreadyOnBreak', 'breakErrorNoOpenBreak', 'breakErrorGeneric', 'actionNetworkError',
  'reminderTitle', 'reminderBody', 'reminderLeft', 'abandonedTitle', 'abandonedBody',
  'weeklyNoticeTitle', 'weeklyNoticeNear', 'weeklyNoticeOver', 'weeklyHours', 'weeklyHoursWhole',
  'idCardExpiredTitle', 'idCardExpiredBody', 'idCardExpiringTitle', 'idCardExpiringTodayTitle', 'idCardExpiringBody', 'idCardAction',
  'homeShortcutLabel', 'homeHistTitle', 'homeHistSub', 'homePayTitle', 'homePaySub', 'homePayHide', 'homeLeaveTitle', 'homeLeaveSub',
  'homeRosterTitle', 'homeRosterSub', 'homeTodayLog', 'homeLogClockIn', 'homeLogBreaks',
  'gateUntilOpen', 'gateUnitSecond', 'gateLockedButton', 'gateStartsAt', 'gateOpensBefore', 'gateOpensAtStart', 'gateLate', 'gateLateHint',
  'gateNowOpen', 'gateDayOver', 'gateRecheck',
  'startSourceApplication', 'startSourceAssignment', 'startSourceWorkConditions', 'startSourceDefault', 'startUnitHour', 'startUnitMinute',
  // 촬영 화면(attendance-capture.tsx) — 스캔 · 실패 시트 · 완료.
  'scanTitleIn', 'scanTitleOut', 'captureHintScan', 'captureHintSubmitting', 'captureHintCamera', 'captureRetryCamera', 'landingScanned', 'scanNoQr',
  'gpsPending', 'gpsOk', 'gpsDenied', 'gpsUnavailable',
  'resultRetry', 'resultHomeButton', 'resultConfirm', 'resultInTitle', 'resultOutTitle', 'resultGenericTitle', 'resultGenericSub',
  'resultRadiusTitle', 'resultSiteFallback', 'resultGpsTitle', 'resultGpsSub', 'resultQrTitle', 'resultQrSub',
  'resultOpenSessionTitle', 'resultOpenSessionSub', 'resultOpenSessionCanRetry', 'resultNoSessionTitle', 'resultNoSessionSub', 'resultNoSessionHint',
  'resultOpenBreakTitle', 'resultOpenBreakSub', 'resultOpenBreakHint', 'resultMonthFinalizedTitle', 'resultMonthFinalizedSub',
  'resultStaleTitle', 'resultStaleSub', 'resultStaleHint', 'resultStaleCorrection',
  'tooEarlyTitle', 'tooEarlyOpens', 'tooEarlyStart', 'tooEarlyCorrection',
  'cinWelcome', 'cinName', 'cinTogether', 'cinTrackIn', 'cinTrackOut', 'cinRecording', 'cinDayDone',
];
const ATTENDANCE_EXTRA = {
  transportTitle: 'transport.homeTransportTitle',
  transportSub: 'transport.homeTransportSubNow',
  loadError: 'mobile.homeSectionLoadError',
  retry: 'mobile.homeRetry',
  retrying: 'board.loadingMore',
};
/** 네이티브 「업무 요청」 — 웹 목록 · 상세(src/app/mobile/requests/** · src/components/requests/**)가 쓰는 문구 그대로: 앱 키 → 웹 사전 경로. */
const REQUESTS_PICKS = {
  sub: 'mobile.requestsHead.sub',
  newLost: 'mobile.requestsHead.lost',
  newMaintenance: 'mobile.requestsHead.maintenance',
  newOrder: 'mobile.requestsHead.order',
  scopeGroup: 'mobile.filterGroupScope',
  all: 'mobile.filterAll',
  mine: 'mobile.filterScopeMineRequest',
  filter: 'mobile.filterButton',
  statusGroup: 'mobile.filterGroupStatus',
  statusActive: 'mobile.filterActive',
  statusClosed: 'mobile.filterClosed',
  dateGroup: 'mobile.filterGroupDate',
  today: 'mobile.filterToday',
  last7: 'mobile.filterLast7Days',
  last30: 'mobile.filterLast30Days',
  custom: 'mobile.filterCustomRange',
  building: 'cleaning.manualBuildingLabel',
  apply: 'mobile.calendarApply',
  clear: 'mobile.calendarClear',
  prevMonth: 'mobile.calendarPreviousMonth',
  nextMonth: 'mobile.calendarNextMonth',
  pickStart: 'mobile.calendarSelectStart',
  pickEnd: 'mobile.calendarSelectEnd',
  empty: 'mobile.noFilterResults',
  returned: 'lostFound.returned.entry',
  disposed: 'lostFound.disposed.entry',
  deliveryCalendar: 'mobile.deliveryCalendar.openLabel',
  remove: 'mobile.deleteAction',
  close: 'common.close',
  back: 'auth.email.back',
  photos: 'requestImages.attachments',
  linkedReservation: 'maintenance.linkedReservation',
  category: 'maintenance.form.categoryLabel',
  urgency: 'maintenance.form.urgencyLabel',
  completedAt: 'maintenance.handling.completedAt',
  handlingMemo: 'maintenance.handling.memoLabel',
  handlingPhotos: 'maintenance.handling.photosLabel',
  handle: 'maintenance.handling.title',
  lostGuest: 'lostFound.console.guestShort',
  lostExtendReason: 'lostFound.console.pExtReason',
  lostMethod: 'lostFound.console.pMethod',
  lostMemo: 'lostFound.console.memoShort',
  lostHistory: 'lostFound.handling.historyTitle',
  lostHandledBy: 'lostFound.handling.handledBy',
  lostAdminNote: 'lostFound.handling.adminNote',
  lostPhotos: 'lostFound.handling.photosLabel',
  orderDelivery: 'mobile.orderDetail.wDelivPreview',
  orderDeliveryTbd: 'mobile.orderDetail.wDelivTbd',
  orderItems: 'mobile.orderDetail.itemsTitle',
  orderLink: 'mobile.orderDetail.itemLinkLabel',
  orderReason: 'mobile.orderDetail.wReason',
  orderRejectReason: 'mobile.orderDetail.wRejectReason',
  orderProgress: 'mobile.orderDetail.wProgress',
  orderRequestedAt: 'mobile.orderDetail.wReqAt',
  orderClosed: 'mobile.orderDetail.wClosedNote',
};
/** 사전에서 함수인 글 — 값 자리에 넣을 이름. */
const ATTENDANCE_CALLS = { breakCountOrdinal: ['{n}'], resultRadiusDetail: ['{site}', '{radius}'], resultRadiusDistance: ['{distance}'] };

/** 묶음째 — 앱 키는 `task.checkout` · `what.cleaningByType.checkout` 모양. */
const HOME_TREES = { task: 'cleaning.taskOptions', what: 'mobile.homeActivityWhat' };

function at(tree, path) {
  let node = tree;
  for (const key of path.split('.')) node = node?.[key];
  if (typeof node !== 'string' || !node) throw new Error(`웹 사전에 문구가 없다: ${path}`);
  return node;
}

function flatten(node, prefix, skip, out) {
  for (const [key, value] of Object.entries(node ?? {})) {
    if (skip.includes(key)) continue;
    const path = `${prefix}.${key}`;
    if (typeof value === 'string' && value) out[path] = value;
    else if (value && typeof value === 'object') flatten(value, path, [], out);
    else throw new Error(`웹 사전에 문구가 없다: ${path}`);
  }
}

/** 웹 소스에서 앱용 문구를 뽑는다. 결과는 정렬된 순수 JSON. */
/** 웹 메뉴의 예전 이름 표 키(mobile-menu-panel.tsx `legacyKeys` 와 같다). */
const LEGACY_KEYS = {
  announcements: 'announcementsBoard',
  'activity-log': 'activityLog',
  'my-rooms': 'myRooms',
  'notification-settings': 'notificationSettings',
  'ops-room-links': 'roomLinks',
};

/** 메뉴 찾기용 이름 — 웹 `matches` 가 보는 것(이름 · 짧은 이름 · 예전 이름, 합친 메뉴의 탭 이름 · 다른 말)을 세 언어 모두, 소문자로. */
function searchNames(navigation, legacyLabels, items) {
  const all = (...texts) => [...new Set(texts.filter(Boolean).flatMap((text) => LOCALES.map((locale) => (text[locale] ?? '').toLowerCase())).filter(Boolean))];
  const legacy = legacyLabels.mobile;
  const names = {};
  for (const id of [...items.keys()].sort()) {
    const item = items.get(id);
    const key = LEGACY_KEYS[id] ?? id.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    names[id] = all(item.label, item.shortLabel, Object.hasOwn(legacy, key) ? legacy[key] : null);
  }
  const tabs = {};
  for (const [id, sections] of Object.entries(navigation.mobileNavSections)) {
    tabs[id] = Object.fromEntries(sections.map((tab) => [tab.id, all(tab.label, ...(tab.searchAliases ?? []))]));
  }
  return { names, tabs };
}

export async function buildWebCopy() {
  hookWebAlias();
  const [{ dictionaries, localizedNavigationLabels }, navigation, { sidebarLabels, quickActionTabLabel }, assist, handoffs, maintenance, lostFound, taskLink, { GREETING_CATALOG }, { dashboardMapTerms }, cleaningAssign, { navTerms }] = await Promise.all([
    import(pathToFileURL(`${webSrc}lib/i18n.ts`).href),
    import(pathToFileURL(`${webSrc}config/navigation.ts`).href),
    import(pathToFileURL(`${webSrc}lib/sidebar-i18n.ts`).href),
    import(pathToFileURL(`${webSrc}lib/guest-messages/ai-assist-model.ts`).href),
    import(pathToFileURL(`${webSrc}lib/ai-handoffs/types.ts`).href),
    import(pathToFileURL(`${webSrc}lib/maintenance-constants.ts`).href),
    import(pathToFileURL(`${webSrc}lib/lost-found-constants.ts`).href),
    import(pathToFileURL(`${webSrc}lib/guest-messages/task-link-model.ts`).href),
    import(pathToFileURL(`${webSrc}lib/greetings.ts`).href),
    import(pathToFileURL(`${webSrc}lib/dashboard-map-terms.ts`).href),
    import(pathToFileURL(`${webSrc}lib/cleaning-assign-i18n.ts`).href),
    import(pathToFileURL(`${webSrc}lib/navigation-terms.ts`).href),
  ]);
  const items = new Map();
  for (const item of [...navigation.customizableBottomNavItems, navigation.mobileNavBugs, navigation.mobileNavComplaints]) {
    items.set(item.id, item);
  }
  const out = {};
  for (const locale of LOCALES) {
    const text = {};
    for (const [key, path] of Object.entries(PICKS)) text[key] = at(dictionaries[locale], path);
    text.quickTab = quickActionTabLabel[locale];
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
    for (const tree of GM_TREES) {
      let node = dictionaries[locale];
      for (const key of (tree.from ?? `guestMessages.${tree.prefix}`).split('.')) node = node?.[key];
      if (!node || typeof node !== 'object') throw new Error(`웹 사전에 묶음이 없다: ${tree.prefix}`);
      flatten(node, tree.prefix, tree.skip ?? [], gm);
    }
    const home = {};
    for (const [key, path] of Object.entries(HOME_PICKS)) home[key] = at(dictionaries[locale], path);
    for (const [prefix, path] of Object.entries(HOME_TREES)) {
      const node = path.split('.').reduce((tree, key) => tree?.[key], dictionaries[locale]);
      if (!node || typeof node !== 'object') throw new Error(`웹 사전에 묶음이 없다: ${path}`);
      flatten(node, prefix, [], home);
    }
    // 건물 지도의 용어 표 — `mapTerm.vacant` 모양.
    flatten(dashboardMapTerms[locale], 'mapTerm', [], home);
    const attendance = {};
    for (const key of ATTENDANCE_KEYS) attendance[key] = at(dictionaries[locale], `attendance.${key}`);
    for (const [key, path] of Object.entries(ATTENDANCE_EXTRA)) attendance[key] = at(dictionaries[locale], path);
    for (const [key, slots] of Object.entries(ATTENDANCE_CALLS)) {
      const text = dictionaries[locale].attendance[key]?.(...slots);
      if (typeof text !== 'string' || !slots.every((slot) => text.includes(slot))) throw new Error(`웹 사전의 숫자 문구가 달라졌다: attendance.${key}`);
      attendance[key] = text;
    }
    // 로그인 제목 — 시간대에 따라 고르는 인사말(웹 GreetingLine 과 같은 묶음).
    const { loginAlways, loginMorning, loginDay, loginEvening } = GREETING_CATALOG[locale];
    const greetings = { always: loginAlways, morning: loginMorning, day: loginDay, evening: loginEvening };
    const cleaning = {};
    const assign = cleaningAssign.getCleaningAssignCopy(locale);
    for (const key of CLEANING_KEYS) {
      if (typeof assign[key] !== 'string' || !assign[key]) throw new Error(`웹 청소 사전에 키가 없다: ${locale}.${key}`);
      cleaning[key] = assign[key];
    }
    const requests = {};
    for (const [key, path] of Object.entries(REQUESTS_PICKS)) requests[key] = at(dictionaries[locale], path);
    // 「리넨」 탭 이름 — 웹 탭 줄(config/navigation.ts `mobileNavSections.requests`)과 같은 글.
    requests.linen = at(localizedNavigationLabels.mobile.linen, locale);
    // 큰 제목 — 웹 목록 머리(`src/app/mobile/requests/page.tsx`)와 같은 메뉴 이름.
    requests.title = at(navTerms.mobile.requests, locale);
    out[locale] = { text, nav, groups, gm, home, attendance, cleaning, requests, greetings };
  }
  out.search = searchNames(navigation, localizedNavigationLabels, items);
  // 문구가 아닌 값 — 계약에 없어 웹 소스에서 그대로 가져온다(손으로 베끼지 않는다).
  out.shared = {
    assistPlaceholders: [...new Set(Object.values(assist.ASSIST_PLACEHOLDER_LABELS).flatMap((labels) => Object.values(labels)))],
    noEvidenceReason: handoffs.HANDOFF_NO_EVIDENCE_REASON,
    maintenanceCategories: [...maintenance.maintenanceCategories],
    lostItemCategories: [...lostFound.lostItemCategories],
    prefillLimits: { ...taskLink.PREFILL_LIMITS },
  };
  return out;
}

export function renderWebCopy(copy) {
  return [
    '// 자동으로 만든 파일 — 손으로 고치지 않는다. 웹 문구가 바뀌면 `npm run gen:copy`.',
    '// 출처: src/lib/i18n.ts · src/config/navigation.ts · src/lib/sidebar-i18n.ts · src/lib/greetings.ts · src/lib/dashboard-map-terms.ts (scripts/web-copy.mjs 의 PICKS).',
    `export const webCopy = ${JSON.stringify(copy, null, 2)} as const;`,
    '',
  ].join('\n');
}
