// 앱 사전(ko · ja · en). 웹과 같은 말은 webCopy.generated.ts(웹 사전에서 뽑은 것)에서, 앱에만 있는 말은 여기서.
// 화면에 보이는 글은 모두 이 파일을 거친다 — 코드에 직접 쓰지 않는다. 한국어에는 한자를 쓰지 않는다.
import type { SearchNames } from '../core/menuSearch';
import { webCopy } from './webCopy.generated';

export const LOCALES = ['ko', 'ja', 'en'] as const;
export type Locale = (typeof LOCALES)[number];

/** 언어 고르기에 보이는 이름 — 각 언어 그대로. */
export const LANGUAGE_NAMES: Record<Locale, string> = { ko: '한국어', ja: '日本語', en: 'English' };

/** 언어 고르기 — 못 읽는 언어로 바뀌어도 찾을 수 있게 어느 언어에서나 같은 글(웹 language-sheet.tsx 와 같다). */
export const LANGUAGE_PICKER = {
  label: 'Language',
  title: '언어 선택 · Language',
  roman: { ko: 'Korean', ja: 'Japanese', en: 'English' },
  mark: { ko: '한', ja: 'あ', en: 'A' },
} as const satisfies { label: string; title: string; roman: Record<Locale, string>; mark: Record<Locale, string> };

const appOnly = {
  ko: {
    loading: '불러오는 중',
    pcSwitchNotice: '회사를 바꾸면 PC 화면도 같은 회사로 바뀌어요.',
    currentCompany: '지금 회사',
    unknownMenu: '새 메뉴',
    configTitle: '앱 설정이 빠져 있어요',
    configBody: '서버 주소와 연결 키를 넣고 앱을 다시 빌드해 주세요.',
    errUnavailable: '지금은 로그인 서버에 연결할 수 없어요. 잠시 뒤 다시 시도해 주세요.',
    errNetwork: '인터넷 연결을 확인한 뒤 다시 시도해 주세요.',
    sessionEnded: '로그인이 끝났어요. 다시 로그인해 주세요.',
    openFailed: '링크를 열 수 없어요',
    notInAppTitle: '앱에서는 아직 열 수 없어요',
    notInAppBody: '이 파일은 아직 앱에서 열거나 저장할 수 없어요. PC나 휴대폰 브라우저에서 Foldy를 열어 확인해 주세요.',
    ok: '확인',
    storageTitle: '로그인 정보를 읽지 못했어요',
    storageBody: '이 기기에 저장된 로그인 정보를 읽지 못했어요. 다시 시도해도 안 되면 다시 로그인해 주세요.',
    signInAgain: '다시 로그인',
    errStorage: '이 기기에 로그인 정보를 저장하지 못했어요. 앱을 껐다 켠 뒤 다시 시도해 주세요.',
    errGoogleUnavailable: '이 기기에서는 Google 로그인을 쓸 수 없어요. Google Play 서비스를 업데이트하거나 이메일로 로그인해 주세요.',
    errGoogleEmailUnverified: '이 Google 계정은 이메일 확인이 끝나지 않았어요. Google 계정에서 이메일을 확인한 뒤 다시 로그인하거나, 이메일과 비밀번호로 로그인해 주세요.',
    emptyCompanyTitle: '아직 대화가 없어요',
    emptyCompanyBody: '손님 메시지가 오면 여기에 보여요.',
    sendUnknown: '보냈는지 확인하지 못했어요. 위 대화에 글이 보이면 들어간 거예요. 안 보이면 같은 글로 다시 보내 주세요.',
    resendChangedTitle: '고친 글을 새로 보낼까요?',
    resendChangedBody: '앞서 보낸 글이 이미 전달됐을 수 있어요. 위 대화에서 확인한 뒤 보내 주세요. 보내면 새 답장으로 한 번 더 나가요.',
    resendChangedYes: '새로 보내기',
    resendChangedNo: '취소',
    noteUnknown: '메모가 저장됐는지 확인하지 못했어요. 대화에서 확인한 뒤 다시 저장해 주세요.',
    taskUnknown: '업무가 만들어졌는지 확인하지 못했어요. 「다시 시도」를 누르면 같은 내용으로 한 번만 만들어져요.',
    taskRetry: '다시 시도',
    taskStale: '처음 보낸 지 10분이 넘어 다시 보내지 않았어요. 이미 만들어졌는지 업무 목록에서 확인해 주세요. 없으면 「새 양식으로」를 눌러 다시 만들 수 있어요.',
    taskFresh: '새 양식으로',
    taskConflict: '이 양식으로 다른 내용이 이미 접수됐어요. 이미 만들어졌는지 업무 목록에서 확인해 주세요. 없으면 「새 양식으로」를 눌러 다시 만들 수 있어요.',
    taskPickClear: '고른 말 지우기',
    codesFor: '{label}, {code}',
    actionUnknown: '처리됐는지 확인하지 못했어요. 대화를 확인한 뒤 다시 해 주세요.',
    photoFromLibrary: '사진 고르기',
    photoTakeNew: '사진 찍기',
    photoNoAccess: '사진을 쓸 수 없어요. 기기 설정에서 Foldy의 사진 · 카메라 사용을 켜 주세요.',
    toLatest: '맨 아래로',
    snoozeHour: '시',
    snoozeMinute: '분',
    guestEmailLabel: '손님 이메일',
    openSettings: '설정 열기',
    punchAgain: '다시 찍기',
    punchNotRecordedTitle: '기록되지 않았어요',
    punchNotRecordedBody: '연결을 확인하고 다시 찍어 주세요.',
    punchUnsureTitle: '기록됐는지 확인하지 못했어요',
    punchUnsureBody: '이미 기록됐을 수 있어요. 연결을 확인한 뒤 다시 확인해 주세요.',
    punchRecheck: '다시 확인',
    punchChecking: '확인 중…',
    punchChangedTitle: '근무 기록이 바뀌었어요',
    punchChangedBody: '다른 기기나 관리자가 먼저 바꿨을 수 있어요. 홈에서 지금 상태를 확인해 주세요.',
    punchClosedTitle: '퇴근이 기록돼 있어요',
    punchVoidedTitle: '이 근무는 무효 처리됐어요',
    punchVoidedBody: '관리자에게 확인하거나 정정 요청을 보내 주세요.',
    punchGpsTitle: '위치를 확인할 수 없어요',
    punchGpsWeakHint: '위치가 정확하지 않아요. 창가나 건물 밖에서 다시 시도해 주세요.',
    punchGpsBlockedHint: '기기 설정에서 Foldy의 위치 권한을 허용한 뒤 다시 시도해 주세요.',
    punchGpsCoarse: '대략적 위치만 허용됨',
    punchGpsCoarseHint: '기기 설정에서 Foldy의 정확한 위치를 켠 뒤 다시 시도해 주세요.',
    punchGpsOff: '위치 서비스 꺼짐',
    punchGpsOffHint: '기기 설정에서 위치 서비스를 켠 뒤 다시 시도해 주세요.',
    // 오늘 내 방 — 웹에 없는 글(출입 번호를 눌러서 보기 · 구역을 못 읽음 · 저장 여부 모름).
    roomsCodeShow: '번호 보기',
    roomsCodeShowFor: '{room} 출입 번호 보기',
    roomsCodeHide: '번호 숨기기',
    roomsCodeLoading: '번호를 읽는 중',
    roomsCodeFailed: '번호를 못 읽었어요',
    roomsCodeNone: '번호 없음',
    roomsCodeNotAssigned: '내게 배정된 방이 아니라 번호를 볼 수 없어요',
    roomsCodeSupport: '지원 접속 중에는 번호를 볼 수 없어요',
    roomsDayError: '오늘 방을 읽지 못했어요',
    roomsDayErrorBody: '배정이 없다는 뜻이 아니에요. 다시 읽어 주세요.',
    roomsStaleError: '닫지 않은 지난 청소가 있는지 확인하지 못했어요',
    roomsUnsureTitle: '저장됐는지 확인하지 못했어요',
    roomsUnsureBody: '이미 저장됐을 수 있어요. 연결을 확인한 뒤 다시 읽어 주세요.',
    roomsNotFresh: '새로 읽지 못했어요. 마지막으로 읽은 내용이에요.',
    roomsChecking: '확인 중',
    roomsErrSave: '저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.',
    roomsDeniedTitle: '이 화면을 볼 수 없어요',
    requestsHandle: '처리',
    requestsMissingTitle: '요청을 찾을 수 없습니다',
    requestsPick: '요청을 선택하세요',
    requestsPhoto: '사진 {n}',
    requestsTruncated: '최근 항목만 표시됩니다. 기간을 좁혀 주세요.',
    requestsFailedTitle: '일부 요청을 불러오지 못했습니다',
    requestsOpenWeb: '웹에서 열기',
    requestsDeleteWebTitle: '웹에서 삭제',
    requestsDeleteWebBody: '삭제는 웹 화면에서 진행합니다. 목록에서 해당 요청의 삭제 버튼을 눌러 주세요.',
    requestsCancel: '취소',
    roomsDeniedBody: '청소 배정 대상이 아니거나 권한이 바뀌었어요. 관리자에게 확인해 주세요.',
    roomsMapOpen: '{room} 지도 열기',
    boardAlreadyGone: '이미 빠져 있었어요',
    boardAlreadyIn: '이미 들어 있었어요',
    boardSaving: '저장하는 중…',
    boardPeopleError: '사람 목록을 읽지 못해 담당을 바꿀 수 없어요. 다시 읽어 주세요.',
    boardRoomsError: '방 목록을 읽지 못했어요',
    boardRoomsErrorBody: '방이 없다는 뜻이 아니에요. 다시 읽어 주세요.',
    boardRoomUnsure: '확인 중이라 지금은 바꿀 수 없어요',
    boardPutFor: '{room} 담당 넣기',
    boardPersonLoad: '오늘 몫 {n}',
    boardSummaryLabel: '진행 {pct}%',
    boardDeniedBody: '청소 배정 권한이 없거나 권한이 바뀌었어요. 관리자에게 확인해 주세요.',
  },
  ja: {
    loading: '読み込み中',
    pcSwitchNotice: '会社を切り替えると、PCの画面も同じ会社に切り替わります。',
    currentCompany: '現在の会社',
    unknownMenu: '新しいメニュー',
    configTitle: 'アプリの設定が不足しています',
    configBody: 'サーバーのアドレスと接続キーを設定して、アプリをもう一度ビルドしてください。',
    errUnavailable: 'ただいまログインサーバーに接続できません。しばらくしてからもう一度お試しください。',
    errNetwork: 'インターネット接続を確認して、もう一度お試しください。',
    sessionEnded: 'ログインが終了しました。もう一度ログインしてください。',
    openFailed: 'リンクを開けませんでした',
    notInAppTitle: 'アプリではまだ開けません',
    notInAppBody: 'このファイルは、まだアプリで開いたり保存したりできません。PCまたはスマートフォンのブラウザでFoldyを開いてご確認ください。',
    ok: 'OK',
    storageTitle: 'ログイン情報を読み込めませんでした',
    storageBody: 'この端末に保存されたログイン情報を読み込めませんでした。もう一度試しても解決しない場合は、ログインし直してください。',
    signInAgain: 'ログインし直す',
    errStorage: 'この端末にログイン情報を保存できませんでした。アプリを再起動して、もう一度お試しください。',
    errGoogleUnavailable: 'この端末ではGoogleログインを利用できません。Google Play開発者サービスを更新するか、メールアドレスでログインしてください。',
    errGoogleEmailUnverified: 'このGoogleアカウントはメールアドレスの確認が済んでいません。Googleアカウントで確認を済ませてからもう一度ログインするか、メールアドレスとパスワードでログインしてください。',
    emptyCompanyTitle: 'まだ会話はありません',
    emptyCompanyBody: 'ゲストからメッセージが届くと、ここに表示されます。',
    sendUnknown: '送信できたか確認できませんでした。上の会話に表示されていれば送信されています。表示されていない場合は、同じ内容でもう一度送信してください。',
    resendChangedTitle: '修正した内容を新しく送信しますか?',
    resendChangedBody: '先ほどの内容はすでに届いている可能性があります。上の会話で確認してから送信してください。送信すると、新しい返信としてもう一度送られます。',
    resendChangedYes: '新しく送信',
    resendChangedNo: 'キャンセル',
    noteUnknown: 'メモが保存されたか確認できませんでした。会話を確認してから、もう一度保存してください。',
    taskUnknown: '業務が作成されたか確認できませんでした。「再試行」を押すと、同じ内容で一度だけ作成されます。',
    taskRetry: '再試行',
    taskStale: '最初の送信から10分以上たったため、再送信していません。業務一覧ですでに作成されていないか確認してください。なければ「新しいフォームで」を押して作成し直せます。',
    taskFresh: '新しいフォームで',
    taskConflict: 'このフォームで別の内容がすでに受け付けられています。業務一覧ですでに作成されていないか確認してください。なければ「新しいフォームで」を押して作成し直せます。',
    taskPickClear: '選んだ発言をクリア',
    codesFor: '{label}、{code}',
    actionUnknown: '処理されたか確認できませんでした。会話を確認してから、もう一度お試しください。',
    photoFromLibrary: '写真を選ぶ',
    photoTakeNew: '写真を撮る',
    photoNoAccess: '写真を使用できません。端末の設定でFoldyの写真・カメラの使用を許可してください。',
    toLatest: '一番下へ',
    snoozeHour: '時',
    snoozeMinute: '分',
    guestEmailLabel: 'ゲストのメールアドレス',
    openSettings: '設定を開く',
    punchAgain: 'もう一度読み取る',
    punchNotRecordedTitle: '記録されていません',
    punchNotRecordedBody: '接続を確認して、もう一度読み取ってください。',
    punchUnsureTitle: '記録されたか確認できませんでした',
    punchUnsureBody: 'すでに記録されている可能性があります。接続を確認してから、もう一度確認してください。',
    punchRecheck: 'もう一度確認',
    punchChecking: '確認中…',
    punchChangedTitle: '勤務記録が変わりました',
    punchChangedBody: '別の端末か管理者が先に変更した可能性があります。ホームで現在の状態を確認してください。',
    punchClosedTitle: '退勤が記録されています',
    punchVoidedTitle: 'この勤務は無効になっています',
    punchVoidedBody: '管理者に確認するか、修正申請を送ってください。',
    punchGpsTitle: '位置情報を確認できません',
    punchGpsWeakHint: '位置情報が正確ではありません。窓際か建物の外で再試行してください。',
    punchGpsBlockedHint: '端末の設定でFoldyの位置情報を許可してから再試行してください。',
    punchGpsCoarse: 'おおよその位置のみ許可',
    punchGpsCoarseHint: '端末の設定でFoldyの正確な位置情報をオンにしてから再試行してください。',
    punchGpsOff: '位置情報サービスがオフです',
    punchGpsOffHint: '端末の設定で位置情報サービスをオンにしてから再試行してください。',
    // 오늘 내 방 — 웹에 없는 글(출입 번호를 눌러서 보기 · 구역을 못 읽음 · 저장 여부 모름).
    roomsCodeShow: '番号を表示',
    roomsCodeShowFor: '{room} の入室番号を表示',
    roomsCodeHide: '番号を隠す',
    roomsCodeLoading: '番号を読み込み中',
    roomsCodeFailed: '番号を読み込めませんでした',
    roomsCodeNone: '番号なし',
    roomsCodeNotAssigned: '割り当てられた部屋ではないため、番号を表示できません',
    roomsCodeSupport: 'サポート接続中は番号を表示できません',
    roomsDayError: '今日の部屋を読み込めませんでした',
    roomsDayErrorBody: '割り当てがないという意味ではありません。もう一度読み込んでください。',
    roomsStaleError: '閉じていない過去の清掃があるか確認できませんでした',
    roomsUnsureTitle: '保存されたか確認できませんでした',
    roomsUnsureBody: 'すでに保存されている可能性があります。接続を確認して、もう一度読み込んでください。',
    roomsNotFresh: '更新できませんでした。最後に読み込んだ内容です。',
    roomsChecking: '確認中',
    roomsErrSave: '保存できませんでした。しばらくしてからもう一度お試しください。',
    roomsDeniedTitle: 'この画面は表示できません',
    requestsHandle: '処理',
    requestsMissingTitle: 'リクエストが見つかりません',
    requestsPick: 'リクエストを選択してください',
    requestsPhoto: '写真 {n}',
    requestsTruncated: '最近の項目のみ表示しています。期間を絞ってください。',
    requestsFailedTitle: '一部のリクエストを読み込めませんでした',
    requestsOpenWeb: 'Webで開く',
    requestsDeleteWebTitle: 'Webで削除',
    requestsDeleteWebBody: '削除はWeb画面で行います。一覧で該当リクエストの削除ボタンを押してください。',
    requestsCancel: 'キャンセル',
    roomsDeniedBody: '清掃の割り当て対象ではないか、権限が変わりました。管理者に確認してください。',
    roomsMapOpen: '{room}の地図を開く',
    boardAlreadyGone: 'すでに外れていました',
    boardAlreadyIn: 'すでに入っていました',
    boardSaving: '保存中…',
    boardPeopleError: 'スタッフ一覧を読み込めないため、担当を変更できません。もう一度読み込んでください。',
    boardRoomsError: '部屋の一覧を読み込めませんでした',
    boardRoomsErrorBody: '部屋がないという意味ではありません。もう一度読み込んでください。',
    boardRoomUnsure: '確認中のため、今は変更できません',
    boardPutFor: '{room}に担当を入れる',
    boardPersonLoad: '今日の担当量 {n}',
    boardSummaryLabel: '進み具合 {pct}%',
    boardDeniedBody: '清掃の割り当て権限がないか、権限が変わりました。管理者に確認してください。',
  },
  en: {
    loading: 'Loading',
    pcSwitchNotice: 'Switching companies also switches your desktop screens.',
    currentCompany: 'Current company',
    unknownMenu: 'New menu',
    configTitle: 'App settings are missing',
    configBody: 'Add the server address and connection key, then build the app again.',
    errUnavailable: "We can't reach the sign-in server right now. Please try again in a moment.",
    errNetwork: 'Check your internet connection and try again.',
    sessionEnded: 'You were signed out. Please sign in again.',
    openFailed: "Couldn't open the link",
    notInAppTitle: "Can't open this in the app yet",
    notInAppBody: "This file can't be opened or saved in the app yet. Open Foldy in a browser on your computer or phone to view it.",
    ok: 'OK',
    storageTitle: "Couldn't read your sign-in",
    storageBody: "We couldn't read the sign-in saved on this device. If trying again doesn't work, please sign in again.",
    signInAgain: 'Sign in again',
    errStorage: "We couldn't save your sign-in on this device. Restart the app and try again.",
    errGoogleUnavailable: "Google sign-in isn't available on this device. Update Google Play services or sign in with your email.",
    errGoogleEmailUnverified: "This Google account's email isn't verified yet. Verify it in your Google account and sign in again, or sign in with your email and password.",
    emptyCompanyTitle: 'No conversations yet',
    emptyCompanyBody: 'Guest messages show up here when they arrive.',
    sendUnknown: "We couldn't confirm it was sent. If it appears in the conversation above, it went through. If not, send the same text again.",
    resendChangedTitle: 'Send the edited reply as new?',
    resendChangedBody: 'Your earlier reply may already have been delivered. Check the conversation above first. Sending now goes out as one more reply.',
    resendChangedYes: 'Send as new',
    resendChangedNo: 'Cancel',
    noteUnknown: "We couldn't confirm the note was saved. Check the conversation, then save it again.",
    taskUnknown: "We couldn't confirm the task was created. Tap Try again to create it once with the same details.",
    taskRetry: 'Try again',
    taskStale:
      "More than 10 minutes have passed since the first attempt, so it wasn't sent again. Check the task list to see whether it was already created. If not, tap Start a new form to create it.",
    taskFresh: 'Start a new form',
    taskConflict: 'This form was already submitted with different details. Check the task list to see whether it was already created. If not, tap Start a new form to create it.',
    taskPickClear: 'Clear picked messages',
    codesFor: '{label}, {code}',
    actionUnknown: "We couldn't confirm that went through. Check the conversation, then try again.",
    photoFromLibrary: 'Choose photos',
    photoTakeNew: 'Take a photo',
    photoNoAccess: "Foldy can't use your photos. Turn on photo and camera access for Foldy in your device settings.",
    toLatest: 'Jump to latest',
    snoozeHour: 'Hour',
    snoozeMinute: 'Minute',
    guestEmailLabel: "Guest's email",
    openSettings: 'Open settings',
    punchAgain: 'Scan again',
    punchNotRecordedTitle: "It wasn't recorded",
    punchNotRecordedBody: 'Check your connection and scan again.',
    punchUnsureTitle: "We couldn't confirm it was recorded",
    punchUnsureBody: 'It may already be recorded. Check your connection, then check again.',
    punchRecheck: 'Check again',
    punchChecking: 'Checking…',
    punchChangedTitle: 'Your attendance record changed',
    punchChangedBody: 'Another device or a manager may have changed it first. Check your current status on the attendance home.',
    punchClosedTitle: 'Your clock-out is recorded',
    punchVoidedTitle: 'This shift was voided',
    punchVoidedBody: 'Check with a manager or send a correction request.',
    punchGpsTitle: "We couldn't confirm your location",
    punchGpsWeakHint: "Your location isn't accurate enough. Try again near a window or outside.",
    punchGpsBlockedHint: 'Allow location for Foldy in your device settings, then try again.',
    punchGpsCoarse: 'Approximate location only',
    punchGpsCoarseHint: 'Turn on precise location for Foldy in your device settings, then try again.',
    punchGpsOff: 'Location services off',
    punchGpsOffHint: 'Turn on location services in your device settings, then try again.',
    // 오늘 내 방 — 웹에 없는 글(출입 번호를 눌러서 보기 · 구역을 못 읽음 · 저장 여부 모름).
    roomsCodeShow: 'Show code',
    roomsCodeShowFor: 'Show door code for {room}',
    roomsCodeHide: 'Hide code',
    roomsCodeLoading: 'Loading code',
    roomsCodeFailed: "Couldn't load the code",
    roomsCodeNone: 'No code',
    roomsCodeNotAssigned: "This room isn't assigned to you, so the code is hidden",
    roomsCodeSupport: 'Codes are hidden during support access',
    roomsDayError: "Couldn't load today's rooms",
    roomsDayErrorBody: "This doesn't mean you have no rooms. Load again.",
    roomsStaleError: "Couldn't check for an earlier cleaning left open",
    roomsUnsureTitle: "We couldn't confirm it was saved",
    roomsUnsureBody: 'It may already be saved. Check your connection, then load again.',
    roomsNotFresh: "Couldn't refresh. This is the last loaded view.",
    roomsChecking: 'Checking',
    roomsErrSave: "Couldn't save. Try again in a moment.",
    roomsDeniedTitle: "You can't open this screen",
    requestsHandle: 'Process',
    requestsMissingTitle: 'Request not found',
    requestsPick: 'Select a request',
    requestsPhoto: 'Photo {n}',
    requestsTruncated: 'Showing recent items only. Narrow the date range.',
    requestsFailedTitle: "Couldn't load some requests",
    requestsOpenWeb: 'Open on web',
    requestsDeleteWebTitle: 'Delete on web',
    requestsDeleteWebBody: 'Deleting is done on the web screen. Use the delete button on the request in the list.',
    requestsCancel: 'Cancel',
    roomsDeniedBody: "You're not on the cleaning roster, or your access changed. Check with a manager.",
    roomsMapOpen: 'Open map for {room}',
    boardAlreadyGone: 'Already removed',
    boardAlreadyIn: 'Already assigned',
    boardSaving: 'Saving…',
    boardPeopleError: "Couldn't load the staff list, so assignments can't be changed. Load again.",
    boardRoomsError: "Couldn't load the room list",
    boardRoomsErrorBody: "This doesn't mean there are no rooms. Load again.",
    boardRoomUnsure: "Still checking — can't change this now",
    boardPutFor: 'Assign someone to {room}',
    boardPersonLoad: 'Load today {n}',
    boardSummaryLabel: '{pct}% done',
    boardDeniedBody: "You don't have permission to assign cleaning, or it changed. Check with your admin.",
  },
} as const;

export type AppOnlyKey = keyof (typeof appOnly)['ko'];
export type WebKey = keyof (typeof webCopy)['ko']['text'];
export type Copy = Record<WebKey | AppOnlyKey, string>;

const merged: Record<Locale, Copy> = {
  ko: { ...webCopy.ko.text, ...appOnly.ko },
  ja: { ...webCopy.ja.text, ...appOnly.ja },
  en: { ...webCopy.en.text, ...appOnly.en },
};

export function copyFor(locale: Locale): Copy {
  return merged[locale];
}

export const appOnlyCopy: Record<Locale, Record<AppOnlyKey, string>> = appOnly;

type NavEntry = { label: string; tabLabel: string };

function navEntry(locale: Locale, id: string): NavEntry | null {
  const table = webCopy[locale].nav as Record<string, NavEntry>;
  return Object.prototype.hasOwnProperty.call(table, id) ? table[id] : null;
}

/** 메뉴 이름. 앱이 모르는 id(서버에 새 메뉴가 생겼을 때)는 「새 메뉴」로 보여 주고 죽지 않는다. */
export function navLabel(locale: Locale, id: string): string {
  return navEntry(locale, id)?.label ?? merged[locale].unknownMenu;
}

/** 하단 탭 · 레일의 짧은 이름. */
export function navTabLabel(locale: Locale, id: string): string {
  return navEntry(locale, id)?.tabLabel ?? merged[locale].unknownMenu;
}

/** 메뉴 찾기용 이름(세 언어 · 소문자). */
export const searchNames: SearchNames = webCopy.search;

export type GroupKey = keyof (typeof webCopy)['ko']['groups'];

export function groupLabel(locale: Locale, key: GroupKey): string {
  return webCopy[locale].groups[key];
}

export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : whole,
  );
}

export function resolveLocale(tag: string | null | undefined): Locale {
  const lang = (tag ?? '').trim().toLowerCase().split(/[-_]/)[0];
  if (lang === 'ko') return 'ko';
  if (lang === 'ja') return 'ja';
  return 'en';
}

/** 손님 메시지 화면 문구 — 전부 웹 사전(`guestMessages`)에서 뽑은 것이라 웹과 같은 말이다. */
export type GuestCopy = Record<keyof (typeof webCopy)['ko']['gm'], string>;

export function guestCopyFor(locale: Locale): GuestCopy {
  return webCopy[locale].gm;
}

/** 네이티브 홈 문구 — 전부 웹 홈이 쓰는 사전에서 뽑은 것이다. */
export type HomeCopy = Record<keyof (typeof webCopy)['ko']['home'], string>;

export function homeCopyFor(locale: Locale): HomeCopy {
  return webCopy[locale].home;
}

/** 네이티브 근태 홈 문구 — 전부 웹 근태 홈이 쓰는 사전에서 뽑은 것이다. */
export type AttendanceCopy = Record<keyof (typeof webCopy)['ko']['attendance'], string>;

export function attendanceCopyFor(locale: Locale): AttendanceCopy {
  return webCopy[locale].attendance;
}

/** 네이티브 「오늘 내 방」 문구 — 전부 웹 화면(today-rooms-view)이 쓰는 사전에서 뽑은 것이다. */
export type CleaningCopy = Record<keyof (typeof webCopy)['ko']['cleaning'], string>;

export function cleaningCopyFor(locale: Locale): CleaningCopy {
  return webCopy[locale].cleaning;
}

/** 네이티브 「업무 요청」 문구 — 전부 웹 화면(requests)이 쓰는 사전에서 뽑은 것이다. */
export type RequestsCopy = Record<keyof (typeof webCopy)['ko']['requests'], string>;

export function requestsCopyFor(locale: Locale): RequestsCopy {
  return webCopy[locale].requests;
}
