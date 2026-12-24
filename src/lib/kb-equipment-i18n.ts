import type { Locale } from "@/lib/i18n";

// 지식베이스 「설비」 문구(docs/product/51a §10-18). `{n}` · `{name}` 같은 자리는 화면에서 채운다. 함수 값은 두지 않는다.
export type KbEquipmentKindKey = "elevator" | "safe" | "washer" | "dryer" | "netflix";

/** 화면이 문구로 바꿔 보여 주는 실패 — 서버 오류 키와 화면에서 먼저 거르는 파일 · 주소 오류. */
export type KbEquipmentErrorKey =
  | "forbidden"
  | "invalid"
  | "not_found"
  | "failed"
  | "duplicate"
  | "limit"
  | "consent_required"
  | "ai_disabled"
  | "busy"
  | "invalid_url"
  | "link_exists"
  | "links_full"
  | "unsupported_type"
  | "file_too_large"
  | "file_too_many_pages"
  | "files_full"
  | "bytes_full"
  | "upload_failed";

export type KbEquipmentDictionary = {
  /** 기본 설비 이름 — 서버도 이 표에서 고른다. */
  kinds: Record<KbEquipmentKindKey, string>;
  view: string;
  tableAria: string;
  colRoom: string;
  roomCount: string;
  present: string;
  absent: string;
  unknown: string;
  /** 칸 안 짧은 표시 — AI 가 채운 값 · 자료와 다른 값. */
  cellAi: string;
  cellConflict: string;
  /** 칸 버튼 읽어 주기: `{place}` · `{kind}` · `{value}`. */
  cellAria: string;
  filterBuildingAria: string;
  filterBuildingAll: string;
  filterStatusAria: string;
  statusAll: string;
  statusUnknown: string;
  statusConflict: string;
  searchPlaceholder: string;
  countUnknown: string;
  countUnknownNote: string;
  countConflict: string;
  countAllSet: string;
  menuAria: string;
  menuHumanSet: string;
  menuAiFilled: string;
  menuSourceReference: string;
  menuSourceListing: string;
  /** `{value}` = 자료가 말하는 값. */
  menuConflict: string;
  menuUnknownNote: string;
  menuReadOnly: string;
  selectRoom: string;
  selectBuilding: string;
  bulkCount: string;
  bulkKindAria: string;
  bulkClear: string;
  /** 골라 두었지만 필터 · 검색으로 가려져 묶음 대상에서 빠진 객실: `{n}`. */
  bulkHidden: string;
  /** 고른 줄에서 묶음 막대로 건너뛰는 키보드용 버튼: `{n}`. */
  bulkJump: string;
  saved: string;
  savedMany: string;
  undo: string;
  undone: string;
  undoFailed: string;
  undoPartial: string;
  /** 키보드로 닿는 「방금 수정 되돌리기」(Ctrl/⌘+Z 도 같은 일). */
  undoLast: string;
  fillTitle: string;
  fillLead: string;
  fillUrlLabel: string;
  fillUrlPlaceholder: string;
  fillUrlSubmit: string;
  fillUrlSending: string;
  fillFile: string;
  fillFileHint: string;
  fillUploading: string;
  fillReading: string;
  fillRunning: string;
  fillDone: string;
  fillDoneConflicts: string;
  fillDoneNone: string;
  fillFailed: string;
  fillAgain: string;
  fillRetry: string;
  /** 회사에 등록된 리스팅 전부 · 읽다 남은 리스팅에서 입력: `{n}`. */
  fillListings: string;
  fillListingsRest: string;
  /** 읽는 중: `{done}` / `{total}`. */
  fillListingsRunning: string;
  fillListingsFailed: string;
  fillCapped: string;
  fillAddedListing: string;
  fillAddedReference: string;
  fillAddedFile: string;
  fillListingUnreadable: string;
  fillListingNotLinked: string;
  fillNoConsent: string;
  fillAiOff: string;
  fillViewOnly: string;
  addKind: string;
  addTitle: string;
  addName: string;
  addNameIn: string;
  addNamePlaceholder: string;
  addOtherLanguages: string;
  addLevel: string;
  addLevelRoom: string;
  addLevelBuilding: string;
  addSubmit: string;
  addSaving: string;
  addNameRequired: string;
  added: string;
  customTitle: string;
  deleteKind: string;
  deleteTitle: string;
  deleteBody: string;
  deleteConfirm: string;
  deleted: string;
  cancel: string;
  emptyBuildingsTitle: string;
  emptyBuildingsBody: string;
  emptyRooms: string;
  emptyFilterTitle: string;
  emptyFilterBody: string;
  resetFilters: string;
  forbiddenTitle: string;
  forbiddenBody: string;
  errorTitle: string;
  errorBody: string;
  retry: string;
  loading: string;
  errors: Record<KbEquipmentErrorKey, string>;
  /** 검토 패널의 객실 고르기. */
  pick: {
    modeAria: string;
    modeBuilding: string;
    modeRooms: string;
    roomsAria: string;
    searchPlaceholder: string;
    selectAll: string;
    clearAll: string;
    noneSelected: string;
    appliesTo: string;
    noRooms: string;
    noMatch: string;
    loading: string;
    loadFailed: string;
    tooMany: string;
    approvedRooms: string;
    /** `{rooms}` = 이미 승인된 답이 있는 객실 이름들. */
    roomHasAnswer: string;
    dropTaken: string;
    scopeRooms: string;
  };
};

export const kbEquipmentDictionary: Record<Locale, KbEquipmentDictionary> = {
  ko: {
    kinds: { elevator: "엘리베이터", safe: "금고", washer: "세탁기", dryer: "건조기", netflix: "넷플릭스" },
    view: "설비",
    tableAria: "건물 · 객실별 설비",
    colRoom: "건물 / 객실",
    roomCount: "객실 {n}개",
    present: "있음",
    absent: "없음",
    unknown: "미확인",
    cellAi: "AI",
    cellConflict: "자료와 다름",
    cellAria: "{place} {kind}: {value}",
    filterBuildingAria: "건물",
    filterBuildingAll: "전체 건물",
    filterStatusAria: "상태",
    statusAll: "전체 상태",
    statusUnknown: "미확인",
    statusConflict: "자료와 다름",
    searchPlaceholder: "건물 · 객실 검색",
    countUnknown: "미확인 {n}개",
    countUnknownNote: "AI는 「직원이 확인해 드리겠습니다」로 답합니다",
    countConflict: "자료와 다름 {n}개",
    countAllSet: "모든 설비를 확인했습니다",
    menuAria: "설비 값",
    menuHumanSet: "직원이 입력한 값입니다.",
    menuAiFilled: "AI가 자료에서 입력했습니다.",
    menuSourceReference: "참고 자료",
    menuSourceListing: "리스팅",
    menuConflict: "자료에는 「{value}」으로 적혀 있습니다.",
    menuUnknownNote: "미확인이면 AI는 「직원이 확인해 드리겠습니다」로 답합니다.",
    menuReadOnly: "값을 수정할 권한이 없습니다.",
    selectRoom: "{name} 선택",
    selectBuilding: "{name} 객실 전체 선택",
    bulkCount: "객실 {n}개 선택",
    bulkKindAria: "설비",
    bulkClear: "선택 해제",
    bulkHidden: "필터로 숨겨진 객실 {n}개 제외",
    bulkJump: "선택한 객실 {n}개 일괄 수정으로 이동",
    saved: "설비를 수정했습니다.",
    savedMany: "객실 {n}개의 설비를 수정했습니다.",
    undo: "되돌리기",
    undone: "되돌렸습니다.",
    undoFailed: "되돌리지 못했습니다. 표를 다시 불러왔습니다.",
    undoPartial: "일부 객실만 되돌렸습니다. 표를 다시 불러왔으니 값을 확인해 주세요.",
    undoLast: "방금 수정 되돌리기",
    fillTitle: "자동 입력",
    fillLead: "홈페이지나 리스팅 주소, 파일을 등록하면 AI가 표를 입력합니다. 직원이 입력한 값은 변경하지 않습니다.",
    fillUrlLabel: "홈페이지 · 리스팅 주소",
    fillUrlPlaceholder: "https://",
    fillUrlSubmit: "등록",
    fillUrlSending: "등록 중",
    fillFile: "파일 업로드",
    fillFileHint: "PDF · Word · 텍스트 · 이미지",
    fillUploading: "업로드 중",
    fillReading: "파일 확인 중",
    fillRunning: "자료를 읽고 표를 입력하는 중입니다.",
    fillDone: "{n}칸 입력",
    fillDoneConflicts: "자료와 다름 {n}칸",
    fillDoneNone: "새로 입력할 값이 없습니다",
    fillFailed: "자동 입력에 실패했습니다.",
    fillAgain: "자료에서 다시 입력",
    fillRetry: "다시 시도",
    fillListings: "등록된 리스팅 {n}개에서 입력",
    fillListingsRest: "남은 리스팅 {n}개에서 입력",
    fillListingsRunning: "리스팅 {total}개 중 {done}개 완료",
    fillListingsFailed: "읽지 못한 리스팅 {n}개",
    fillCapped: "AI 사용 한도에 도달해 자동 입력을 중단했습니다.",
    fillAddedListing: "리스팅을 등록했습니다. 표를 입력하는 중입니다.",
    fillAddedReference: "주소를 참고 자료에 등록했습니다. 표를 입력하는 중입니다.",
    fillAddedFile: "파일을 참고 자료에 등록했습니다. 표를 입력하는 중입니다.",
    fillListingUnreadable: "이 리스팅은 자동으로 읽을 수 없습니다. 리스팅 화면을 캡처하거나 PDF로 저장해 「파일 업로드」로 등록해 주세요.",
    fillListingNotLinked: "회사에 연결된 리스팅이 아닙니다. 리스팅 화면을 캡처하거나 PDF로 저장해 「파일 업로드」로 등록해 주세요.",
    fillNoConsent: "해외 처리 동의가 없어 자동 입력을 사용할 수 없습니다. 표는 직접 수정할 수 있습니다.",
    fillAiOff: "회사 AI가 꺼져 있어 자동 입력을 사용할 수 없습니다. 표는 직접 수정할 수 있습니다.",
    fillViewOnly: "AI가 참고 자료와 리스팅에서 입력한 값은 「AI」로 표시됩니다.",
    addKind: "설비 추가",
    addTitle: "설비 추가",
    addName: "이름",
    addNameIn: "이름 · {lang}",
    addNamePlaceholder: "예: 식기세척기",
    addOtherLanguages: "다른 언어 이름",
    addLevel: "적용 단위",
    addLevelRoom: "객실",
    addLevelBuilding: "건물",
    addSubmit: "추가",
    addSaving: "추가 중",
    addNameRequired: "이름을 입력해 주세요.",
    added: "설비를 추가했습니다.",
    customTitle: "추가한 설비",
    deleteKind: "{name} 삭제",
    deleteTitle: "「{name}」 설비를 삭제할까요?",
    deleteBody: "이 설비에 입력된 값이 모두 삭제되며 복구할 수 없습니다.",
    deleteConfirm: "삭제",
    deleted: "설비를 삭제했습니다.",
    cancel: "취소",
    emptyBuildingsTitle: "등록된 건물이 없습니다",
    emptyBuildingsBody: "건물과 객실을 등록하면 설비를 관리할 수 있습니다.",
    emptyRooms: "등록된 객실이 없습니다",
    emptyFilterTitle: "조건에 맞는 객실이 없습니다",
    emptyFilterBody: "필터나 검색어를 변경해 보세요.",
    resetFilters: "필터 초기화",
    forbiddenTitle: "설비를 볼 권한이 없습니다",
    forbiddenBody: "지식베이스 보기 권한이 필요합니다. 관리자에게 문의해 주세요.",
    errorTitle: "설비를 불러오지 못했습니다",
    errorBody: "잠시 후 다시 시도해 주세요.",
    retry: "다시 시도",
    loading: "설비를 불러오는 중",
    errors: {
      forbidden: "권한이 없습니다.",
      invalid: "입력값을 확인해 주세요.",
      not_found: "대상을 찾을 수 없습니다. 표를 새로 고쳐 주세요.",
      failed: "처리하지 못했습니다. 잠시 후 다시 시도해 주세요.",
      duplicate: "같은 이름의 설비가 이미 있습니다.",
      limit: "설비를 더 추가할 수 없습니다.",
      consent_required: "해외 처리 동의가 없어 자동 입력을 사용할 수 없습니다.",
      ai_disabled: "회사 AI가 꺼져 있어 자동 입력을 사용할 수 없습니다.",
      busy: "자동 입력이 진행 중입니다. 완료된 후 다시 시도해 주세요.",
      invalid_url: "주소 형식을 확인해 주세요. 예: https://example.com",
      link_exists: "이미 등록된 링크입니다. 「자료에서 다시 입력」을 눌러 주세요.",
      links_full: "링크 등록 한도에 도달했습니다. 참고 자료에서 사용하지 않는 링크를 삭제해 주세요.",
      unsupported_type: "지원하지 않는 파일 형식입니다. PDF · Word · 텍스트 · 이미지만 등록할 수 있습니다.",
      file_too_large: "파일 용량이 한도를 초과했습니다.",
      file_too_many_pages: "파일의 페이지 수가 한도를 초과했습니다.",
      files_full: "파일 등록 한도에 도달했습니다. 참고 자료에서 사용하지 않는 파일을 삭제해 주세요.",
      bytes_full: "저장 용량 한도에 도달했습니다. 참고 자료에서 사용하지 않는 파일을 삭제해 주세요.",
      upload_failed: "업로드에 실패했습니다. 다시 시도해 주세요.",
    },
    pick: {
      modeAria: "적용 범위",
      modeBuilding: "건물 전체",
      modeRooms: "객실 선택",
      roomsAria: "객실",
      searchPlaceholder: "객실 검색",
      selectAll: "전체 선택",
      clearAll: "선택 해제",
      noneSelected: "객실을 선택해 주세요.",
      appliesTo: "선택한 객실 {n}개에만 적용됩니다. 나머지 객실은 현재 승인된 답변을 그대로 사용합니다.",
      noRooms: "이 건물에 등록된 객실이 없습니다.",
      noMatch: "검색 결과가 없습니다.",
      loading: "객실을 불러오는 중",
      loadFailed: "객실을 불러오지 못했습니다.",
      tooMany: "한 번에 {n}개 객실까지 승인할 수 있습니다.",
      approvedRooms: "객실 {n}개에 승인했습니다.",
      roomHasAnswer: "이미 승인된 답변이 있는 객실: {rooms}. 해당 객실을 제외하면 나머지 객실에 승인할 수 있습니다. 해당 객실의 답변은 답 표에서 수정해 주세요.",
      dropTaken: "해당 객실 제외",
      scopeRooms: "객실 {n}개",
    },
  },
  ja: {
    kinds: { elevator: "エレベーター", safe: "金庫", washer: "洗濯機", dryer: "乾燥機", netflix: "Netflix" },
    view: "設備",
    tableAria: "建物・客室別の設備",
    colRoom: "建物 / 客室",
    roomCount: "客室 {n}室",
    present: "あり",
    absent: "なし",
    unknown: "未確認",
    cellAi: "AI",
    cellConflict: "資料と相違",
    cellAria: "{place} {kind}: {value}",
    filterBuildingAria: "建物",
    filterBuildingAll: "すべての建物",
    filterStatusAria: "ステータス",
    statusAll: "すべてのステータス",
    statusUnknown: "未確認",
    statusConflict: "資料と相違",
    searchPlaceholder: "建物・客室を検索",
    countUnknown: "未確認 {n}件",
    countUnknownNote: "AIは「スタッフが確認いたします」と回答します",
    countConflict: "資料と相違 {n}件",
    countAllSet: "すべての設備を確認済みです",
    menuAria: "設備の値",
    menuHumanSet: "スタッフが入力した値です。",
    menuAiFilled: "AIが資料から入力しました。",
    menuSourceReference: "参考資料",
    menuSourceListing: "リスティング",
    menuConflict: "資料には「{value}」と記載されています。",
    menuUnknownNote: "未確認の場合、AIは「スタッフが確認いたします」と回答します。",
    menuReadOnly: "値を編集する権限がありません。",
    selectRoom: "{name} を選択",
    selectBuilding: "{name} の全客室を選択",
    bulkCount: "客室 {n}室を選択中",
    bulkKindAria: "設備",
    bulkClear: "選択解除",
    bulkHidden: "フィルターで非表示の客室 {n}室を除外",
    bulkJump: "選択した客室 {n}室の一括編集へ移動",
    saved: "設備を更新しました。",
    savedMany: "客室 {n}室の設備を更新しました。",
    undo: "元に戻す",
    undone: "元に戻しました。",
    undoFailed: "元に戻せませんでした。表を再読み込みしました。",
    undoPartial: "一部の客室のみ元に戻しました。表を再読み込みしましたので、値をご確認ください。",
    undoLast: "直前の更新を元に戻す",
    fillTitle: "自動入力",
    fillLead: "ホームページやリスティングのURL、ファイルを登録すると、AIが表を入力します。スタッフが入力した値は変更しません。",
    fillUrlLabel: "ホームページ・リスティングのURL",
    fillUrlPlaceholder: "https://",
    fillUrlSubmit: "登録",
    fillUrlSending: "登録中",
    fillFile: "ファイルをアップロード",
    fillFileHint: "PDF・Word・テキスト・画像",
    fillUploading: "アップロード中",
    fillReading: "ファイルを確認中",
    fillRunning: "資料を読み取り、表を入力しています。",
    fillDone: "{n}件入力",
    fillDoneConflicts: "資料と相違 {n}件",
    fillDoneNone: "新しく入力する値はありません",
    fillFailed: "自動入力に失敗しました。",
    fillAgain: "資料から再入力",
    fillRetry: "再試行",
    fillListings: "登録済みリスティング {n}件から入力",
    fillListingsRest: "残りのリスティング {n}件から入力",
    fillListingsRunning: "リスティング {total}件中 {done}件完了",
    fillListingsFailed: "読み取れなかったリスティング {n}件",
    fillCapped: "AIの利用上限に達したため、自動入力を中断しました。",
    fillAddedListing: "リスティングを登録しました。表を入力しています。",
    fillAddedReference: "URLを参考資料に登録しました。表を入力しています。",
    fillAddedFile: "ファイルを参考資料に登録しました。表を入力しています。",
    fillListingUnreadable: "このリスティングは自動で読み取れません。リスティング画面のスクリーンショットかPDFを「ファイルをアップロード」から登録してください。",
    fillListingNotLinked: "会社に連携されていないリスティングです。リスティング画面のスクリーンショットかPDFを「ファイルをアップロード」から登録してください。",
    fillNoConsent: "海外処理への同意がないため、自動入力は利用できません。表は手動で編集できます。",
    fillAiOff: "会社のAIがオフのため、自動入力は利用できません。表は手動で編集できます。",
    fillViewOnly: "AIが参考資料とリスティングから入力した値には「AI」と表示されます。",
    addKind: "設備を追加",
    addTitle: "設備を追加",
    addName: "名前",
    addNameIn: "名前・{lang}",
    addNamePlaceholder: "例: 食器洗い機",
    addOtherLanguages: "他の言語の名前",
    addLevel: "適用単位",
    addLevelRoom: "客室",
    addLevelBuilding: "建物",
    addSubmit: "追加",
    addSaving: "追加中",
    addNameRequired: "名前を入力してください。",
    added: "設備を追加しました。",
    customTitle: "追加した設備",
    deleteKind: "{name} を削除",
    deleteTitle: "設備「{name}」を削除しますか?",
    deleteBody: "この設備に入力された値はすべて削除され、元に戻せません。",
    deleteConfirm: "削除",
    deleted: "設備を削除しました。",
    cancel: "キャンセル",
    emptyBuildingsTitle: "登録された建物がありません",
    emptyBuildingsBody: "建物と客室を登録すると、設備を管理できます。",
    emptyRooms: "登録された客室がありません",
    emptyFilterTitle: "条件に合う客室がありません",
    emptyFilterBody: "フィルターや検索語を変更してください。",
    resetFilters: "フィルターをリセット",
    forbiddenTitle: "設備を表示する権限がありません",
    forbiddenBody: "ナレッジベースの閲覧権限が必要です。管理者にお問い合わせください。",
    errorTitle: "設備を読み込めませんでした",
    errorBody: "しばらくしてからもう一度お試しください。",
    retry: "再試行",
    loading: "設備を読み込み中",
    errors: {
      forbidden: "権限がありません。",
      invalid: "入力内容を確認してください。",
      not_found: "対象が見つかりません。表を再読み込みしてください。",
      failed: "処理できませんでした。しばらくしてからもう一度お試しください。",
      duplicate: "同じ名前の設備がすでにあります。",
      limit: "これ以上設備を追加できません。",
      consent_required: "海外処理への同意がないため、自動入力は利用できません。",
      ai_disabled: "会社のAIがオフのため、自動入力は利用できません。",
      busy: "自動入力の実行中です。完了後にもう一度お試しください。",
      invalid_url: "URLの形式を確認してください。例: https://example.com",
      link_exists: "登録済みのリンクです。「資料から再入力」を押してください。",
      links_full: "リンクの登録上限に達しました。参考資料で使っていないリンクを削除してください。",
      unsupported_type: "対応していないファイル形式です。PDF・Word・テキスト・画像のみ登録できます。",
      file_too_large: "ファイルサイズが上限を超えています。",
      file_too_many_pages: "ファイルのページ数が上限を超えています。",
      files_full: "ファイルの登録上限に達しました。参考資料で使っていないファイルを削除してください。",
      bytes_full: "保存容量の上限に達しました。参考資料で使っていないファイルを削除してください。",
      upload_failed: "アップロードに失敗しました。もう一度お試しください。",
    },
    pick: {
      modeAria: "適用範囲",
      modeBuilding: "建物全体",
      modeRooms: "客室を選択",
      roomsAria: "客室",
      searchPlaceholder: "客室を検索",
      selectAll: "すべて選択",
      clearAll: "選択解除",
      noneSelected: "客室を選択してください。",
      appliesTo: "選択した客室 {n}室にのみ適用されます。その他の客室は現在承認済みの回答をそのまま使用します。",
      noRooms: "この建物に登録された客室がありません。",
      noMatch: "検索結果がありません。",
      loading: "客室を読み込み中",
      loadFailed: "客室を読み込めませんでした。",
      tooMany: "一度に承認できるのは {n}室までです。",
      approvedRooms: "客室 {n}室に承認しました。",
      roomHasAnswer: "承認済みの回答がある客室: {rooms}。該当の客室を外すと、残りの客室に承認できます。該当の客室の回答は回答表で編集してください。",
      dropTaken: "該当の客室を外す",
      scopeRooms: "客室 {n}室",
    },
  },
  en: {
    kinds: { elevator: "Elevator", safe: "Safe", washer: "Washer", dryer: "Dryer", netflix: "Netflix" },
    view: "Equipment",
    tableAria: "Equipment by building and room",
    colRoom: "Building / room",
    roomCount: "Rooms: {n}",
    present: "Yes",
    absent: "No",
    unknown: "Unconfirmed",
    cellAi: "AI",
    cellConflict: "Differs",
    cellAria: "{place} {kind}: {value}",
    filterBuildingAria: "Building",
    filterBuildingAll: "All buildings",
    filterStatusAria: "Status",
    statusAll: "All statuses",
    statusUnknown: "Unconfirmed",
    statusConflict: "Differs from source",
    searchPlaceholder: "Search buildings or rooms",
    countUnknown: "Unconfirmed: {n}",
    countUnknownNote: "AI replies “Our staff will check.”",
    countConflict: "Differs from source: {n}",
    countAllSet: "All equipment confirmed",
    menuAria: "Equipment value",
    menuHumanSet: "Entered by staff.",
    menuAiFilled: "Entered by AI from a source.",
    menuSourceReference: "Reference",
    menuSourceListing: "Listing",
    menuConflict: "The source says “{value}”.",
    menuUnknownNote: "While unconfirmed, AI replies “Our staff will check.”",
    menuReadOnly: "You do not have permission to edit values.",
    selectRoom: "Select {name}",
    selectBuilding: "Select all rooms in {name}",
    bulkCount: "Rooms selected: {n}",
    bulkKindAria: "Equipment",
    bulkClear: "Clear selection",
    bulkHidden: "Hidden by filters, not included: {n}",
    bulkJump: "Go to bulk edit (rooms selected: {n})",
    saved: "Equipment updated.",
    savedMany: "Equipment updated. Rooms: {n}",
    undo: "Undo",
    undone: "Change undone.",
    undoFailed: "Could not undo. The table was reloaded.",
    undoPartial: "Only some rooms were undone. The table was reloaded. Check the values.",
    undoLast: "Undo last change",
    fillTitle: "Auto-fill",
    fillLead: "Add a website or listing URL, or upload a file, and AI fills the table. Values entered by staff are never changed.",
    fillUrlLabel: "Website or listing URL",
    fillUrlPlaceholder: "https://",
    fillUrlSubmit: "Add",
    fillUrlSending: "Adding",
    fillFile: "Upload file",
    fillFileHint: "PDF, Word, text, or image",
    fillUploading: "Uploading",
    fillReading: "Checking file",
    fillRunning: "Reading sources and filling the table.",
    fillDone: "Filled: {n}",
    fillDoneConflicts: "Differs from source: {n}",
    fillDoneNone: "No new values to fill",
    fillFailed: "Auto-fill failed.",
    fillAgain: "Refill from sources",
    fillRetry: "Retry",
    fillListings: "Fill from connected listings ({n})",
    fillListingsRest: "Fill from remaining listings ({n})",
    fillListingsRunning: "Listings read: {done} of {total}",
    fillListingsFailed: "Listings not read: {n}",
    fillCapped: "Auto-fill stopped because the AI usage limit was reached.",
    fillAddedListing: "Listing added. Filling the table.",
    fillAddedReference: "URL added to references. Filling the table.",
    fillAddedFile: "File added to references. Filling the table.",
    fillListingUnreadable: "This listing cannot be read automatically. Upload a screenshot or PDF of the listing with “Upload file”.",
    fillListingNotLinked: "This listing is not connected to your company. Upload a screenshot or PDF of the listing with “Upload file”.",
    fillNoConsent: "Auto-fill is unavailable without overseas processing consent. You can still edit the table manually.",
    fillAiOff: "Auto-fill is unavailable because company AI is off. You can still edit the table manually.",
    fillViewOnly: "Values AI entered from references and listings are marked “AI”.",
    addKind: "Add equipment",
    addTitle: "Add equipment",
    addName: "Name",
    addNameIn: "Name · {lang}",
    addNamePlaceholder: "e.g. Dishwasher",
    addOtherLanguages: "Names in other languages",
    addLevel: "Applies to",
    addLevelRoom: "Room",
    addLevelBuilding: "Building",
    addSubmit: "Add",
    addSaving: "Adding",
    addNameRequired: "Enter a name.",
    added: "Equipment added.",
    customTitle: "Added equipment",
    deleteKind: "Delete {name}",
    deleteTitle: "Delete “{name}”?",
    deleteBody: "All values entered for this equipment are deleted and cannot be restored.",
    deleteConfirm: "Delete",
    deleted: "Equipment deleted.",
    cancel: "Cancel",
    emptyBuildingsTitle: "No buildings registered",
    emptyBuildingsBody: "Register buildings and rooms to manage equipment.",
    emptyRooms: "No rooms registered",
    emptyFilterTitle: "No rooms match",
    emptyFilterBody: "Change the filters or search term.",
    resetFilters: "Reset filters",
    forbiddenTitle: "No permission to view equipment",
    forbiddenBody: "Knowledge base view permission is required. Contact your administrator.",
    errorTitle: "Could not load equipment",
    errorBody: "Try again in a moment.",
    retry: "Retry",
    loading: "Loading equipment",
    errors: {
      forbidden: "You do not have permission.",
      invalid: "Check the input.",
      not_found: "Target not found. Reload the table.",
      failed: "Could not complete. Try again in a moment.",
      duplicate: "Equipment with this name already exists.",
      limit: "No more equipment can be added.",
      consent_required: "Auto-fill is unavailable without overseas processing consent.",
      ai_disabled: "Auto-fill is unavailable because company AI is off.",
      busy: "Auto-fill is running. Try again when it finishes.",
      invalid_url: "Check the URL. Example: https://example.com",
      link_exists: "This link is already added. Use “Refill from sources”.",
      links_full: "Link limit reached. Delete unused links in References.",
      unsupported_type: "Unsupported file type. Only PDF, Word, text, and images are accepted.",
      file_too_large: "The file exceeds the size limit.",
      file_too_many_pages: "The file exceeds the page limit.",
      files_full: "File limit reached. Delete unused files in References.",
      bytes_full: "Storage limit reached. Delete unused files in References.",
      upload_failed: "Upload failed. Try again.",
    },
    pick: {
      modeAria: "Scope",
      modeBuilding: "Whole building",
      modeRooms: "Select rooms",
      roomsAria: "Rooms",
      searchPlaceholder: "Search rooms",
      selectAll: "Select all",
      clearAll: "Clear selection",
      noneSelected: "Select at least one room.",
      appliesTo: "Applies only to the selected rooms ({n}). Other rooms keep the currently approved answer.",
      noRooms: "No rooms registered in this building.",
      noMatch: "No results.",
      loading: "Loading rooms",
      loadFailed: "Could not load rooms.",
      tooMany: "Up to {n} rooms can be approved at once.",
      approvedRooms: "Approved for rooms: {n}",
      roomHasAnswer: "Rooms that already have an approved answer: {rooms}. Deselect them to approve for the rest. Edit their answers in the answer table.",
      dropTaken: "Deselect these rooms",
      scopeRooms: "Rooms: {n}",
    },
  },
};
