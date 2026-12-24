import type { Locale } from "@/lib/i18n";

// 설정 › 외부 서비스 연동 › 웹훅 화면 문구(0-I D · docs/product/56b). `{n}` · `{when}` 같은 자리는 화면에서 채운다. 함수 값은 두지 않는다.
// 받을 알림 · 건물 범위 · 조건 문구는 Slack 알림 채널과 같은 화면을 쓰므로 `dictionary.integrations.channels` 를 그대로 쓴다.

/** 웹훅 서버 액션이 돌려주는 실패 코드 전부 — 하나라도 빠지면 `webhook-display.ts` 의 타입 검사가 막는다. */
export type WebhookErrorKey =
  | "forbidden"
  | "load_failed"
  | "invalid_url"
  | "not_https"
  | "address_not_allowed"
  | "rate_limited"
  | "test_failed"
  | "invalid_name"
  | "limit"
  | "save_failed"
  | "not_found"
  | "test_required"
  | "daily_limit"
  | "failed"
  | "overlap_active"
  | "still_open"
  | "webhook_not_active";

/** 응답 코드 없이 끝난 발송의 사유 — 서버의 짧은 오류 코드를 이 다섯으로 모은다. */
export type WebhookReasonKey = "timeout" | "connect_failed" | "address_not_allowed" | "invalid_url" | "other";

export type WebhookDictionary = {
  /** 서비스 이름. */
  name: string;
  /** 목록 · 상세의 상태. */
  connected: string;
  stopped: string;
  /** 목록 줄 둘째 줄: `{n}` = 받는 알림 수, `{when}` = 마지막 발송 시각. */
  rowCount: string;
  rowCountNone: string;
  lastSent: string;
  neverSent: string;
  /** 「채널 추가」 첫 단계 — 서비스 선택. */
  serviceHint: string;
  slackDesc: string;
  webhookDesc: string;
  /** 회사 한도에 닿았을 때 웹훅 줄 아래: `{n}` = 한도. */
  limitReason: string;
  stepService: string;
  stepUrl: string;
  stepEvents: string;
  fieldName: string;
  fieldUrl: string;
  urlHint: string;
  zapTitle: string;
  zapBody: string;
  sendTest: string;
  sending: string;
  back: string;
  next: string;
  finish: string;
  cancel: string;
  /** 테스트 발송 실패(추가 · URL 변경): `{code}` = 응답 코드, `{reason}` = 사유. */
  testFailedResponse: string;
  testFailedReason: string;
  okTitle: string;
  /** `{host}` = 도메인. */
  okBody: string;
  keyTitle: string;
  keyBody: string;
  copy: string;
  copied: string;
  copyAria: string;
  copyFailed: string;
  /** 상세의 단추. */
  test: string;
  change: string;
  changeTitle: string;
  changeHint: string;
  logTitle: string;
  /** `{total}` · `{failed}` = 최근 7일 건수. */
  logRecent: string;
  keyRotateHint: string;
  reissue: string;
  newKeyTitle: string;
  newKeyBody: string;
  newKeyDone: string;
  keyGone: string;
  overlapTitle: string;
  overlapBody: string;
  remove: string;
  removeTitle: string;
  removeBody: string;
  /** 받을 알림 영역. */
  includeHint: string;
  includeConfirmBody: string;
  eventsHint: string;
  previewHint: string;
  /** 발송 기록. */
  logKeep: string;
  filterAll: string;
  filterFailed: string;
  /** `{n}` = 실패 건수. */
  filterFailedCount: string;
  today: string;
  yesterday: string;
  statusSent: string;
  statusFailed: string;
  statusWait: string;
  statusNotSent: string;
  statusPending: string;
  resend: string;
  resendTag: string;
  testEvent: string;
  /** `{code}` = 응답 코드. */
  response: string;
  /** `{when}` = 다음 시도 시각. */
  nextTry: string;
  /** `{n}` = 시도 횟수. */
  tries: string;
  /** `{n}` = 오늘 하루 한도를 넘어 발송하지 않은 건수. */
  rejectedToday: string;
  more: string;
  moreRetry: string;
  logEmpty: string;
  logEmptyFailed: string;
  loading: string;
  /** 자동 중지 안내: `{when}` = 중지한 시각. */
  stopTitle: string;
  stopFailing3d: string;
  stopGone410: string;
  stopManual: string;
  stopFailing3dNoTime: string;
  stopGone410NoTime: string;
  stopManualNoTime: string;
  stopLastResponse: string;
  stopLastReason: string;
  stopNote: string;
  resume: string;
  changeUrl: string;
  /** 결과 한 줄. */
  testOk: string;
  testFailResponse: string;
  testFailReason: string;
  resumed: string;
  urlChanged: string;
  keyReissued: string;
  resent: string;
  resendQueued: string;
  reasons: Record<WebhookReasonKey, string>;
  errors: Record<WebhookErrorKey, string>;
};

const ko: WebhookDictionary = {
  name: "웹훅",
  connected: "연결됨",
  stopped: "발송 중지됨",
  rowCount: "받는 알림 {n}개",
  rowCountNone: "받는 알림 없음",
  lastSent: "마지막 발송 {when}",
  neverSent: "발송 기록 없음",
  serviceHint: "채널을 추가할 서비스를 선택하세요.",
  slackDesc: "Slack 채널로 알림 메시지를 발송합니다.",
  webhookDesc: "Zapier, Make, 사내 시스템에 데이터를 발송합니다.",
  limitReason: "웹훅은 회사당 {n}개까지 추가할 수 있습니다. 사용하지 않는 웹훅을 삭제한 뒤 추가하세요.",
  stepService: "서비스 선택",
  stepUrl: "URL 확인",
  stepEvents: "받을 알림 선택",
  fieldName: "이름",
  fieldUrl: "웹훅 URL",
  urlHint: "https 주소만 사용할 수 있습니다. 저장하면 도메인과 끝 4자리만 표시합니다.",
  zapTitle: "Zapier 연결",
  zapBody: "Zap의 첫 단계에서 Webhooks by Zapier의 Catch Hook을 선택하고 URL을 복사하세요. Zapier 유료 요금제가 필요합니다.",
  sendTest: "테스트 발송",
  sending: "발송 중",
  back: "이전",
  next: "다음",
  finish: "완료",
  cancel: "취소",
  testFailedResponse: "연결하지 못했습니다(응답 {code}). URL이 변경되었거나 삭제되었는지 확인하세요.",
  testFailedReason: "연결하지 못했습니다({reason}). URL을 확인한 뒤 다시 시도하세요.",
  okTitle: "연결을 확인했습니다",
  okBody: "{host}에서 테스트 발송을 받았습니다.",
  keyTitle: "서명 키",
  keyBody: "직접 개발한 서버에서 발신자를 확인할 때만 필요합니다. 지금 한 번만 표시하므로 필요하면 복사해 보관하세요.",
  copy: "복사",
  copied: "복사됨",
  copyAria: "서명 키 복사",
  copyFailed: "복사하지 못했습니다. 직접 선택해 복사하세요.",
  test: "테스트 발송",
  change: "변경",
  changeTitle: "URL 변경",
  changeHint: "새 URL로 테스트 발송에 성공하면 변경합니다.",
  logTitle: "발송 기록",
  logRecent: "최근 7일 {total}건 · 실패 {failed}건",
  keyRotateHint: "재발급하면 24시간 동안 이전 키도 함께 사용합니다.",
  reissue: "재발급",
  newKeyTitle: "새 서명 키",
  newKeyBody: "지금 한 번만 표시합니다. 필요하면 복사해 보관하세요. 이전 키는 24시간 동안 함께 사용합니다.",
  newKeyDone: "확인했습니다",
  keyGone: "서명 키는 한 번만 표시합니다. 다시 필요하면 추가를 마친 뒤 상세 화면에서 재발급하세요.",
  overlapTitle: "서명 키를 재발급합니까?",
  overlapBody: "최근 24시간 안에 이미 재발급했습니다. 다시 재발급하면 처음 키로 만든 서명은 바로 사용할 수 없습니다.",
  remove: "웹훅 삭제",
  removeTitle: "웹훅을 삭제합니까?",
  removeBody: "이 URL로 더 이상 발송하지 않으며, 발송 기록도 함께 삭제합니다. 삭제한 뒤에는 되돌릴 수 없습니다.",
  includeHint: "고객 이름, 금액, 인원, 예약번호를 함께 발송합니다.",
  includeConfirmBody: "이 URL을 받는 서비스에 예약 알림과 함께 아래 정보를 발송합니다.",
  eventsHint: "체크한 알림이 생기면 이 URL로 발송합니다. 체크하면 바로 저장합니다.",
  previewHint: "발송 데이터 예시",
  logKeep: "발송 기록은 30일 동안 보관합니다.",
  filterAll: "전체",
  filterFailed: "실패",
  filterFailedCount: "실패 {n}",
  today: "오늘",
  yesterday: "어제",
  statusSent: "발송됨",
  statusFailed: "발송 실패",
  statusWait: "재시도 대기",
  statusNotSent: "발송 안 함",
  statusPending: "발송 대기",
  resend: "재발송",
  resendTag: "재발송",
  testEvent: "테스트 발송",
  response: "응답 {code}",
  nextTry: "다음 시도 {when}",
  tries: "{n}회 시도",
  rejectedToday: "오늘 {n}건은 하루 한도를 넘어 발송하지 않음",
  more: "더 보기",
  moreRetry: "다시 시도",
  logEmpty: "발송 기록이 없습니다.",
  logEmptyFailed: "실패한 발송이 없습니다.",
  loading: "불러오는 중",
  stopTitle: "발송이 중지되었습니다",
  stopFailing3d: "3일 동안 모든 발송이 실패해 {when}에 자동으로 중지했습니다.",
  stopGone410: "받는 쪽에서 이 URL을 더 이상 사용하지 않는다고 응답해(응답 410) {when}에 자동으로 중지했습니다.",
  stopManual: "{when}에 발송을 중지했습니다.",
  stopFailing3dNoTime: "3일 동안 모든 발송이 실패해 자동으로 중지했습니다.",
  stopGone410NoTime: "받는 쪽에서 이 URL을 더 이상 사용하지 않는다고 응답해(응답 410) 자동으로 중지했습니다.",
  stopManualNoTime: "발송을 중지했습니다.",
  stopLastResponse: "마지막 응답은 {code}입니다.",
  stopLastReason: "마지막 실패 사유는 {reason}입니다.",
  stopNote: "중지된 동안 생긴 알림은 자동으로 발송하지 않습니다. 필요한 알림은 발송 기록에서 재발송하세요.",
  resume: "테스트 후 재개",
  changeUrl: "URL 변경",
  testOk: "테스트 발송에 성공했습니다(응답 {code}).",
  testFailResponse: "테스트 발송에 실패했습니다(응답 {code}).",
  testFailReason: "테스트 발송에 실패했습니다({reason}).",
  resumed: "발송을 재개했습니다.",
  urlChanged: "URL을 변경했습니다.",
  keyReissued: "서명 키를 재발급했습니다.",
  resent: "재발송했습니다.",
  resendQueued: "재발송을 요청했습니다.",
  reasons: {
    timeout: "시간 초과",
    connect_failed: "연결 실패",
    address_not_allowed: "허용되지 않는 주소",
    invalid_url: "잘못된 URL",
    other: "알 수 없는 오류",
  },
  errors: {
    forbidden: "권한이 없습니다.",
    load_failed: "불러오지 못했습니다. 잠시 후 다시 시도하세요.",
    invalid_url: "URL 형식이 올바르지 않습니다.",
    not_https: "https로 시작하는 URL만 사용할 수 있습니다.",
    address_not_allowed: "이 주소로는 발송할 수 없습니다. 외부에서 접속할 수 있는 URL을 입력하세요.",
    rate_limited: "테스트 발송이 너무 잦습니다. 1분 뒤 다시 시도하세요.",
    test_failed: "테스트 발송에 실패했습니다. URL을 확인하세요.",
    invalid_name: "이름이 너무 깁니다.",
    limit: "웹훅을 더 추가할 수 없습니다. 사용하지 않는 웹훅을 삭제한 뒤 추가하세요.",
    save_failed: "저장하지 못했습니다. 잠시 후 다시 시도하세요.",
    not_found: "웹훅을 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.",
    test_required: "테스트 발송에 성공한 뒤 사용할 수 있습니다.",
    daily_limit: "오늘 발송 한도를 넘었습니다. 내일 다시 시도하세요.",
    failed: "처리하지 못했습니다. 잠시 후 다시 시도하세요.",
    overlap_active: "최근 24시간 안에 이미 재발급했습니다.",
    still_open: "아직 발송 중인 기록입니다. 끝난 뒤 재발송하세요.",
    webhook_not_active: "발송이 중지된 웹훅입니다. 재개한 뒤 재발송하세요.",
  },
};

const ja: WebhookDictionary = {
  name: "Webhook",
  connected: "接続済み",
  stopped: "送信停止中",
  rowCount: "受信する通知 {n}件",
  rowCountNone: "受信する通知なし",
  lastSent: "最終送信 {when}",
  neverSent: "送信履歴なし",
  serviceHint: "追加するサービスを選択してください。",
  slackDesc: "Slackチャンネルに通知メッセージを送信します。",
  webhookDesc: "Zapier、Make、社内システムのURLに通知データを送信します。",
  limitReason: "Webhookは1社につき{n}件まで追加できます。使用していないWebhookを削除してから追加してください。",
  stepService: "サービス選択",
  stepUrl: "URL確認",
  stepEvents: "通知の選択",
  fieldName: "名前",
  fieldUrl: "Webhook URL",
  urlHint: "httpsのURLのみ使用できます。保存後はドメインと末尾4文字だけを表示します。",
  zapTitle: "Zapierとの接続",
  zapBody: "Zapの最初のステップでWebhooks by ZapierのCatch Hookを選び、URLをコピーしてください。Zapierの有料プランが必要です。",
  sendTest: "テスト送信",
  sending: "送信中",
  back: "戻る",
  next: "次へ",
  finish: "完了",
  cancel: "キャンセル",
  testFailedResponse: "接続できませんでした(応答{code})。URLが変更または削除されていないか確認してください。",
  testFailedReason: "接続できませんでした({reason})。URLを確認してもう一度お試しください。",
  okTitle: "接続を確認しました",
  okBody: "{host}がテスト送信を受信しました。",
  keyTitle: "署名キー",
  keyBody: "自社開発のサーバーで送信元を確認する場合のみ必要です。表示は今回の一度だけなので、必要な場合はコピーして保管してください。",
  copy: "コピー",
  copied: "コピー済み",
  copyAria: "署名キーをコピー",
  copyFailed: "コピーできませんでした。選択してコピーしてください。",
  test: "テスト送信",
  change: "変更",
  changeTitle: "URLを変更",
  changeHint: "新しいURLへのテスト送信に成功すると変更します。",
  logTitle: "送信履歴",
  logRecent: "直近7日間 {total}件 · 失敗 {failed}件",
  keyRotateHint: "再発行後24時間は以前のキーも併用されます。",
  reissue: "再発行",
  newKeyTitle: "新しい署名キー",
  newKeyBody: "表示は今回の一度だけです。必要な場合はコピーして保管してください。以前のキーは24時間併用されます。",
  newKeyDone: "確認しました",
  keyGone: "署名キーの表示は一度だけです。再度必要な場合は、追加の完了後に詳細画面で再発行してください。",
  overlapTitle: "署名キーを再発行しますか？",
  overlapBody: "直近24時間以内にすでに再発行しています。もう一度再発行すると、最初のキーで作成した署名はすぐに使用できなくなります。",
  remove: "Webhookを削除",
  removeTitle: "Webhookを削除しますか？",
  removeBody: "このURLへの送信を停止し、送信履歴も削除します。削除後は元に戻せません。",
  includeHint: "お客様名、金額、人数、予約番号も送信します。",
  includeConfirmBody: "このURLを受信するサービスに、予約通知とあわせて以下の情報を送信します。",
  eventsHint: "チェックした通知が発生すると、このURLに送信します。チェックするとすぐに保存されます。",
  previewHint: "送信データの例",
  logKeep: "送信履歴は30日間保管します。",
  filterAll: "すべて",
  filterFailed: "失敗",
  filterFailedCount: "失敗 {n}",
  today: "今日",
  yesterday: "昨日",
  statusSent: "送信済み",
  statusFailed: "送信失敗",
  statusWait: "再試行待ち",
  statusNotSent: "未送信",
  statusPending: "送信待ち",
  resend: "再送信",
  resendTag: "再送信",
  testEvent: "テスト送信",
  response: "応答 {code}",
  nextTry: "次の試行 {when}",
  tries: "{n}回試行",
  rejectedToday: "今日は1日の上限を超えた{n}件を送信していません",
  more: "さらに表示",
  moreRetry: "再試行",
  logEmpty: "送信履歴はありません。",
  logEmptyFailed: "失敗した送信はありません。",
  loading: "読み込み中",
  stopTitle: "送信が停止されました",
  stopFailing3d: "3日間すべての送信に失敗したため、{when}に自動停止しました。",
  stopGone410: "受信側がこのURLは使用されていないと応答したため(応答410)、{when}に自動停止しました。",
  stopManual: "{when}に送信を停止しました。",
  stopFailing3dNoTime: "3日間すべての送信に失敗したため、自動停止しました。",
  stopGone410NoTime: "受信側がこのURLは使用されていないと応答したため(応答410)、自動停止しました。",
  stopManualNoTime: "送信を停止しました。",
  stopLastResponse: "最後の応答は{code}です。",
  stopLastReason: "最後の失敗理由は{reason}です。",
  stopNote: "停止中に発生した通知は自動では送信されません。必要な通知は送信履歴から再送信してください。",
  resume: "テストして再開",
  changeUrl: "URLを変更",
  testOk: "テスト送信に成功しました(応答{code})。",
  testFailResponse: "テスト送信に失敗しました(応答{code})。",
  testFailReason: "テスト送信に失敗しました({reason})。",
  resumed: "送信を再開しました。",
  urlChanged: "URLを変更しました。",
  keyReissued: "署名キーを再発行しました。",
  resent: "再送信しました。",
  resendQueued: "再送信を受け付けました。",
  reasons: {
    timeout: "応答タイムアウト",
    connect_failed: "接続失敗",
    address_not_allowed: "許可されていないアドレス",
    invalid_url: "無効なURL",
    other: "不明なエラー",
  },
  errors: {
    forbidden: "権限がありません。",
    load_failed: "読み込めませんでした。しばらくしてからもう一度お試しください。",
    invalid_url: "URLの形式が正しくありません。",
    not_https: "httpsで始まるURLのみ使用できます。",
    address_not_allowed: "このアドレスには送信できません。外部からアクセスできるURLを入力してください。",
    rate_limited: "テスト送信の回数が多すぎます。1分後にもう一度お試しください。",
    test_failed: "テスト送信に失敗しました。URLを確認してください。",
    invalid_name: "名前が長すぎます。",
    limit: "Webhookをこれ以上追加できません。使用していないWebhookを削除してから追加してください。",
    save_failed: "保存できませんでした。しばらくしてからもう一度お試しください。",
    not_found: "Webhookが見つかりません。すでに削除された可能性があります。",
    test_required: "テスト送信に成功してから使用できます。",
    daily_limit: "今日の送信上限を超えました。明日もう一度お試しください。",
    failed: "処理できませんでした。しばらくしてからもう一度お試しください。",
    overlap_active: "直近24時間以内にすでに再発行しています。",
    still_open: "まだ送信中の履歴です。完了後に再送信してください。",
    webhook_not_active: "送信が停止中のWebhookです。再開してから再送信してください。",
  },
};

const en: WebhookDictionary = {
  name: "Webhook",
  connected: "Connected",
  stopped: "Stopped",
  rowCount: "Notifications: {n}",
  rowCountNone: "No notifications",
  lastSent: "Last sent {when}",
  neverSent: "Nothing sent yet",
  serviceHint: "Choose a service for the new channel.",
  slackDesc: "Sends notification messages to a Slack channel.",
  webhookDesc: "Sends notification data to a Zapier, Make or in-house URL.",
  limitReason: "A company can have up to {n} webhooks. Delete one you no longer use to add another.",
  stepService: "Service",
  stepUrl: "Check URL",
  stepEvents: "Notifications",
  fieldName: "Name",
  fieldUrl: "Webhook URL",
  urlHint: "Only https URLs are accepted. After saving, only the domain and last 4 characters are shown.",
  zapTitle: "Connecting Zapier",
  zapBody: "In the first step of your Zap, choose Catch Hook under Webhooks by Zapier and copy the URL. A paid Zapier plan is required.",
  sendTest: "Send test",
  sending: "Sending",
  back: "Back",
  next: "Next",
  finish: "Done",
  cancel: "Cancel",
  testFailedResponse: "Could not connect (response {code}). Check whether the URL was changed or deleted.",
  testFailedReason: "Could not connect ({reason}). Check the URL and try again.",
  okTitle: "Connection confirmed",
  okBody: "{host} received the test.",
  keyTitle: "Signing key",
  keyBody: "Needed only when your own server verifies the sender. It is shown once, so copy and store it if you need it.",
  copy: "Copy",
  copied: "Copied",
  copyAria: "Copy signing key",
  copyFailed: "Could not copy. Select the key and copy it yourself.",
  test: "Send test",
  change: "Edit",
  changeTitle: "Change URL",
  changeHint: "The URL changes once a test sent to the new URL succeeds.",
  logTitle: "Delivery log",
  logRecent: "Last 7 days: {total} · Failed: {failed}",
  keyRotateHint: "The previous key keeps working for 24 hours after you reissue it.",
  reissue: "Reissue",
  newKeyTitle: "New signing key",
  newKeyBody: "It is shown once, so copy and store it if you need it. The previous key keeps working for 24 hours.",
  newKeyDone: "I have saved it",
  keyGone: "The signing key is shown only once. If you need it again, finish adding the webhook and reissue the key on its detail screen.",
  overlapTitle: "Reissue the signing key?",
  overlapBody: "The key was already reissued in the last 24 hours. Reissuing again makes signatures from the first key stop working right away.",
  remove: "Delete webhook",
  removeTitle: "Delete this webhook?",
  removeBody: "Nothing more is sent to this URL and its delivery log is deleted too. This cannot be undone.",
  includeHint: "Also sends guest name, amount, guest count and booking number.",
  includeConfirmBody: "The service behind this URL receives the details below with booking notifications.",
  eventsHint: "Checked notifications are sent to this URL. Changes save right away.",
  previewHint: "Example data",
  logKeep: "Deliveries are kept for 30 days.",
  filterAll: "All",
  filterFailed: "Failed",
  filterFailedCount: "Failed {n}",
  today: "Today",
  yesterday: "Yesterday",
  statusSent: "Sent",
  statusFailed: "Failed",
  statusWait: "Retrying",
  statusNotSent: "Not sent",
  statusPending: "Queued",
  resend: "Resend",
  resendTag: "Resent",
  testEvent: "Test",
  response: "Response {code}",
  nextTry: "Next try {when}",
  tries: "Tries: {n}",
  rejectedToday: "Not sent today because of the daily limit: {n}",
  more: "Show more",
  moreRetry: "Try again",
  logEmpty: "No deliveries yet.",
  logEmptyFailed: "No failed deliveries.",
  loading: "Loading",
  stopTitle: "Sending has stopped",
  stopFailing3d: "Every delivery failed for 3 days, so sending stopped automatically on {when}.",
  stopGone410: "The receiver answered that this URL is no longer in use (response 410), so sending stopped automatically on {when}.",
  stopManual: "Sending was stopped on {when}.",
  stopFailing3dNoTime: "Every delivery failed for 3 days, so sending stopped automatically.",
  stopGone410NoTime: "The receiver answered that this URL is no longer in use (response 410), so sending stopped automatically.",
  stopManualNoTime: "Sending was stopped.",
  stopLastResponse: "The last response was {code}.",
  stopLastReason: "The last failure reason: {reason}.",
  stopNote: "Notifications created while stopped are not sent automatically. Resend the ones you need from the delivery log.",
  resume: "Test and resume",
  changeUrl: "Change URL",
  testOk: "Test delivered (response {code}).",
  testFailResponse: "Test failed (response {code}).",
  testFailReason: "Test failed ({reason}).",
  resumed: "Sending resumed.",
  urlChanged: "URL changed.",
  keyReissued: "Signing key reissued.",
  resent: "Resent.",
  resendQueued: "Resend requested.",
  reasons: {
    timeout: "timed out",
    connect_failed: "connection failed",
    address_not_allowed: "address not allowed",
    invalid_url: "invalid URL",
    other: "unknown error",
  },
  errors: {
    forbidden: "You don't have permission.",
    load_failed: "Could not load. Try again shortly.",
    invalid_url: "The URL format is not valid.",
    not_https: "Only URLs that start with https are accepted.",
    address_not_allowed: "Nothing can be sent to this address. Enter a URL that is reachable from outside.",
    rate_limited: "Too many test sends. Try again in a minute.",
    test_failed: "The test failed. Check the URL.",
    invalid_name: "The name is too long.",
    limit: "No more webhooks can be added. Delete one you no longer use first.",
    save_failed: "Could not save. Try again shortly.",
    not_found: "Webhook not found. It may have been deleted.",
    test_required: "A successful test is needed before this webhook can be used.",
    daily_limit: "Today's delivery limit was reached. Try again tomorrow.",
    failed: "Could not complete. Try again shortly.",
    overlap_active: "The key was already reissued in the last 24 hours.",
    still_open: "This delivery is still in progress. Resend it after it finishes.",
    webhook_not_active: "This webhook is stopped. Resume it before resending.",
  },
};

const DICTIONARIES: Record<Locale, WebhookDictionary> = { ko, ja, en };

export function getWebhookDictionary(locale: Locale): WebhookDictionary {
  return DICTIONARIES[locale];
}
