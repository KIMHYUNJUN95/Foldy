// 서버와 같이 쓰는 계약(src/lib/app-api/contract). 앱은 이 파일로만 가져온다 — 계약 폴더 밖 서버 코드는 읽지 않는다.
export type { AppLoginSuccess, AppLoginTokenStatus, AppSessionTokens } from '../../../../src/lib/app-api/contract/auth';
export { APP_API_ERROR_STATUS, isAppApiErrorKey } from '../../../../src/lib/app-api/contract/errors';
export type { AppApiErrorKey } from '../../../../src/lib/app-api/contract/errors';
export {
  APP_CLIENT_HEADER,
  APP_WEB_SESSION_HEADER,
  encodeAppWebSessionHeader,
  formatAppClientHeader,
  looksLikeJwt,
} from '../../../../src/lib/app-api/contract/headers';
export { localizeAppBuildingName } from '../../../../src/lib/app-api/contract/building-names';
export type { AppBuildingAlias, AppBuildingNames } from '../../../../src/lib/app-api/contract/building-names';
export type { AppMenuItem, AppMeSuccess } from '../../../../src/lib/app-api/contract/me';
export {
  STAFF_APP_CAPTCHA_PATH,
  STAFF_APP_UA_TAG,
  isStaffAppUserAgent,
  parseStaffWebMessage,
} from '../../../../src/lib/app-api/contract/web-bridge';
export type { StaffWebMessage } from '../../../../src/lib/app-api/contract/web-bridge';
export {
  GUEST_CHANNEL_FILTERS,
  GUEST_MESSAGES_LIMITS,
  GUEST_ROWS_PATH,
  GUEST_STATUS_FILTERS,
  guestConversationListPath,
  guestConversationMorePath,
  guestConversationPath,
  guestLiveEffect,
  GUEST_SEARCH_PATH,
  parseGuestConversationId,
  parseGuestLiveSignal,
} from '../../../../src/lib/app-api/contract/guest-messages';
export type {
  AppGuestAutoRun,
  AppGuestChannelFilter,
  AppGuestChannelKey,
  AppGuestConversationListSuccess,
  AppGuestConversationMoreSuccess,
  AppGuestConversationRow,
  AppGuestConversationSuccess,
  AppGuestLive,
  AppGuestLiveEffect,
  AppGuestLiveSignal,
  AppGuestMessage,
  AppGuestMessageImage,
  AppGuestMessageOutbox,
  AppGuestReservationSummary,
  AppGuestRowsRequest,
  AppGuestRowsSuccess,
  AppGuestSearchRequest,
  AppGuestSearchHit,
  AppGuestSearchSuccess,
  AppGuestStatusFilter,
  AppGuestThread,
} from '../../../../src/lib/app-api/contract/guest-messages';
