import { DAILY_CAP } from "@/lib/cleaning-assign/suggest";
import type { Locale } from "@/lib/i18n";

/**
 * 시프트 신청 · 청소 배정 문구(ko · ja · en). 화면이 클라이언트로 통째로 넘기므로 **문자열만**(함수 금지) — `{n}` 자리표시자 + `.replace()`.
 * docs/product/37-cleaning-shift-assignment.md
 */
export type CleaningAssignCopy = {
  // ── 공통 ──
  title: string;
  crumb: string;
  viewDay: string;
  viewMonth: string;
  prevDay: string;
  nextDay: string;
  prevMonth: string;
  nextMonth: string;
  weekdaysShort: string; // "일,월,화,수,목,금,토"
  dateLong: string; // "{m}월 {d}일 ({w})"
  monthLabel: string; // "{y}년 {m}월"
  live: string; // "실시간 · {ago} {name} 님이 배정"
  liveNone: string;
  agoJustNow: string;
  agoMin: string; // "{n}분 전"
  agoHour: string;
  agoDay: string;
  myBuildings: string; // "내 건물 · {list}"
  allBuildings: string;
  pickBuildings: string;
  saveBuildings: string;
  addRoom: string;
  fixedFirst: string;
  settingsLink: string;
  compareLink: string;
  unitRoom: string; // "실"
  unitPerson: string; // "명"
  statRooms: string;
  statOpen: string;
  statApplied: string;
  statAssigned: string;
  statWaiting: string;
  // ── 방 쪽 ──
  openTitle: string;
  applyAll: string; // "제안대로 {n}개 넣기"
  suggest: string; // "제안"
  put: string; // "{name} 넣기"
  tagCarry: string; // "어제부터 · {n}일째"
  tagNew: string; // "새로 들어옴 {time}"
  tagExtra: string; // "직접 추가"
  tagBig: string; // "큰 방 · {have}/{need} · {more}명 더 필요"
  tagCancelled: string;
  cancelledBody: string; // "{names} — 방이 없어졌어요"
  attachElsewhere: string;
  cancelDay: string;
  turnover: string; // "오늘 체크인 {n}명"
  turnoverUnknown: string;
  noCheckin: string; // "체크인 없음"
  nextCheckin: string; // "다음 체크인 {date}"
  guestsN: string; // "{n}명"
  calendarOpenMark: string; // 달력 칸 숫자의 뜻 "미배정 {n}실"
  bigRoom: string; // "큰 방"
  statusProgress: string;
  statusDone: string;
  /** 2인 방 일부만 끝냄 — 「1/2 끝남」({done} · {need}). */
  statusPartial: string;
  deferredTo: string; // "{date}로 미룸"
  moreActions: string;
  deferNextDay: string;
  deferPick: string;
  resolve: string; // "처리 끝(청소 필요 없음)"
  /** 담당 바꾸기 · 넘기기(2026-10-22, `cleaning.assign_swap`) */
  swapWith: string;
  swapPickTarget: string;
  swapTargetHint: string;
  swapBtn: string;
  giveBtn: string;
  swapMenu: string;
  swapWho: string;
  swapFrom: string;
  swapVerb: string;
  giveVerb: string;
  swapTitle: string;
  giveTitle: string;
  swapSub: string;
  giveSub: string;
  swapNoRooms: string;
  swapResult: string;
  swapKeepNote: string;
  swapUndoHint: string;
  swapKeep: string;
  swapDo: string;
  giveDo: string;
  swapNoneLeft: string;
  swapBoth: string;
  swapLocked: string;
  swapDone: string;
  giveDone: string;
  swapFromWho: string;
  swapCancel: string;
  undoHold: string;
  tagResolved: string; // "처리 끝"
  heldDeferred: string; // "{room} — {date}로 미뤘어요"
  heldResolved: string; // "{room} — 처리 끝으로 뒀어요"
  heldUndone: string; // "되돌렸어요"
  reasonPlaceholder: string;
  deferUntilLabel: string;
  confirm: string;
  cancel: string;
  noRooms: string;
  noOpen: string;
  roomsMore: string; // "{name} {n}개 더 보기"
  pickBanner: string; // "{name} · 방 {n}개 — 방을 누르면 넣고, 다시 누르면 빼요"
  pickClear: string; // "고르기 해제 · Esc"
  addHere: string; // "+ 넣기"
  removeHere: string; // "빼기"
  traineeShort: string; // "견습 {n}"
  // ── 사람 쪽 ──
  applicants: string;
  applicantsSub: string; // "현장 {total}명 중 신청 {applied} · 신청 안 함 {none}"
  tabApplied: string; // "신청 {n}"
  tabWaiting: string; // "배정 전 {n}"
  tabNone: string; // "신청 안 함 {n}"
  searchName: string;
  stateWaiting: string; // "배정 전"
  stateWaitingSuggest: string; // "배정 전 · 제안 {room}"
  stateAssigned: string; // "배정 {n} · {rooms}"
  withOthers: string; // "({n}명)"
  statePersonCancelled: string; // "그날 일정 취소됨"
  restoreDay: string;
  cancelRequest: string; // "취소 요청"
  cancelRequestAccept: string;
  cancelRequestReject: string;
  prio: string; // "우선"
  cardExpired: string; // "재류카드 만료" — 사람 이름 옆 빨간 칩(docs/product/41 「만료 표시」)
  cardExpiredShort: string; // 월 보기 좁은 이름 칸용 "만료"
  cardExpiredHint: string; // 칩에 올리면 보이는 설명(특례기간 — 막지 않고 확인만)
  traineeNth: string; // "견습 {n}번째"
  traineeAsk: string; // "아직 견습인가요?"
  traineeDone: string;
  traineeKeep: string;
  traineeBuildings: string; // "건물별 — {list}"
  tierBadge: string; // "{n}순위"
  byAdmin: string; // "관리자가 넣음"
  startTime: string;
  startTimeReset: string;
  noneHint: string; // "{date}에 신청하지 않은 사람 · 최근 출근이 가까운 순"
  lastWorked: string; // "최근 출근 {date} · 이번 달 {n}일"
  neverWorked: string;
  putInstead: string; // "대신 넣기"
  roleStaff: string;
  rolePart: string;
  roleManager: string;
  roleLeader: string;
  /** 0-J J-D7 — 활성 플랫폼 운영자의 역할 글자(표시만). */
  roleDeveloper: string;
  more: string; // "{n}명 더 보기"
  conflict: string;
  errDayCancelled: string;
  errHasRecord: string;
  errRoomChanged: string;
  /** 취소 요청 수락 · 돌려보내기 — 그 사이 알바가 거뒀거나 이미 처리됨(문서 45 A15). */
  errRequestGone: string;
  errBusyDay: string;
  suggestShort: string; // "사람 모자람 · {n}개 남음"
  capTitle: string;
  capBody: string;
  capConfirm: string;
  capHint: string;
  capManyTitle: string;
  capManyBody: string;
  overManyBody: string;
  capSwapConfirm: string;
  swapRecordLocked: string;
  boardHasRecordTag: string;
  boardCantAdd: string;
  statePersonCancelledKept: string;
  monthCancelledCell: string;
  monthCancelledHint: string;
  failed: string;
  done: string;
  added: string; // "{n}개 넣었어요"
  nothingToAdd: string;
  // ── 방 추가 창 ──
  addRoomTitle: string;
  addRoomSub: string; // "{date} · 체크아웃이 없어도 청소할 방"
  building: string;
  room: string;
  memoOptional: string;
  peopleOptional: string;
  addAndPut: string;
  addOnly: string;
  // ── 월 보기 ──
  monthSuggest: string; // "{m}월 자동 제안"
  monthNoDeadline: string;
  legendApplied: string;
  legendAssigned: string;
  legendSuggested: string;
  legendHint: string;
  sumRooms: string;
  sumApplied: string;
  sumOpen: string;
  previewTitle: string;
  previewBody: string; // "미배정 방 {open}개 중 {fill}개를 채워요 · 이미 배정된 방은 그대로"
  previewShort: string; // "사람이 모자란 날 {n}일 ({days}) — {left}개 남아요"
  previewApply: string; // "{n}개 반영"
  monthTotal: string; // "{n}방"
  // ── 배정 설정 ──
  settingsTitle: string;
  settingsBack: string;
  lastChanged: string; // "마지막 변경 · {name} {date}"
  tabRules: string;
  tabFixed: string;
  tabPeople: string;
  tabRooms: string;
  rulesTitle: string;
  rulesSub: string;
  moveUp: string;
  moveDown: string;
  resetRules: string;
  alwaysTitle: string;
  alwaysSub: string;
  always1: string;
  always2: string;
  always3: string;
  always4: string;
  rule_fixed_staff: string;
  rule_fixed_staff_desc: string;
  rule_fewest_rooms: string;
  rule_fewest_rooms_desc: string;
  rule_priority: string;
  rule_priority_desc: string;
  rule_same_building: string;
  rule_same_building_desc: string;
  rule_fewest_month_days: string;
  rule_fewest_month_days_desc: string;
  rule_late_start_last: string;
  rule_late_start_last_desc: string;
  fixedTitle: string; // "{building} 고정 인력"
  fixedSub: string;
  tierLabel: string; // "{n}순위"
  addToTier: string; // "+ {tier}에 사람 넣기"
  addTier: string;
  removePerson: string; // "{name} 빼기"
  fixedMonth: string; // "이번 달 {n}일 · 최근 {date}"
  peopleTitle: string; // "현장 {n}명"
  colName: string;
  colRole: string;
  colStart: string;
  wcTitle: string; // 근무 조건 표 제목(0-J J3e)
  wcSub: string;
  wcColPlace: string; // 「적용 범위」 열
  wcColField: string;
  wcColOffice: string;
  wcColActions: string;
  wcCompanyRow: string; // 「회사 기본」 줄
  wcUnset: string; // 시각 없는 칸
  wcClear: string; // {label} 시각 지우기
  wcDeleteRow: string; // {site} 줄 지우기
  wcInactive: string; // 사용 안 하는 지점 표시
  colHomeSite: string; // 「소속 지점」 열
  homeSiteNone: string;
  followCompany: string; // 「회사 값 따르기」 — 사람별 시각 비우기
  sourcePerson: string;
  sourceSite: string;
  sourceCompany: string;
  sourceDefault: string;
  followingSource: string; // {source} 따르는 중
  colPriority: string;
  colTrainee: string;
  colTrainer: string;
  colFixed: string;
  colMemo: string;
  roomsTitle: string;
  roomsSub: string;
  headcount: string; // "{n}명" — 큰 방 숫자 칸(2026-12-01 「보통」 뺌)
  saved: string;
  // ── 비교표 ──
  compareTitle: string;
  excludeToggle: string;
  avgPerRoom: string;
  avgMinutes: string;
  flagged: string; // "평균에서 {n}% 넘게 벗어남"
  checkTitle: string;
  checkLine: string; // "방 {rooms}개에 {pay}"
  checkPer: string; // "방당 {per} ({dev})"
  checkMinutes: string; // "방당 {min}분"
  checkMore: string; // "{n}명 더 · 표에서 신호 있는 사람만 보기"
  checkNone: string;
  attendanceLink: string;
  readGuide: string;
  chartCaption: string; // 그래프 제목 "청소한 방과 급여"
  chartX: string;
  chartY: string;
  chartAvg: string; // "평균 {v}/방"
  legHigh: string;
  legLow: string;
  legIn: string;
  legOut: string;
  offCount: string; // "벗어난 사람"
  colDays: string;
  colAssigned: string;
  colCleaned: string;
  colHours: string;
  colPay: string;
  colPerRoom: string;
  colPerMinutes: string;
  colSignal: string; // Excel · PDF 칸 이름(화면은 colDiff)
  colDiff: string; // "평균과 차이"
  diffHigh: string; // "높음"
  diffLow: string; // "낮음"
  sigHigh: string; // "방당 급여 평균보다 {n}% 높음 — 확인"
  sigLow: string; // "방당 급여 평균보다 {n}% 낮음"
  sigTrainee: string;
  sigStaff: string;
  showAll: string;
  showFlagged: string;
  minutesUnit: string;
  hoursUnit: string; // "{n}시간"
  daysUnit: string; // "{n}일"
  compareEmpty: string;
  tierEmpty: string; // 고정 인력 빈 건물 안내 한 줄
  // ── 모바일 — 내 시프트 ──
  /** 2026-10-22 다듬기(HIG) — 내 시프트 · 오늘 내 방 */
  applyNextMonth: string; // "{m}월 신청"
  nextMonthDue: string; // "{m}월 신청은 월말까지 · {n}일 남음"
  nextShift: string; // "다음 근무"
  nextShiftTitle: string; // "{rel} {time} · 방 {n}개"
  markNoneShort: string; // "없음"
  ringHint: string; // "빈 원은 신청한 날, 채운 원은 배정된 날이에요."
  startAt: string; // "{time} 출근"
  roomsN: string; // "방 {n}개"
  matesHead: string; // "같이 일해요"
  progressDone: string; // "{n}개 중 {d}개 끝남"
  nowRoom: string; // "지금 할 방"
  restRooms: string; // "남은 방"
  doneRooms: string; // "끝난 방"
  factCheckin: string;
  factWith: string;
  factNote: string;
  factDoor: string;
  startRoom: string; // "{room} 청소 시작"
  continueCleaning: string;
  myShiftTitle: string;
  nextMonthBanner: string; // "{m}월 시프트를 월말까지 신청해 주세요"
  goNextMonth: string; // "{m}월로"
  monthSummary: string; // "신청 {a}일 · 배정 {b}일"
  legendMyAssigned: string;
  legendMyWaiting: string;
  legendMyNone: string;
  tapHint: string;
  /** 「신청하기」 토글(2026-10-22 시안 V9NDwf…) — 켰을 때만 날짜를 눌러 신청 · 취소. */
  applyMode: string; // "신청하기"
  applyModeOff: string; // "켜면 날짜를 눌러 바로 신청 · 취소해요"
  applyModeNudge: string; // "신청하려면 먼저 켜 주세요"
  applyModeCount: string; // "{mon} 신청 {n}일" — {n} 은 숫자 넘김으로 따로 그린다. 글과 숫자가 한 덩어리라 줄이 갈리지 않는다
  applyModeAutosave: string; // "누르면 바로 저장돼요" — 개수 아래 둘째 줄(2026-12-01)
  applyModeSaved: string; // "{mon} 신청 {n}일 · 저장돼 있어요"
  tapHintOn: string;
  tapHintOff: string;
  markRooms: string; // "{n}방"
  markApplied: string; // "신청"
  markNone: string; // "배정 없음"
  markWorked: string; // "완료"
  upcoming: string;
  upcomingEmpty: string;
  upAssigned: string; // "{time} · 방 {n}개 — {rooms}"
  upWaiting: string;
  upWaitingSub: string;
  upNone: string;
  upNoneSub: string;
  upCancelled: string;
  withMate: string; // "{names}와 같이"
  sheetDay: string; // "{date} · {rel}"
  sheetTitle: string; // "{time} 출근 · 방 {n}개"
  mates: string; // "같이 일해요 · {names}"
  requestCancel: string;
  requestCancelNote: string;
  requestPending: string;
  withdrawRequest: string;
  today: string;
  tomorrow: string;
  errAssigned: string;
  errCancelledDay: string;
  errPast: string;
  errTooFar: string;
  // ── 모바일 — 오늘 내 방 ──
  todayTitle: string;
  todayHeadline: string; // "출근 · 방 {n}개 · {d}개 끝남"
  changedLastNight: string;
  changedBody: string; // "{time} · {rooms}이 더해졌어요"
  startCleaning: string;
  viewRecord: string;
  roomLinks: string;
  stateWaitingRoom: string; // "대기"
  stateDoneRoom: string; // "끝남"
  stateProgressRoom: string; // "청소 중"
  alone: string; // "혼자"
  todayMates: string;
  tomorrowLine: string; // "내일 {date}"
  emptyTitle: string;
  emptyBodyNone: string;
  emptyBodyWaiting: string;
  emptyBodyFree: string;
  emptyBodyCancelled: string;
  goMyShift: string;
  // ── 넣기 · 빼기(하루 보기, 2026-10-23) ──
  seatAdd: string;
  seatAddMore: string;
  seatAddAria: string;
  seatRemoveAria: string;
  seatRemoved: string;
  seatPickerTitle: string;
  seatNoneLeft: string;
  seatWaiting: string;
  seatRoomsN: string;
  seatVerbAdd: string;
  searchNone: string;
  // ── 보통 인원보다 많이 넣을 때 확인(2026-10-23) ──
  overTitle: string;
  overBody: string;
  overCount: string;
  overTrainee: string;
  overConfirm: string;
  overKeep: string;
  overKeys: string;
  overTag: string;
  // ── 사람별 시프트 달력(관리자, 2026-10-23) ──
  psOpen: string;
  psClose: string;
  psPrevPerson: string;
  psNextPerson: string;
  psStatApplied: string;
  psStatAssigned: string;
  psStatRooms: string;
  psStatWorked: string;
  psUnitDay: string;
  psUnitRoom: string;
  psBaseStart: string;
  psSameMonth: string;
  psUpcoming: string;
  psUpcomingEmpty: string;
  psStWorked: string;
  psStNoRecord: string;
  psStNone: string;
  psStAssigned: string;
  psStReq: string;
  psStWaiting: string;
  psStFree: string;
  psHeadRooms: string;
  psHeadNoRecord: string;
  psSubNoRecord: string;
  psHeadNonePast: string;
  psHeadNone: string;
  psHeadWaiting: string;
  psSubWaiting: string;
  psHeadFree: string;
  psSubFree: string;
  psHeadPast: string;
  psAssignedBy: string;
  psByAdmin: string;
  psReqAt: string;
  psRoomTime: string;
  psRoomMinutes: string;
  psRoomStarted: string;
  /** 다음 날 「청소했어요」로 닫은 기록 — 끝낸 시각 모름. */
  psRoomEndUnknown: string;
  psRoomNotStarted: string;
  psNotStartedTag: string;
  psOpenDay: string;
  psFixDay: string;
  psAddDay: string;
  psAccept: string;
  psReject: string;
  psApplyFor: string;
  psRemoveApply: string;
  psCall: string;
  psLegendAssigned: string;
  psLegendApplied: string;
  psLegendWorked: string;
  psLegendCheck: string;
  psSection: string;
  psRowTitle: string;
  psRowNext: string;
  psRowNoNext: string;
  psDone: string;
  // ── 모바일 — 오늘 내 방 그 자리에서 시작 · 청소 현황판(2026-10-28) ──
  myStarting: string;
  myFinish: string;
  myFinishRoom: string;
  myFinishing: string;
  myFinishedToast: string;
  myUndo: string;
  myMateCleaning: string;
  /** 2인 방 「같이」 칸 — 같이 하는 사람의 오늘 기록(각자 기록, 2026-11-02 점검 C1). */
  mateStateProgress: string;
  mateStateDone: string;
  myTimerLabel: string;
  myStartedAt: string;
  myLost: string;
  myIssue: string;
  myOtherCleaning: string;
  myErrStart: string;
  myErrProcessed: string;
  myErrActive: string;
  myErrFinish: string;
  myErrUndo: string;
  myErrClose: string;
  myErrChanged: string;
  myChangedNote: string;
  stateChangedRoom: string;
  skippedRooms: string;
  myErrHeld: string;
  myErrNotMine: string;
  myErrDayChanged: string;
  myErrResolved: string;
  allSkippedTitle: string;
  allSkippedBody: string;
  myHeldNote: string;
  stateHeldRoom: string;
  stateResolvedRoom: string;
  myResolvedNote: string;
  factTask: string;
  taskLongStay: string;
  taskSimple: string;
  staleHead: string;
  staleBody: string;
  staleHint: string;
  staleCleaned: string;
  staleNotCleaned: string;
  staleAlreadyClosed: string;
  staleClosing: string;
  staleClosed: string;
  /** 오늘 출근 기록 없이 청소를 시작했을 때(2026-10-29). */
  myNoClockIn: string;
  myClockInGo: string;
  boardTitle: string;
  boardLive: string;
  boardProgress: string;
  boardFilterLabel: string;
  boardFilterAll: string;
  boardFilterDone: string;
  boardFilterProgress: string;
  boardFilterWaiting: string;
  boardFilterOpen: string;
  boardAttention: string;
  boardLate: string; // 1시간 미만 — "{t} 지남"
  boardLateHours: string; // 1시간 이상 — "시작 예정 {t} 지남"
  boardLateTag: string; // "{t} 늦음"
  boardUnitHour: string;
  boardUnitMin: string;
  boardPlanned: string;
  boardIn: string;
  boardGuests: string;
  boardNoIn: string;
  boardAdd: string;
  boardView: string;
  boardMinutes: string;
  boardWaiting: string;
  boardRecords: string;
  boardWork: string;
  boardEmpty: string;
  boardEmptyFilter: string;
  boardSheetQ: string;
  boardSheetEdit: string;
  boardPeopleHead: string;
  boardOthers: string;
  boardRoomsN: string;
  boardNoRooms: string;
  boardSaveOne: string;
  boardSaveMany: string;
  boardSavedOne: string;
  boardSavedMany: string;
  boardFailed: string;
  boardConflict: string;
  boardDayCancelled: string;
  boardPartlySaved: string;
  boardCancelledTag: string;
  boardWillShow: string;
  boardPaneEmpty: string;
  boardLocked: string;
  boardNoPeople: string;
  boardUnchanged: string;
};

const ko: CleaningAssignCopy = {
  title: "청소 배정",
  crumb: "운영",
  viewDay: "하루",
  viewMonth: "월",
  prevDay: "이전 날",
  nextDay: "다음 날",
  prevMonth: "이전 달",
  nextMonth: "다음 달",
  weekdaysShort: "일,월,화,수,목,금,토",
  dateLong: "{m}월 {d}일 ({w})",
  monthLabel: "{y}년 {m}월",
  live: "실시간 · {ago} {name} 님이 배정",
  liveNone: "실시간 · 아직 배정 없음",
  agoJustNow: "방금",
  agoMin: "{n}분 전",
  agoHour: "{n}시간 전",
  agoDay: "{n}일 전",
  myBuildings: "내 건물 · {list}",
  allBuildings: "전체 건물",
  pickBuildings: "볼 건물",
  saveBuildings: "내 건물로 저장",
  addRoom: "+ 방 추가",
  fixedFirst: "고정 인력 먼저 넣기",
  settingsLink: "배정 설정",
  compareLink: "월 비교표",
  unitRoom: "실",
  unitPerson: "명",
  statRooms: "청소 방",
  statOpen: "미배정",
  statApplied: "신청",
  statAssigned: "배정됨",
  statWaiting: "배정 전",
  openTitle: "미배정",
  applyAll: "제안대로 {n}개 넣기",
  suggest: "제안",
  put: "{name} 넣기",
  tagCarry: "어제부터 · {n}일째",
  tagNew: "새로 들어옴 {time}",
  tagExtra: "직접 추가",
  tagBig: "큰 방 · {have}/{need} · {more}명 더 필요",
  tagCancelled: "예약 취소됨",
  cancelledBody: "{names} — 방이 없어졌어요",
  attachElsewhere: "다른 방에 붙이기",
  cancelDay: "일정 취소",
  turnover: "오늘 체크인 {n}명",
  turnoverUnknown: "오늘 체크인",
  noCheckin: "체크인 없음",
  nextCheckin: "다음 체크인 {date}",
  guestsN: "{n}명",
  calendarOpenMark: "미배정 {n}실",
  bigRoom: "큰 방",
  statusProgress: "청소 중",
  statusDone: "끝남",
  statusPartial: "{done}/{need} 끝남",
  deferredTo: "{date}로 미룸",
  moreActions: "미루기 · 처리 끝",
  deferNextDay: "다음 날로 미루기",
  deferPick: "날짜 정해 미루기",
  resolve: "처리 끝 (청소 필요 없음)",
  swapWith: "다른 사람과 바꾸기",
  swapPickTarget: "{name}과(와) 바꿀 사람을 골라요",
  swapTargetHint: "오른쪽 신청자에서 눌러요",
  swapBtn: "바꾸기",
  giveBtn: "넘기기",
  swapMenu: "담당 바꾸기…",
  swapWho: "{room} · 지금 {names} — 누구에게?",
  swapFrom: "누구 자리를 바꿀까요?",
  swapVerb: "서로 바꾸기",
  giveVerb: "넘기기",
  swapTitle: "{a} ↔ {b} 담당 바꾸기",
  giveTitle: "{a} → {b} 넘기기",
  swapSub: "{date} · 고른 방만 두 사람이 서로 바꿔 맡아요",
  giveSub: "{date} · 고른 방을 {b}에게 넘겨요",
  swapNoRooms: "아직 방이 없어요. 왼쪽에서 고른 방을 넘겨받아요.",
  swapResult: "바꾸면",
  swapKeepNote: "출근 시각은 사람마다 그대로예요 · 같이 들어가는 방은 그 사람 자리만 바뀌어요",
  swapUndoHint: "바꾼 뒤 5초 안에 되돌릴 수 있어요",
  swapKeep: "그대로 두기",
  swapDo: "{n}개 바꾸기",
  giveDo: "{n}개 넘기기",
  swapNoneLeft: "방 없음",
  swapBoth: "두 사람 다 들어가 있어요",
  swapLocked: "바꿀 수 없어요",
  swapDone: "{a} ↔ {b} · 방 {n}개를 바꿨어요",
  giveDone: "{a} → {b} · 방 {n}개를 넘겼어요",
  swapFromWho: "{name}에게서",
  swapCancel: "취소",
  undoHold: "되돌리기",
  tagResolved: "처리 끝",
  heldDeferred: "{room} — {date}로 미뤘어요",
  heldResolved: "{room} — 처리 끝으로 뒀어요",
  heldUndone: "되돌렸어요",
  reasonPlaceholder: "사유 한 줄 (예: 인원 부족)",
  deferUntilLabel: "이날 다시 보여요",
  confirm: "확인",
  cancel: "취소",
  noRooms: "이날 청소할 방이 없어요",
  noOpen: "미배정 방이 없어요",
  roomsMore: "{name} {n}개 더 보기",
  pickBanner: "{name} · 방 {n}개 — 방을 누르면 넣고, 다시 누르면 빼요",
  pickClear: "고르기 해제 · Esc",
  addHere: "+ 넣기",
  removeHere: "빼기",
  traineeShort: "견습 {n}",
  applicants: "신청자",
  applicantsSub: "현장 {total}명 중 신청 {applied} · 신청 안 함 {none}",
  tabApplied: "신청 {n}",
  tabWaiting: "배정 전 {n}",
  tabNone: "신청 안 함 {n}",
  searchName: "이름 찾기",
  stateWaiting: "배정 전",
  stateWaitingSuggest: "배정 전 · 제안 {room}",
  stateAssigned: "배정 {n} · {rooms}",
  withOthers: "({n}명)",
  statePersonCancelled: "그날 일정 취소됨",
  restoreDay: "다시 넣기",
  cancelRequest: "취소 요청",
  cancelRequestAccept: "받아 주기",
  cancelRequestReject: "돌려보내기",
  prio: "우선",
  cardExpired: "재류카드 만료",
  cardExpiredShort: "만료",
  cardExpiredHint: "재류카드 기간이 지났어요. 기간 안에 갱신 신청을 했다면 계속 일할 수 있어요 — 확인해 주세요.",
  traineeNth: "견습 {n}번째",
  traineeAsk: "아직 견습인가요?",
  traineeDone: "견습 끝",
  traineeKeep: "계속 견습",
  traineeBuildings: "건물별 — {list}",
  tierBadge: "{n}순위",
  byAdmin: "관리자가 넣음",
  startTime: "그날 출근 시각",
  startTimeReset: "기본 시각으로",
  noneHint: "{date}에 신청하지 않은 사람 · 최근 출근이 가까운 순",
  lastWorked: "최근 출근 {date} · 이번 달 {n}일",
  neverWorked: "아직 출근 기록 없음",
  putInstead: "대신 넣기",
  roleStaff: "직원",
  rolePart: "알바",
  roleManager: "현장 관리자",
  roleLeader: "알바 리더",
  roleDeveloper: "개발자",
  more: "{n}명 더 보기",
  conflict: "방금 다른 담당자가 바꿔서 새로 불러왔어요",
  errHasRecord: "청소 기록이 있는 사람은 이 방에서 뺄 수 없어요",
  errRoomChanged: "방 상태가 바뀌었어요. 새로 불러왔어요",
  errRequestGone: "취소 요청이 이미 거둬졌거나 처리됐어요. 새로 불러왔어요",
  errBusyDay: "청소 중인 방이 있어요",
  suggestShort: "사람 모자람 · {n}개 남음",
  capTitle: "{name} 님은 오늘 몫 {cap}을 넘어요",
  capBody: "지금 몫 {load}에 이 방 {weight}을 더하면 {next}이에요. 작은 방은 1, 큰 방은 1.5로 세요. 그래도 넣을까요?",
  capConfirm: "그래도 넣기",
  capHint: "{name} 님은 오늘 몫 {cap}도 넘어요({next}).",
  capManyTitle: "오늘 몫을 넘는 사람이 있어요",
  capManyBody: "{names} 님은 오늘 몫 {cap}을 넘어요. 작은 방은 1, 큰 방은 1.5로 세요.",
  overManyBody: "이대로 넣으면 {total}명이 돼요.",
  capSwapConfirm: "그래도 바꾸기",
  swapRecordLocked: "기록 있음",
  boardHasRecordTag: "기록 있음",
  boardCantAdd: "이미 시작한 방이라 사람을 더 넣을 수 없어요. 기록이 없는 사람만 뺄 수 있어요.",
  statePersonCancelledKept: "일정 취소 · 끝낸 방 {n}개 남김",
  errDayCancelled: "이날 일정이 취소된 사람이에요. 먼저 「다시 넣기」를 눌러 주세요",
  monthCancelledCell: "일정 취소됨",
  monthCancelledHint: "이날 일정이 취소된 사람이에요. 하루 보기의 「다시 넣기」로 살릴 수 있어요",
  failed: "저장하지 못했어요. 다시 시도해 주세요",
  done: "저장했어요",
  added: "{n}개 넣었어요",
  nothingToAdd: "넣을 제안이 없어요",
  addRoomTitle: "청소할 방 추가",
  addRoomSub: "{date} · 체크아웃이 없어도 청소할 방",
  building: "건물",
  room: "방",
  memoOptional: "메모 (선택)",
  peopleOptional: "바로 넣을 사람 (선택)",
  addAndPut: "추가하고 넣기",
  addOnly: "추가",
  monthSuggest: "{m}월 자동 제안",
  monthNoDeadline: "신청 마감 없음 · 20일부터 알바에게 「다음 달 신청」 안내",
  legendApplied: "신청만 함",
  legendAssigned: "배정 · 방 수",
  legendSuggested: "제안 (반영 전)",
  legendHint: "날짜를 누르면 그날 하루 보기 · 칸을 누르면 신청 넣기/빼기 · 이름을 누르면 그 사람 달력",
  sumRooms: "청소 방 (예약 기준)",
  sumApplied: "신청",
  sumOpen: "미배정 방",
  previewTitle: "제안 미리 보기",
  previewBody: "미배정 방 {open}개 중 {fill}개를 채워요 · 이미 배정된 방은 그대로",
  previewShort: "사람이 모자란 날 {n}일 ({days})",
  previewApply: "{n}개 반영",
  monthTotal: "{n}방",
  settingsTitle: "배정 설정",
  settingsBack: "‹ 청소 배정",
  lastChanged: "마지막 변경 · {name} {date}",
  tabRules: "제안 규칙",
  tabFixed: "건물별 고정 인력",
  tabPeople: "사람별",
  tabRooms: "큰 방",
  rulesTitle: "제안 규칙",
  rulesSub: "위에서부터 먼저 봐요 · 끌거나 위아래 버튼으로 순서 바꾸기",
  moveUp: "위로",
  moveDown: "아래로",
  resetRules: "처음 값으로 되돌리기",
  alwaysTitle: "항상 지켜요",
  alwaysSub: "규칙 순서와 상관없이 끌 수 없어요",
  always1: "견습은 혼자 두지 않아요 — 매니저 · 견습 담당이 있는 방에만",
  always2: "같은 사람을 같은 방에 두 번 넣지 않아요",
  always3: "큰 방은 보통 인원까지 채워요",
  always4: "그날 신청한 사람만 제안해요 — 신청 안 한 사람은 ‘대신 넣기’로",
  rule_fixed_staff: "건물 고정 인력 먼저",
  rule_fixed_staff_desc: "‘건물별 고정 인력’의 1순위 → 2순위 → 3순위, 그날 신청한 사람만",
  rule_fewest_rooms: "배정 전인 사람 먼저 · 방이 적은 사람 먼저",
  rule_fewest_rooms_desc: "방이 0개인 사람부터, 그다음 그날 방이 적은 순 — 고르게 나눠요",
  rule_priority: "‘우선 배정’ 표시 먼저",
  rule_priority_desc: "사람별에서 켜 둔 사람(일 잘하는 · 자주 나오는 고정 인력)",
  rule_same_building: "같은 건물끼리 묶기",
  rule_same_building_desc: "이미 그 건물에 방이 있는 사람 먼저 — 건물 사이 이동을 줄여요",
  rule_fewest_month_days: "이번 달 근무 일수가 적은 사람 먼저",
  rule_fewest_month_days_desc: "이번 달에 덜 나온 사람에게 기회를 더 줘요",
  rule_late_start_last: "늦게 출근하는 사람은 뒤로",
  rule_late_start_last_desc: "그날 출근 시각이 늦은 사람은 나중에 골라요",
  fixedTitle: "{building} 고정 인력",
  fixedSub: "그날 신청한 사람만 1순위부터 이 건물 방에 먼저 들어가요 · 같은 순위 안에서는 방이 적은 사람 먼저",
  tierLabel: "{n}순위",
  addToTier: "+ {tier}에 사람 넣기",
  addTier: "+ 순위 추가",
  removePerson: "{name} 빼기",
  fixedMonth: "이번 달 {n}일 · 최근 {date}",
  peopleTitle: "현장 {n}명",
  colName: "이름",
  colRole: "구분",
  colStart: "기본 출근",
  wcTitle: "근무 조건 — 처음 출근 시각",
  wcSub: "사람별 시각이 없으면 소속 지점 → 회사 기본 순서로 그 사람 팀 종류(현장 · 사무)의 시각을 씁니다. 아무것도 없으면 9:00.",
  wcColPlace: "적용 범위",
  wcColField: "현장",
  wcColOffice: "사무",
  wcColActions: "관리",
  wcCompanyRow: "회사 기본",
  wcUnset: "정하지 않음",
  wcClear: "{label} 시각 지우기",
  wcDeleteRow: "{site} 줄 지우기",
  wcInactive: "사용 안 함",
  colHomeSite: "소속 지점",
  homeSiteNone: "지점 없음",
  followCompany: "회사 값 따르기",
  sourcePerson: "사람별",
  sourceSite: "지점",
  sourceCompany: "회사",
  sourceDefault: "기본 9:00",
  followingSource: "{source} 따르는 중",
  colPriority: "우선 배정",
  colTrainee: "견습",
  colTrainer: "견습 담당",
  colFixed: "고정 건물",
  colMemo: "메모 (관리자만)",
  roomsTitle: "큰 방 · 보통 인원",
  roomsSub: "보통 2명이 들어가는 방을 정해 두면 제안이 그 인원만큼 채워요. 나머지는 1명.",
  headcount: "{n}명",
  saved: "저장했어요",
  compareTitle: "청소 월 비교표",
  excludeToggle: "견습 · 직원 빼고 비교",
  avgPerRoom: "평균 방당 급여",
  avgMinutes: "평균 방당 시간",
  flagged: "평균에서 {n}% 넘게 벗어남",
  checkTitle: "확인할 사람",
  checkLine: "방 {rooms}개에 {pay}",
  checkPer: "방당 {per} ({dev})",
  checkMinutes: "방당 {min}분",
  checkMore: "{n}명 더 · 표에서 신호 있는 사람만 보기",
  checkNone: "이번 달은 평균에서 크게 벗어난 사람이 없어요",
  attendanceLink: "출근 기록",
  readGuide: "방당 급여 = 그달 급여 ÷ 청소한 방(자기 기록이 있는 방만 1개). 벗어났다고 잘못은 아니에요 — 다른 일 · 큰 방 · 이동이 많았을 수 있어요. 급여는 근태 · 급여 화면 값 그대로예요.",
  chartCaption: "청소한 방과 급여",
  chartX: "청소한 방",
  chartY: "급여",
  chartAvg: "평균 {v}/방",
  legHigh: "평균보다 높음",
  legLow: "평균보다 낮음",
  legIn: "범위 안",
  legOut: "비교에서 뺌",
  offCount: "벗어난 사람",
  colDays: "근무일",
  colAssigned: "배정 방",
  colCleaned: "청소한 방",
  colHours: "근무 시간",
  colPay: "급여",
  colPerRoom: "방당 급여",
  colPerMinutes: "방당 시간",
  colSignal: "신호",
  colDiff: "평균과 차이",
  diffHigh: "높음",
  diffLow: "낮음",
  sigHigh: "방당 급여 평균보다 {n}% 높음 — 확인",
  sigLow: "방당 급여 평균보다 {n}% 낮음",
  sigTrainee: "견습 — 비교에서 빠짐",
  sigStaff: "직원 — 비교에서 빠짐",
  showAll: "전체",
  showFlagged: "확인할 사람",
  minutesUnit: "분",
  hoursUnit: "{n}시간",
  daysUnit: "{n}일",
  compareEmpty: "이 달에는 배정 기록이 없어요",
  tierEmpty: "아직 아무도 없어요 — 1순위부터 넣으면 그날 신청한 사람 중에서 먼저 들어가요",
  applyNextMonth: "{m}월 신청",
  nextMonthDue: "{m}월 신청은 월말까지 · {n}일 남음",
  nextShift: "다음 근무",
  nextShiftTitle: "{rel} {time} · 방 {n}개",
  markNoneShort: "없음",
  ringHint: "빈 원은 신청한 날, 채운 원은 배정된 날이에요.",
  startAt: "{time} 출근",
  roomsN: "방 {n}개",
  matesHead: "같이 일해요",
  progressDone: "{n}개 중 {d}개 끝남",
  nowRoom: "지금 할 방",
  restRooms: "남은 방",
  doneRooms: "끝난 방",
  factCheckin: "체크인",
  factWith: "같이",
  factNote: "메모",
  factDoor: "문 번호",
  startRoom: "{room} 청소 시작",
  continueCleaning: "청소 이어서 하기",
  myShiftTitle: "내 시프트",
  nextMonthBanner: "{m}월 시프트를 월말까지 신청해 주세요",
  goNextMonth: "{m}월로",
  monthSummary: "신청 {a}일 · 배정 {b}일",
  legendMyAssigned: "배정됨",
  legendMyWaiting: "신청 · 배정 전",
  legendMyNone: "배정 없음",
  tapHint: "날짜를 누르면 신청, 다시 누르면 취소예요. 배정된 날은 관리자에게 취소 요청이 가요.",
  applyMode: "신청하기",
  applyModeOff: "켜면 날짜를 눌러 바로 신청 · 취소해요",
  applyModeNudge: "신청하려면 먼저 켜 주세요",
  applyModeCount: "{mon} 신청 {n}일",
  applyModeAutosave: "누르면 바로 저장돼요",
  applyModeSaved: "{mon} 신청 {n}일 · 저장돼 있어요",
  tapHintOn: "날짜를 누를 때마다 바로 저장돼요. 다 고르면 토글을 끄거나 화면을 나가면 돼요. 배정된 날은 눌러도 취소되지 않아요.",
  tapHintOff: "배정된 날을 누르면 방 · 출근 시각을 봐요.",
  markRooms: "{n}방",
  markApplied: "신청",
  markNone: "배정 없음",
  markWorked: "완료",
  upcoming: "다가오는 일정",
  upcomingEmpty: "앞으로 7일 동안 신청한 날이 없어요. 「신청하기」를 켜고 일할 수 있는 날을 눌러 주세요.",
  upAssigned: "{time} · 방 {n}개 — {rooms}",
  upWaiting: "신청함 · 배정 전",
  upWaitingSub: "아직 방이 남아 있어요 · 전날 밤까지 정해져요",
  upNone: "배정 없음",
  upNoneSub: "그날 방이 모두 배정됐어요 · 나오지 않아도 돼요",
  upCancelled: "관리자가 그날 일정을 취소했어요",
  withMate: "{names}와 같이",
  sheetDay: "{date} · {rel}",
  sheetTitle: "{time} 출근 · 방 {n}개",
  mates: "같이 일해요 · {names}",
  requestCancel: "취소 요청",
  requestCancelNote: "배정된 날은 관리자가 확인한 뒤 취소돼요",
  requestPending: "취소 요청을 보냈어요 · 관리자 확인 중",
  withdrawRequest: "요청 거두기",
  today: "오늘",
  tomorrow: "내일",
  errAssigned: "배정된 날이에요 — 날짜를 눌러 취소 요청을 보내 주세요",
  errCancelledDay: "관리자가 취소한 날이에요 — 다시 나오려면 관리자에게 연락해 주세요",
  errPast: "지난날은 바꿀 수 없어요",
  errTooFar: "신청은 오늘부터 약 3달 뒤까지만 할 수 있어요",
  todayTitle: "오늘 내 방",
  todayHeadline: "출근 · 방 {n}개 · {d}개 끝남",
  changedLastNight: "어젯밤 바뀜",
  changedBody: "{time} · {rooms} 이(가) 더해졌어요",
  startCleaning: "청소 시작",
  viewRecord: "기록 보기",
  roomLinks: "길 · 문 번호",
  stateWaitingRoom: "대기",
  stateDoneRoom: "끝남",
  stateProgressRoom: "청소 중",
  alone: "혼자",
  todayMates: "오늘 같이 일해요",
  tomorrowLine: "내일 {date}",
  emptyTitle: "오늘은 배정된 방이 없어요",
  emptyBodyNone: "신청하신 날이지만 그날 방이 모두 배정됐어요. 나오지 않아도 돼요.",
  emptyBodyWaiting: "신청하셨어요. 아직 방을 나누는 중이에요.",
  emptyBodyFree: "오늘은 신청하지 않은 날이에요",
  emptyBodyCancelled: "관리자가 오늘 일정을 취소했어요. 나오지 않아도 돼요.",
  goMyShift: "내 시프트 보기",  psOpen: "{name} 시프트 달력 열기",
  psClose: "닫기",
  psPrevPerson: "위 사람",
  psNextPerson: "아래 사람",
  psStatApplied: "신청",
  psStatAssigned: "배정",
  psStatRooms: "배정 방",
  psStatWorked: "일한 날",
  psUnitDay: "일",
  psUnitRoom: "개",
  psBaseStart: "기본 출근 {time}",
  psSameMonth: "보드와 같은 달",
  psUpcoming: "다가오는 일정",
  psUpcomingEmpty: "앞으로 신청한 날이 없어요",
  psStWorked: "일함",
  psStNoRecord: "기록 없음",
  psStNone: "배정 없음",
  psStAssigned: "배정됨",
  psStReq: "취소 요청",
  psStWaiting: "신청 · 배정 전",
  psStFree: "신청 안 함",
  psHeadRooms: "{time} 출근 · 방 {n}개",
  psHeadNoRecord: "배정 {n}방 · 청소 기록 없음",
  psSubNoRecord: "그날 이 사람 청소 기록이 없어요. 다른 사람이 했는지, 안 나왔는지 확인해 주세요.",
  psHeadNonePast: "신청했지만 방이 없었어요",
  psHeadNone: "그날은 더 넣을 방이 없어요",
  psHeadWaiting: "아직 방이 없어요",
  psSubWaiting: "그날 미배정 방 {n}개",
  psHeadFree: "신청하지 않은 날",
  psSubFree: "급하면 대신 신청해 넣을 수 있어요",
  psHeadPast: "쉬는 날이었어요",
  psAssignedBy: "{name} 님이 배정 · {at}",
  psByAdmin: "관리자가 넣음",
  psReqAt: "{at}에 이 날 취소를 요청했어요",
  psRoomTime: "{start} ~ {end}",
  psRoomMinutes: "{n}분",
  psRoomStarted: "{start} 시작 · 아직 안 끝남",
  psRoomEndUnknown: "{start} 시작 · 끝난 시각 모름",
  psRoomNotStarted: "시작 안 함",
  psNotStartedTag: "미시작",
  psOpenDay: "하루 보기에서 열기",
  psFixDay: "하루 보기에서 고치기",
  psAddDay: "하루 보기에서 넣기",
  psAccept: "받아 주기",
  psReject: "돌려보내기",
  psApplyFor: "대신 신청",
  psRemoveApply: "신청 빼기",
  psCall: "전화하기",
  psLegendAssigned: "배정",
  psLegendApplied: "신청 · 배정 전",
  psLegendWorked: "일한 날",
  psLegendCheck: "확인할 날",
  psSection: "시프트",
  psRowTitle: "{mon} 신청 {a}일 · 배정 {b}일",
  psRowNext: "다음 근무 {rel} {time} · 방 {n}개",
  psRowNoNext: "앞으로 배정된 날이 없어요",
  psDone: "처리했어요",  seatAdd: "사람",
  seatAddMore: "+1명",
  seatAddAria: "{room}에 사람 넣기",
  seatRemoveAria: "{room}에서 {name} 빼기",
  seatRemoved: "{room}에서 {name} 뺐어요",
  seatPickerTitle: "{room}에 넣을 사람 · 배정 전이 위",
  seatNoneLeft: "넣을 신청자가 없어요",
  seatWaiting: "배정 전",
  seatRoomsN: "방 {n}",
  seatVerbAdd: "넣기",  searchNone: "맞는 항목이 없어요",  overTitle: "{room} 방은 보통 {n}명이에요",
  overBody: "이미 {names} {n}명이 들어가 있어요. {name} 님까지 넣으면 {total}명이 돼요.",
  overCount: "{total}명 / 보통 {n}명",
  overTrainee: "견습을 같이 붙이는 거라면 그대로 넣으세요. 견습은 혼자 두지 않아요.",
  overConfirm: "{total}명으로 넣기",
  overKeep: "그대로 두기",
  overKeys: "Enter 넣기 · Esc 그대로 두기",
  overTag: "{have}/{need} · {more}명 많음",
  myStarting: "시작하는 중…",
  myFinish: "청소 끝내기",
  myFinishRoom: "{room} 청소 끝내기",
  myFinishing: "끝내는 중…",
  myFinishedToast: "{room} 끝냈어요 · {n}분",
  myUndo: "되돌리기",
  myMateCleaning: "같이 하는 사람이 청소 중이에요",
  mateStateProgress: "{name} · 청소 중",
  mateStateDone: "{name} · 끝남",
  myTimerLabel: "청소 {n}분 지남",
  myStartedAt: "{time} 시작",
  myLost: "분실물 올리기",
  myIssue: "고장 알리기",
  myOtherCleaning: "목록에 없는 방 · 셋팅 청소",
  myErrStart: "시작하지 못했어요. 다시 해 주세요",
  myErrProcessed: "오늘 이미 누가 시작했거나 끝낸 방이에요",
  myErrActive: "다른 방을 청소하는 중이에요. 그 방을 먼저 끝내 주세요",
  myErrFinish: "끝내지 못했어요. 다시 해 주세요",
  myErrUndo: "되돌리지 못했어요",
  myErrClose: "기록을 닫지 못했어요. 다시 눌러 주세요",
  myErrChanged: "예약이 바뀌어 오늘 청소하지 않는 방이에요",
  myChangedNote: "예약이 바뀌었어요 · 청소 안 함",
  stateChangedRoom: "예약 바뀜 · 청소 안 함",
  skippedRooms: "오늘 청소 안 하는 방",
  myErrHeld: "관리자가 미룬 방이에요 · 오늘 청소 안 함",
  myErrNotMine: "내 배정에서 빠진 방이에요",
  myErrDayChanged: "날짜가 바뀌었어요 · 오늘 방을 새로 불러올게요",
  myErrResolved: "관리자가 처리 끝으로 둔 방이에요 · 오늘 청소 안 함",
  allSkippedTitle: "오늘 청소할 방이 없어요",
  allSkippedBody: "배정된 방이 모두 오늘 청소하지 않는 방이에요",
  myHeldNote: "관리자가 미뤘어요 · 청소 안 함",
  stateHeldRoom: "미룸 · 청소 안 함",
  stateResolvedRoom: "처리 끝 · 청소 안 함",
  myResolvedNote: "관리자가 처리 끝으로 뒀어요 · 청소 안 함",
  factTask: "청소 종류",
  taskLongStay: "장기 투숙 청소(손님 묵는 중)",
  taskSimple: "간단 청소(오늘 체크인)",
  staleHead: "끝내지 못한 청소가 있어요",
  staleBody: "{date} {time}에 시작한 {room} 청소가 아직 「청소 중」이에요. 닫아야 오늘 방을 시작할 수 있어요.",
  staleHint: "청소를 끝냈다면 「청소했어요」, 못 했다면 「못 했어요」를 눌러 주세요. 못 한 방은 다시 청소할 방으로 돌아가고, 끝낸 시각은 관리자가 고칠 수 있어요.",
  staleCleaned: "청소했어요",
  staleNotCleaned: "못 했어요",
  staleAlreadyClosed: "이미 닫힌 기록이에요",
  staleClosing: "닫는 중…",
  staleClosed: "기록을 닫았어요. 오늘 방을 시작할 수 있어요",
  myNoClockIn: "출근 기록이 아직 없어요",
  myClockInGo: "출근하기",
  boardTitle: "청소 현황",
  boardLive: "실시간",
  boardProgress: "{n}개 중 {d}개 끝남",
  boardFilterLabel: "상태로 거르기",
  boardFilterAll: "전체",
  boardFilterDone: "끝남",
  boardFilterProgress: "청소 중",
  boardFilterWaiting: "대기",
  boardFilterOpen: "담당 없음",
  boardAttention: "먼저 챙길 방",
  boardLate: "{t} 지남",
  boardLateHours: "시작 예정 {t} 지남",
  boardLateTag: "{t} 늦음",
  boardUnitHour: "시간",
  boardUnitMin: "분",
  boardPlanned: "{name} · {time} 시작 예정",
  boardIn: "들어옴 {time}",
  boardGuests: "{n}명",
  boardNoIn: "오늘 들어오는 손님 없음",
  boardAdd: "넣기",
  boardView: "보기",
  boardMinutes: "{n}분",
  boardWaiting: "대기",
  boardRecords: "지난 청소 기록",
  boardWork: "직접 청소 · 셋팅 시작",
  boardEmpty: "오늘 청소할 방이 없어요",
  boardEmptyFilter: "이 상태인 방이 없어요",
  boardSheetQ: "{room}에 누구를 넣을까요?",
  boardSheetEdit: "{room} 담당",
  boardPeopleHead: "오늘 나온 사람 · 가까운 사람 먼저 · 여러 명 고를 수 있어요",
  boardOthers: "오늘 신청 안 한 사람 {n}명도 보기",
  boardRoomsN: "오늘 방 {n}개",
  boardNoRooms: "오늘 방 없음",
  boardSaveOne: "{room}에 {name} 넣기",
  boardSaveMany: "{room} 담당 저장",
  boardSavedOne: "{room}에 {name} 님을 넣었어요",
  boardSavedMany: "{room} 담당을 바꿨어요",
  boardFailed: "저장하지 못했어요. 다시 해 주세요",
  boardConflict: "방금 다른 담당자가 바꿨어요. 새로 불러왔어요",
  boardDayCancelled: "이 사람은 이날 일정이 취소됐어요. PC 배정 화면에서 「다시 넣기」를 먼저 해 주세요",
  boardPartlySaved: "앞의 변경은 저장됐어요",
  boardCancelledTag: "일정 취소됨",
  boardWillShow: "넣으면 그 사람의 「오늘 내 방」에 바로 떠요",
  boardPaneEmpty: "방을 누르면 여기서 담당을 넣어요",
  boardLocked: "청소가 시작된 방은 여기서 바꾸지 않아요",
  boardNoPeople: "오늘 나온 사람이 없어요",
  boardUnchanged: "고른 사람이 그대로예요",
};

const ja: CleaningAssignCopy = {
  title: "清掃割り当て",
  crumb: "運営",
  viewDay: "日",
  viewMonth: "月",
  prevDay: "前の日",
  nextDay: "次の日",
  prevMonth: "前の月",
  nextMonth: "次の月",
  weekdaysShort: "日,月,火,水,木,金,土",
  dateLong: "{m}月{d}日（{w}）",
  monthLabel: "{y}年{m}月",
  live: "リアルタイム · {ago} {name}さんが割り当て",
  liveNone: "リアルタイム · まだ割り当てなし",
  agoJustNow: "たった今",
  agoMin: "{n}分前",
  agoHour: "{n}時間前",
  agoDay: "{n}日前",
  myBuildings: "担当の建物 · {list}",
  allBuildings: "すべての建物",
  pickBuildings: "表示する建物",
  saveBuildings: "担当の建物として保存",
  addRoom: "+ 部屋を追加",
  fixedFirst: "固定スタッフを先に入れる",
  settingsLink: "割り当て設定",
  compareLink: "月比較表",
  unitRoom: "室",
  unitPerson: "人",
  statRooms: "清掃部屋",
  statOpen: "未割り当て",
  statApplied: "申請",
  statAssigned: "割り当て済み",
  statWaiting: "割り当て前",
  openTitle: "未割り当て",
  applyAll: "提案どおり{n}件入れる",
  suggest: "提案",
  put: "{name}を入れる",
  tagCarry: "昨日から · {n}日目",
  tagNew: "新着 {time}",
  tagExtra: "手動追加",
  tagBig: "大部屋 · {have}/{need} · あと{more}人",
  tagCancelled: "予約キャンセル",
  cancelledBody: "{names} — 部屋がなくなりました",
  attachElsewhere: "別の部屋に回す",
  cancelDay: "予定を取り消す",
  turnover: "本日チェックイン {n}人",
  turnoverUnknown: "本日チェックイン",
  noCheckin: "チェックインなし",
  nextCheckin: "次のチェックイン {date}",
  guestsN: "{n}人",
  calendarOpenMark: "未割り当て {n}室",
  bigRoom: "大部屋",
  statusProgress: "清掃中",
  statusDone: "完了",
  statusPartial: "{done}/{need} 完了",
  deferredTo: "{date}に延期",
  moreActions: "延期 · 処理済み",
  deferNextDay: "翌日に延期",
  deferPick: "日付を決めて延期",
  resolve: "処理済み（清掃不要）",
  swapWith: "ほかの人と入れ替える",
  swapPickTarget: "{name}と入れ替える人を選んでください",
  swapTargetHint: "右の申請者から押してください",
  swapBtn: "入れ替え",
  giveBtn: "引き継ぎ",
  swapMenu: "担当を入れ替える…",
  swapWho: "{room} · 現在 {names} — 誰に？",
  swapFrom: "誰の担当を入れ替えますか？",
  swapVerb: "入れ替え",
  giveVerb: "引き継ぎ",
  swapTitle: "{a} ↔ {b} 担当の入れ替え",
  giveTitle: "{a} → {b} 引き継ぎ",
  swapSub: "{date} · 選んだ部屋だけ2人で入れ替えます",
  giveSub: "{date} · 選んだ部屋を{b}に引き継ぎます",
  swapNoRooms: "まだ部屋がありません。左で選んだ部屋を引き継ぎます。",
  swapResult: "入れ替えると",
  swapKeepNote: "出勤時刻は人ごとにそのままです · 一緒に入る部屋はその人の枠だけ変わります",
  swapUndoHint: "入れ替え後5秒以内なら元に戻せます",
  swapKeep: "そのままにする",
  swapDo: "{n}部屋を入れ替え",
  giveDo: "{n}部屋を引き継ぐ",
  swapNoneLeft: "部屋なし",
  swapBoth: "2人とも入っています",
  swapLocked: "入れ替えできません",
  swapDone: "{a} ↔ {b} · {n}部屋を入れ替えました",
  giveDone: "{a} → {b} · {n}部屋を引き継ぎました",
  swapFromWho: "{name}から",
  swapCancel: "キャンセル",
  undoHold: "元に戻す",
  tagResolved: "処理済み",
  heldDeferred: "{room} — {date}に延期しました",
  heldResolved: "{room} — 処理済みにしました",
  heldUndone: "元に戻しました",
  reasonPlaceholder: "理由を一言（例：人手不足）",
  deferUntilLabel: "この日に再表示",
  confirm: "確認",
  cancel: "キャンセル",
  noRooms: "この日に清掃する部屋はありません",
  noOpen: "未割り当ての部屋はありません",
  roomsMore: "{name} あと{n}室を表示",
  pickBanner: "{name} · {n}室 — 部屋を押すと入れ、もう一度押すと外します",
  pickClear: "選択解除 · Esc",
  addHere: "+ 入れる",
  removeHere: "外す",
  traineeShort: "見習い {n}",
  applicants: "申請者",
  applicantsSub: "現場{total}人中 申請{applied} · 未申請{none}",
  tabApplied: "申請 {n}",
  tabWaiting: "割り当て前 {n}",
  tabNone: "未申請 {n}",
  searchName: "名前で検索",
  stateWaiting: "割り当て前",
  stateWaitingSuggest: "割り当て前 · 提案 {room}",
  stateAssigned: "割り当て {n} · {rooms}",
  withOthers: "（{n}人）",
  statePersonCancelled: "その日の予定は取り消し",
  restoreDay: "戻す",
  cancelRequest: "取り消し依頼",
  cancelRequestAccept: "承認",
  cancelRequestReject: "差し戻す",
  prio: "優先",
  cardExpired: "在留カード期限切れ",
  cardExpiredShort: "期限切れ",
  cardExpiredHint: "在留カードの期間が過ぎています。期間内に更新申請していれば引き続き就労できます — ご確認ください。",
  traineeNth: "見習い{n}回目",
  traineeAsk: "まだ見習いですか？",
  traineeDone: "見習い終了",
  traineeKeep: "見習い継続",
  traineeBuildings: "建物別 — {list}",
  tierBadge: "{n}順位",
  byAdmin: "管理者が追加",
  startTime: "その日の出勤時刻",
  startTimeReset: "基本の時刻に戻す",
  noneHint: "{date}に申請していない人 · 最近出勤した順",
  lastWorked: "最近の出勤 {date} · 今月{n}日",
  neverWorked: "まだ出勤記録なし",
  putInstead: "代わりに入れる",
  roleStaff: "社員",
  rolePart: "アルバイト",
  roleManager: "現場管理者",
  roleLeader: "バイトリーダー",
  roleDeveloper: "開発者",
  more: "あと{n}人を表示",
  conflict: "ほかの担当者が変更したため再読み込みしました",
  errHasRecord: "清掃記録がある人はこの部屋から外せません",
  errRoomChanged: "部屋の状態が変わりました。読み込み直しました",
  errRequestGone: "取消依頼はすでに取り下げ・処理済みです。読み込み直しました",
  errBusyDay: "清掃中の部屋があります",
  suggestShort: "人手不足 · 残り{n}室",
  capTitle: "{name}さんは今日の担当量 {cap} を超えます",
  capBody: "今の担当量 {load} にこの部屋の {weight} を足すと {next} です。小さい部屋は1、大きい部屋は1.5で数えます。それでも入れますか？",
  capConfirm: "それでも入れる",
  capHint: "{name}さんは今日の担当量 {cap} も超えます（{next}）。",
  capManyTitle: "今日の担当量を超える人がいます",
  capManyBody: "{names}さんは今日の担当量 {cap} を超えます。小さい部屋は1、大きい部屋は1.5で数えます。",
  overManyBody: "このまま入れると{total}人になります。",
  capSwapConfirm: "それでも入れ替える",
  swapRecordLocked: "記録あり",
  boardHasRecordTag: "記録あり",
  boardCantAdd: "すでに始まった部屋なので人を追加できません。記録がない人だけ外せます。",
  statePersonCancelledKept: "予定取消 · 終えた部屋{n}室を残す",
  errDayCancelled: "この日の予定が取り消された人です。先に「戻す」を押してください",
  monthCancelledCell: "予定取り消し",
  monthCancelledHint: "この日の予定が取り消された人です。日表示の「戻す」で戻せます",
  failed: "保存できませんでした。もう一度お試しください",
  done: "保存しました",
  added: "{n}件入れました",
  nothingToAdd: "入れる提案がありません",
  addRoomTitle: "清掃する部屋を追加",
  addRoomSub: "{date} · チェックアウトがなくても清掃する部屋",
  building: "建物",
  room: "部屋",
  memoOptional: "メモ（任意）",
  peopleOptional: "すぐ入れる人（任意）",
  addAndPut: "追加して入れる",
  addOnly: "追加",
  monthSuggest: "{m}月の自動提案",
  monthNoDeadline: "申請の締め切りなし · 20日からアルバイトに「来月の申請」を案内",
  legendApplied: "申請のみ",
  legendAssigned: "割り当て · 部屋数",
  legendSuggested: "提案（反映前）",
  legendHint: "日付を押すとその日の画面 · マスを押すと申請の追加/削除 · 名前を押すとその人のカレンダー",
  sumRooms: "清掃部屋（予約基準）",
  sumApplied: "申請",
  sumOpen: "未割り当て部屋",
  previewTitle: "提案のプレビュー",
  previewBody: "未割り当て{open}室のうち{fill}件を埋めます · 割り当て済みの部屋はそのまま",
  previewShort: "人手が足りない日 {n}日（{days}）",
  previewApply: "{n}件を反映",
  monthTotal: "{n}室",
  settingsTitle: "割り当て設定",
  settingsBack: "‹ 清掃割り当て",
  lastChanged: "最終変更 · {name} {date}",
  tabRules: "提案ルール",
  tabFixed: "建物別固定スタッフ",
  tabPeople: "スタッフ別",
  tabRooms: "大部屋",
  rulesTitle: "提案ルール",
  rulesSub: "上から順に見ます · ドラッグか上下ボタンで順番を変更",
  moveUp: "上へ",
  moveDown: "下へ",
  resetRules: "初期値に戻す",
  alwaysTitle: "常に守ること",
  alwaysSub: "ルールの順番に関係なくオフにできません",
  always1: "見習いを一人にしない — マネージャー · 見習い担当がいる部屋だけ",
  always2: "同じ人を同じ部屋に二重に入れない",
  always3: "大部屋は通常の人数まで埋める",
  always4: "その日に申請した人だけを提案 — 未申請の人は「代わりに入れる」で",
  rule_fixed_staff: "建物の固定スタッフを先に",
  rule_fixed_staff_desc: "「建物別固定スタッフ」の1順位 → 2順位 → 3順位、その日に申請した人だけ",
  rule_fewest_rooms: "割り当て前の人 · 部屋が少ない人を先に",
  rule_fewest_rooms_desc: "部屋が0の人から、次にその日の部屋が少ない順 — 均等に分けます",
  rule_priority: "「優先割り当て」の人を先に",
  rule_priority_desc: "スタッフ別でオンにした人（仕事が丁寧 · よく出勤する固定スタッフ）",
  rule_same_building: "同じ建物でまとめる",
  rule_same_building_desc: "すでにその建物に部屋がある人を先に — 建物間の移動を減らします",
  rule_fewest_month_days: "今月の勤務日数が少ない人を先に",
  rule_fewest_month_days_desc: "今月あまり出ていない人に機会を多く",
  rule_late_start_last: "出勤が遅い人は後に",
  rule_late_start_last_desc: "その日の出勤時刻が遅い人は後で選びます",
  fixedTitle: "{building} 固定スタッフ",
  fixedSub: "その日に申請した人だけ、1順位からこの建物の部屋に先に入ります · 同じ順位では部屋が少ない人が先",
  tierLabel: "{n}順位",
  addToTier: "+ {tier}に人を追加",
  addTier: "+ 順位を追加",
  removePerson: "{name}を外す",
  fixedMonth: "今月{n}日 · 最近 {date}",
  peopleTitle: "現場{n}人",
  colName: "名前",
  colRole: "区分",
  colStart: "基本の出勤",
  wcTitle: "勤務条件 — 最初の出勤時刻",
  wcSub: "個人の時刻がなければ、所属拠点 → 会社の基本の順に、その人のチームの種類（現場・事務）の時刻を使います。どれもなければ9:00。",
  wcColPlace: "適用範囲",
  wcColField: "現場",
  wcColOffice: "事務",
  wcColActions: "操作",
  wcCompanyRow: "会社の基本",
  wcUnset: "未設定",
  wcClear: "{label}の時刻を消す",
  wcDeleteRow: "{site}の行を削除",
  wcInactive: "使用停止",
  colHomeSite: "所属拠点",
  homeSiteNone: "拠点なし",
  followCompany: "会社の値に従う",
  sourcePerson: "個人",
  sourceSite: "拠点",
  sourceCompany: "会社",
  sourceDefault: "基本 9:00",
  followingSource: "{source}に従っています",
  colPriority: "優先割り当て",
  colTrainee: "見習い",
  colTrainer: "見習い担当",
  colFixed: "固定の建物",
  colMemo: "メモ（管理者のみ）",
  roomsTitle: "大部屋 · 通常人数",
  roomsSub: "通常2人で入る部屋を決めておくと、提案がその人数まで埋めます。ほかは1人。",
  headcount: "{n}人",
  saved: "保存しました",
  compareTitle: "清掃 月比較表",
  excludeToggle: "見習い · 社員を除いて比較",
  avgPerRoom: "平均 1室あたり給与",
  avgMinutes: "平均 1室あたり時間",
  flagged: "平均から{n}%以上ずれ",
  checkTitle: "確認する人",
  checkLine: "{rooms}室で{pay}",
  checkPer: "1室あたり{per}（{dev}）",
  checkMinutes: "1室あたり{min}分",
  checkMore: "あと{n}人 · 表でシグナルのある人だけ表示",
  checkNone: "今月は平均から大きくずれた人はいません",
  attendanceLink: "出勤記録",
  readGuide: "1室あたり給与 = その月の給与 ÷ 清掃した部屋（自分の記録がある部屋だけ1室）。ずれていても誤りとは限りません — ほかの業務 · 大部屋 · 移動が多かった可能性があります。給与は勤怠 · 給与画面の値をそのまま使います。",
  chartCaption: "清掃した部屋と給与",
  chartX: "清掃した部屋",
  chartY: "給与",
  chartAvg: "平均 {v}/室",
  legHigh: "平均より高い",
  legLow: "平均より低い",
  legIn: "範囲内",
  legOut: "比較から除外",
  offCount: "ずれが大きい人",
  colDays: "勤務日",
  colAssigned: "割り当て部屋",
  colCleaned: "清掃した部屋",
  colHours: "勤務時間",
  colPay: "給与",
  colPerRoom: "1室あたり給与",
  colPerMinutes: "1室あたり時間",
  colSignal: "シグナル",
  colDiff: "平均との差",
  diffHigh: "高い",
  diffLow: "低い",
  sigHigh: "1室あたり給与が平均より{n}%高い — 確認",
  sigLow: "1室あたり給与が平均より{n}%低い",
  sigTrainee: "見習い — 比較から除外",
  sigStaff: "社員 — 比較から除外",
  showAll: "すべて",
  showFlagged: "確認する人",
  minutesUnit: "分",
  hoursUnit: "{n}時間",
  daysUnit: "{n}日",
  compareEmpty: "この月は割り当ての記録がありません",
  tierEmpty: "まだ誰もいません — 1順位から入れると、その日申請した人の中で先に入ります",
  applyNextMonth: "{m}月を申請",
  nextMonthDue: "{m}月の申請は月末まで · あと{n}日",
  nextShift: "次の勤務",
  nextShiftTitle: "{rel} {time} · {n}部屋",
  markNoneShort: "なし",
  ringHint: "白い丸は申請した日、塗りつぶしの丸は割り当て済みの日です。",
  startAt: "{time} 出勤",
  roomsN: "{n}部屋",
  matesHead: "一緒に働く人",
  progressDone: "{n}部屋中 {d}部屋完了",
  nowRoom: "今の部屋",
  restRooms: "残りの部屋",
  doneRooms: "完了した部屋",
  factCheckin: "チェックイン",
  factWith: "一緒に",
  factNote: "メモ",
  factDoor: "ドア番号",
  startRoom: "{room} の清掃を開始",
  continueCleaning: "清掃を続ける",
  myShiftTitle: "マイシフト",
  nextMonthBanner: "{m}月のシフトを月末までに申請してください",
  goNextMonth: "{m}月へ",
  monthSummary: "申請{a}日 · 割り当て{b}日",
  legendMyAssigned: "割り当て済み",
  legendMyWaiting: "申請 · 割り当て前",
  legendMyNone: "割り当てなし",
  tapHint: "日付を押すと申請、もう一度押すと取り消しです。割り当て済みの日は管理者に取り消し依頼が送られます。",
  applyMode: "申請する",
  applyModeOff: "オンにすると日付を押してすぐ申請・取り消しできます",
  applyModeNudge: "申請するには先にオンにしてください",
  applyModeCount: "{mon}の申請 {n}日",
  applyModeAutosave: "押すとすぐ保存されます",
  applyModeSaved: "{mon}の申請 {n}日 · 保存済みです",
  tapHintOn: "日付を押すたびにすぐ保存されます。選び終えたらトグルをオフにするか、画面を離れてください。割り当て済みの日は押しても取り消されません。",
  tapHintOff: "割り当て済みの日を押すと部屋・出勤時刻を確認できます。",
  markRooms: "{n}室",
  markApplied: "申請",
  markNone: "割り当てなし",
  markWorked: "完了",
  upcoming: "これからの予定",
  upcomingEmpty: "これから7日間に申請した日はありません。「申請する」をオンにして、働ける日を押してください。",
  upAssigned: "{time} · {n}室 — {rooms}",
  upWaiting: "申請済み · 割り当て前",
  upWaitingSub: "まだ部屋が残っています · 前日の夜までに決まります",
  upNone: "割り当てなし",
  upNoneSub: "その日の部屋はすべて割り当て済み · 出勤しなくて大丈夫です",
  upCancelled: "管理者がその日の予定を取り消しました",
  withMate: "{names}と一緒",
  sheetDay: "{date} · {rel}",
  sheetTitle: "{time} 出勤 · {n}室",
  mates: "一緒に働く人 · {names}",
  requestCancel: "取り消し依頼",
  requestCancelNote: "割り当て済みの日は管理者が確認してから取り消されます",
  requestPending: "取り消し依頼を送りました · 管理者が確認中",
  withdrawRequest: "依頼を取り下げる",
  today: "今日",
  tomorrow: "明日",
  errAssigned: "割り当て済みの日です — 日付を押して取り消し依頼を送ってください",
  errCancelledDay: "管理者が取り消した日です — 出勤する場合は管理者に連絡してください",
  errPast: "過去の日は変更できません",
  errTooFar: "申請できるのは今日から約3か月先までです",
  todayTitle: "今日の部屋",
  todayHeadline: "出勤 · {n}室 · {d}室完了",
  changedLastNight: "昨夜の変更",
  changedBody: "{time} · {rooms}が追加されました",
  startCleaning: "清掃開始",
  viewRecord: "記録を見る",
  roomLinks: "道順 · ドア番号",
  stateWaitingRoom: "待機",
  stateDoneRoom: "完了",
  stateProgressRoom: "清掃中",
  alone: "一人",
  todayMates: "今日一緒に働く人",
  tomorrowLine: "明日 {date}",
  emptyTitle: "今日は割り当てられた部屋がありません",
  emptyBodyNone: "申請した日ですが、その日の部屋はすべて割り当て済みです。出勤しなくて大丈夫です。",
  emptyBodyWaiting: "申請済みです。まだ部屋を割り振っています。",
  emptyBodyFree: "今日は申請していない日です",
  emptyBodyCancelled: "管理者が今日の予定を取り消しました。出勤しなくて大丈夫です。",
  goMyShift: "マイシフトを見る",  psOpen: "{name}のシフトカレンダーを開く",
  psClose: "閉じる",
  psPrevPerson: "前の人",
  psNextPerson: "次の人",
  psStatApplied: "申請",
  psStatAssigned: "割り当て",
  psStatRooms: "割り当て部屋",
  psStatWorked: "勤務日",
  psUnitDay: "日",
  psUnitRoom: "室",
  psBaseStart: "基本出勤 {time}",
  psSameMonth: "ボードと同じ月",
  psUpcoming: "今後の予定",
  psUpcomingEmpty: "今後の申請はありません",
  psStWorked: "勤務",
  psStNoRecord: "記録なし",
  psStNone: "割り当てなし",
  psStAssigned: "割り当て済み",
  psStReq: "キャンセル依頼",
  psStWaiting: "申請 · 割り当て前",
  psStFree: "申請なし",
  psHeadRooms: "{time} 出勤 · {n}室",
  psHeadNoRecord: "割り当て {n}室 · 清掃記録なし",
  psSubNoRecord: "この日、この人の清掃記録がありません。ほかの人が担当したか、出勤しなかったか確認してください。",
  psHeadNonePast: "申請しましたが部屋がありませんでした",
  psHeadNone: "この日は割り当てる部屋がありません",
  psHeadWaiting: "まだ部屋がありません",
  psSubWaiting: "この日の未割り当て {n}室",
  psHeadFree: "申請していない日",
  psSubFree: "急ぎの時は代わりに申請できます",
  psHeadPast: "休みでした",
  psAssignedBy: "{name}さんが割り当て · {at}",
  psByAdmin: "管理者が追加",
  psReqAt: "{at}にこの日のキャンセルを依頼しました",
  psRoomTime: "{start} ~ {end}",
  psRoomMinutes: "{n}分",
  psRoomStarted: "{start} 開始 · 未完了",
  psRoomEndUnknown: "{start} 開始 · 終了時刻不明",
  psRoomNotStarted: "未開始",
  psNotStartedTag: "未開始",
  psOpenDay: "日の画面で開く",
  psFixDay: "日の画面で直す",
  psAddDay: "日の画面で割り当て",
  psAccept: "承認",
  psReject: "差し戻し",
  psApplyFor: "代わりに申請",
  psRemoveApply: "申請を外す",
  psCall: "電話する",
  psLegendAssigned: "配置済み",
  psLegendApplied: "申請 · 配置前",
  psLegendWorked: "勤務済み",
  psLegendCheck: "要確認",
  psSection: "シフト",
  psRowTitle: "{mon} 申請 {a}日 · 割り当て {b}日",
  psRowNext: "次の勤務 {rel} {time} · {n}室",
  psRowNoNext: "今後の割り当てはありません",
  psDone: "処理しました",  seatAdd: "人",
  seatAddMore: "+1人",
  seatAddAria: "{room}に人を入れる",
  seatRemoveAria: "{room}から{name}を外す",
  seatRemoved: "{room}から{name}を外しました",
  seatPickerTitle: "{room}に入れる人 · 割り当て前が上",
  seatNoneLeft: "入れられる申請者がいません",
  seatWaiting: "割り当て前",
  seatRoomsN: "{n}室",
  seatVerbAdd: "入れる",  searchNone: "該当する項目がありません",  overTitle: "{room}は通常{n}人の部屋です",
  overBody: "すでに{names}の{n}人が入っています。{name}さんを入れると{total}人になります。",
  overCount: "{total}人 / 通常{n}人",
  overTrainee: "見習いを一緒に付けるならそのまま入れてください。見習いは一人にしません。",
  overConfirm: "{total}人で入れる",
  overKeep: "そのままにする",
  overKeys: "Enter 入れる · Esc そのまま",
  overTag: "{have}/{need} · {more}人多い",
  myStarting: "開始しています…",
  myFinish: "清掃を終える",
  myFinishRoom: "{room} の清掃を終える",
  myFinishing: "終えています…",
  myFinishedToast: "{room} を終えました · {n}分",
  myUndo: "元に戻す",
  myMateCleaning: "一緒の人が清掃中です",
  mateStateProgress: "{name} · 清掃中",
  mateStateDone: "{name} · 完了",
  myTimerLabel: "清掃 {n}分経過",
  myStartedAt: "{time} 開始",
  myLost: "忘れ物を登録",
  myIssue: "故障を知らせる",
  myOtherCleaning: "リストにない部屋・セッティング清掃",
  myErrStart: "開始できませんでした。もう一度お試しください",
  myErrProcessed: "今日すでに誰かが開始または完了した部屋です",
  myErrActive: "別の部屋を清掃中です。先にその部屋を終えてください",
  myErrFinish: "終えられませんでした。もう一度お試しください",
  myErrUndo: "元に戻せませんでした",
  myErrClose: "記録を閉じられませんでした。もう一度押してください",
  myErrChanged: "予約が変わったため、今日は清掃しない部屋です",
  myChangedNote: "予約が変わりました · 清掃なし",
  stateChangedRoom: "予約変更 · 清掃なし",
  skippedRooms: "今日は清掃しない部屋",
  myErrHeld: "管理者が後回しにした部屋です · 今日は清掃なし",
  myErrNotMine: "あなたの担当から外れた部屋です",
  myErrDayChanged: "日付が変わりました · 今日の部屋を読み込み直します",
  myErrResolved: "管理者が処理済みにした部屋です · 今日は清掃なし",
  allSkippedTitle: "今日清掃する部屋はありません",
  allSkippedBody: "担当の部屋はすべて今日は清掃しない部屋です",
  myHeldNote: "管理者が後回しにしました · 清掃なし",
  stateHeldRoom: "後回し · 清掃なし",
  stateResolvedRoom: "処理済み · 清掃なし",
  myResolvedNote: "管理者が処理済みにしました · 清掃なし",
  factTask: "清掃の種類",
  taskLongStay: "長期滞在清掃(滞在中)",
  taskSimple: "簡易清掃(今日チェックイン)",
  staleHead: "終わっていない清掃があります",
  staleBody: "{date} {time}に始めた{room}の清掃がまだ「清掃中」です。閉じると今日の部屋を始められます。",
  staleHint: "清掃を終えていたら「清掃しました」、できなかったら「できませんでした」を押してください。できなかった部屋は清掃する部屋に戻り、終了時刻は管理者が直せます。",
  staleCleaned: "清掃しました",
  staleNotCleaned: "できませんでした",
  staleAlreadyClosed: "すでに閉じられた記録です",
  staleClosing: "閉じています…",
  staleClosed: "記録を閉じました。今日の部屋を始められます",
  myNoClockIn: "まだ出勤の記録がありません",
  myClockInGo: "出勤する",
  boardTitle: "清掃状況",
  boardLive: "リアルタイム",
  boardProgress: "{n}室中 {d}室完了",
  boardFilterLabel: "状態で絞り込む",
  boardFilterAll: "すべて",
  boardFilterDone: "完了",
  boardFilterProgress: "清掃中",
  boardFilterWaiting: "待機",
  boardFilterOpen: "担当なし",
  boardAttention: "先に確認する部屋",
  boardLate: "{t}経過",
  boardLateHours: "開始予定から{t}経過",
  boardLateTag: "{t}遅れ",
  boardUnitHour: "時間",
  boardUnitMin: "分",
  boardPlanned: "{name} · {time} 開始予定",
  boardIn: "チェックイン {time}",
  boardGuests: "{n}名",
  boardNoIn: "本日のチェックインなし",
  boardAdd: "入れる",
  boardView: "見る",
  boardMinutes: "{n}分",
  boardWaiting: "待機",
  boardRecords: "過去の清掃記録",
  boardWork: "自分で清掃・セッティング開始",
  boardEmpty: "本日清掃する部屋はありません",
  boardEmptyFilter: "この状態の部屋はありません",
  boardSheetQ: "{room} に誰を入れますか?",
  boardSheetEdit: "{room} の担当",
  boardPeopleHead: "今日出勤の人 · 近い人から · 複数選べます",
  boardOthers: "今日申請していない {n}人も見る",
  boardRoomsN: "今日 {n}室",
  boardNoRooms: "今日の部屋なし",
  boardSaveOne: "{room} に {name} を入れる",
  boardSaveMany: "{room} の担当を保存",
  boardSavedOne: "{room} に {name} さんを入れました",
  boardSavedMany: "{room} の担当を変更しました",
  boardFailed: "保存できませんでした。もう一度お試しください",
  boardConflict: "他の担当者が変更しました。最新の状態にしました",
  boardDayCancelled: "この人はこの日の予定が取り消されています。先にPCの割り当て画面で「戻す」を押してください",
  boardPartlySaved: "それまでの変更は保存されました",
  boardCancelledTag: "予定取消",
  boardWillShow: "入れるとその人の「今日の私の部屋」にすぐ表示されます",
  boardPaneEmpty: "部屋をタップするとここで担当を入れられます",
  boardLocked: "清掃が始まった部屋はここでは変更しません",
  boardNoPeople: "今日出勤の人はいません",
  boardUnchanged: "選んだ人は変わっていません",
};

const en: CleaningAssignCopy = {
  title: "Cleaning assignment",
  crumb: "Ops",
  viewDay: "Day",
  viewMonth: "Month",
  prevDay: "Previous day",
  nextDay: "Next day",
  prevMonth: "Previous month",
  nextMonth: "Next month",
  weekdaysShort: "Sun,Mon,Tue,Wed,Thu,Fri,Sat",
  dateLong: "{w}, {mon} {d}",
  monthLabel: "{mon} {y}",
  live: "Live · {name} assigned {ago}",
  liveNone: "Live · none assigned yet",
  agoJustNow: "just now",
  agoMin: "{n} min ago",
  agoHour: "{n} h ago",
  agoDay: "{n} d ago",
  myBuildings: "My buildings · {list}",
  allBuildings: "All buildings",
  pickBuildings: "Buildings to show",
  saveBuildings: "Save as my buildings",
  addRoom: "+ Add room",
  fixedFirst: "Fill regulars first",
  settingsLink: "Settings",
  compareLink: "Compare",
  unitRoom: "",
  unitPerson: "",
  statRooms: "Rooms to clean",
  statOpen: "Unassigned",
  statApplied: "Applied",
  statAssigned: "Assigned",
  statWaiting: "Waiting",
  openTitle: "Unassigned",
  applyAll: "Add {n} as suggested",
  suggest: "Suggested",
  put: "Add {name}",
  tagCarry: "Since yesterday · day {n}",
  tagNew: "New {time}",
  tagExtra: "Added by hand",
  tagBig: "Large room · {have}/{need} · {more} more needed",
  tagCancelled: "Booking cancelled",
  cancelledBody: "{names} — room no longer needed",
  attachElsewhere: "Move to another room",
  cancelDay: "Cancel their day",
  turnover: "Check-in today · {n} guests",
  turnoverUnknown: "Check-in today",
  noCheckin: "No check-in",
  nextCheckin: "Next check-in {date}",
  guestsN: "{n} guests",
  calendarOpenMark: "{n} unassigned",
  bigRoom: "Large room",
  statusProgress: "Cleaning",
  statusDone: "Done",
  statusPartial: "{done}/{need} done",
  deferredTo: "Postponed to {date}",
  moreActions: "Postpone · close",
  deferNextDay: "Postpone to next day",
  deferPick: "Postpone to a date",
  resolve: "Close (no cleaning needed)",
  swapWith: "Swap with someone",
  swapPickTarget: "Choose who to swap with {name}",
  swapTargetHint: "Tap a person on the right",
  swapBtn: "Swap",
  giveBtn: "Hand over",
  swapMenu: "Change assignee…",
  swapWho: "{room} · now {names} — to whom?",
  swapFrom: "Whose place should change?",
  swapVerb: "Swap",
  giveVerb: "Hand over",
  swapTitle: "Swap {a} ↔ {b}",
  giveTitle: "Hand over {a} → {b}",
  swapSub: "{date} · Only the chosen rooms change hands",
  giveSub: "{date} · {b} takes the chosen rooms",
  swapNoRooms: "No rooms yet. They take the rooms you choose on the left.",
  swapResult: "After the swap",
  swapKeepNote: "Start times stay as they are · In shared rooms only that person’s place changes",
  swapUndoHint: "You can undo for 5 seconds after",
  swapKeep: "Keep as is",
  swapDo: "Swap {n} rooms",
  giveDo: "Hand over {n} rooms",
  swapNoneLeft: "No rooms",
  swapBoth: "Both are already in it",
  swapLocked: "Can’t be swapped",
  swapDone: "Swapped {n} rooms · {a} ↔ {b}",
  giveDone: "Handed over {n} rooms · {a} → {b}",
  swapFromWho: "from {name}",
  swapCancel: "Cancel",
  undoHold: "Undo",
  tagResolved: "Closed",
  heldDeferred: "{room} — postponed to {date}",
  heldResolved: "{room} — marked as closed",
  heldUndone: "Restored",
  reasonPlaceholder: "Reason (e.g. short-staffed)",
  deferUntilLabel: "Shows again on",
  confirm: "Confirm",
  cancel: "Cancel",
  noRooms: "No rooms to clean on this day",
  noOpen: "No unassigned rooms",
  roomsMore: "Show {n} more in {name}",
  pickBanner: "{name} · {n} rooms — click a room to add, click again to remove",
  pickClear: "Clear · Esc",
  addHere: "+ Add",
  removeHere: "Remove",
  traineeShort: "Trainee {n}",
  applicants: "Applicants",
  applicantsSub: "{applied} of {total} field staff applied · {none} did not",
  tabApplied: "Applied {n}",
  tabWaiting: "Waiting {n}",
  tabNone: "Not applied {n}",
  searchName: "Find name",
  stateWaiting: "Waiting",
  stateWaitingSuggest: "Waiting · suggested {room}",
  stateAssigned: "{n} assigned · {rooms}",
  withOthers: "({n} people)",
  statePersonCancelled: "Day cancelled",
  restoreDay: "Restore",
  cancelRequest: "Cancel request",
  cancelRequestAccept: "Accept",
  cancelRequestReject: "Decline",
  prio: "Priority",
  cardExpired: "Residence card expired",
  cardExpiredShort: "Expired",
  cardExpiredHint: "The residence card's period has passed. They may still work if a renewal was filed in time — please check.",
  traineeNth: "Trainee #{n}",
  traineeAsk: "Still a trainee?",
  traineeDone: "Training done",
  traineeKeep: "Keep training",
  traineeBuildings: "By building — {list}",
  tierBadge: "Tier {n}",
  byAdmin: "Added by manager",
  startTime: "Start time that day",
  startTimeReset: "Back to default",
  noneHint: "Not applied for {date} · most recently worked first",
  lastWorked: "Last worked {date} · {n} days this month",
  neverWorked: "No shifts yet",
  putInstead: "Add on their behalf",
  roleStaff: "Staff",
  rolePart: "Part-time",
  roleManager: "Field manager",
  roleLeader: "Part-time leader",
  roleDeveloper: "Developer",
  more: "Show {n} more",
  conflict: "Another manager just changed this — reloaded",
  errHasRecord: "Someone with a cleaning record can’t be taken off this room.",
  errRoomChanged: "This room has changed. We’ve reloaded the list",
  errRequestGone: "That cancel request was already withdrawn or handled — reloaded",
  errBusyDay: "They have a room in progress.",
  suggestShort: "Short-staffed · {n} left",
  capTitle: "{name} would go over today’s limit of {cap}",
  capBody: "Current load {load} plus this room {weight} makes {next}. Small rooms count as 1, big rooms as 1.5. Add anyway?",
  capConfirm: "Add anyway",
  capHint: "{name} would also go over today’s limit of {cap} ({next}).",
  capManyTitle: "Over today’s limit",
  capManyBody: "{names} would go over today’s limit of {cap}. Small rooms count as 1, big rooms as 1.5.",
  overManyBody: "This makes {total}.",
  capSwapConfirm: "Swap anyway",
  swapRecordLocked: "Has record",
  boardHasRecordTag: "Has record",
  boardCantAdd: "This room has started, so no one can be added. You can only remove people without a record.",
  statePersonCancelledKept: "Day cancelled · {n} finished kept",
  errDayCancelled: "This person’s day was cancelled. Tap “Restore” first.",
  monthCancelledCell: "Day cancelled",
  monthCancelledHint: "This person’s day was cancelled. Use “Restore” in the day view to bring it back.",
  failed: "Couldn't save. Please try again",
  done: "Saved",
  added: "Added {n}",
  nothingToAdd: "Nothing to add",
  addRoomTitle: "Add a room to clean",
  addRoomSub: "{date} · rooms to clean without a check-out",
  building: "Building",
  room: "Room",
  memoOptional: "Note (optional)",
  peopleOptional: "Assign now (optional)",
  addAndPut: "Add and assign",
  addOnly: "Add",
  monthSuggest: "Suggest for {mon}",
  monthNoDeadline: "No application deadline · from the 20th staff are reminded to apply for next month",
  legendApplied: "Applied only",
  legendAssigned: "Assigned · rooms",
  legendSuggested: "Suggested (not saved)",
  legendHint: "Click a date for that day · click a cell to add or remove an application · click a name for their calendar",
  sumRooms: "Rooms (from bookings)",
  sumApplied: "Applied",
  sumOpen: "Unassigned rooms",
  previewTitle: "Suggestion preview",
  previewBody: "Fills {fill} of {open} unassigned rooms · rooms already assigned stay as they are",
  previewShort: "{n} short-staffed days ({days})",
  previewApply: "Apply {n}",
  monthTotal: "{n} rooms",
  settingsTitle: "Assignment settings",
  settingsBack: "‹ Cleaning assignment",
  lastChanged: "Last changed · {name} {date}",
  tabRules: "Suggestion rules",
  tabFixed: "Regulars by building",
  tabPeople: "People",
  tabRooms: "Large rooms",
  rulesTitle: "Suggestion rules",
  rulesSub: "Checked from the top · drag or use the arrows to reorder",
  moveUp: "Move up",
  moveDown: "Move down",
  resetRules: "Reset to defaults",
  alwaysTitle: "Always applied",
  alwaysSub: "These can't be turned off",
  always1: "Trainees never go alone — only into rooms with a manager or trainer",
  always2: "The same person is never added to the same room twice",
  always3: "Large rooms are filled up to their usual headcount",
  always4: "Only people who applied that day are suggested — add others on their behalf",
  rule_fixed_staff: "Building regulars first",
  rule_fixed_staff_desc: "Tier 1 → 2 → 3 from “Regulars by building”, only if they applied that day",
  rule_fewest_rooms: "People without rooms first · fewest rooms first",
  rule_fewest_rooms_desc: "Start with people who have no room, then those with the fewest that day — spread evenly",
  rule_priority: "“Priority” people first",
  rule_priority_desc: "People switched on under People (reliable, frequent regulars)",
  rule_same_building: "Keep the same building together",
  rule_same_building_desc: "People already in that building first — less moving between buildings",
  rule_fewest_month_days: "Fewest days this month first",
  rule_fewest_month_days_desc: "Give more chances to people who worked less this month",
  rule_late_start_last: "Late starters last",
  rule_late_start_last_desc: "People starting later that day are picked later",
  fixedTitle: "{building} regulars",
  fixedSub: "Only people who applied that day go into this building's rooms first, from tier 1 · within a tier, fewest rooms first",
  tierLabel: "Tier {n}",
  addToTier: "+ Add to {tier}",
  addTier: "+ Add tier",
  removePerson: "Remove {name}",
  fixedMonth: "{n} days this month · last {date}",
  peopleTitle: "{n} field staff",
  colName: "Name",
  colRole: "Type",
  colStart: "Default start",
  wcTitle: "Work conditions — first start time",
  wcSub: "When a person has no own time, the home site's time for their team type (field · office) is used, then the company default. Nothing set: 9:00.",
  wcColPlace: "Applies to",
  wcColField: "Field",
  wcColOffice: "Office",
  wcColActions: "Actions",
  wcCompanyRow: "Company default",
  wcUnset: "Not set",
  wcClear: "Clear {label} time",
  wcDeleteRow: "Remove {site} row",
  wcInactive: "Inactive",
  colHomeSite: "Home site",
  homeSiteNone: "No site",
  followCompany: "Use company value",
  sourcePerson: "Personal",
  sourceSite: "Site",
  sourceCompany: "Company",
  sourceDefault: "Default 9:00",
  followingSource: "Following {source}",
  colPriority: "Priority",
  colTrainee: "Trainee",
  colTrainer: "Trainer",
  colFixed: "Regular in",
  colMemo: "Note (managers only)",
  roomsTitle: "Large rooms · usual headcount",
  roomsSub: "Mark rooms that usually take 2 people and suggestions fill them to that number. Others take 1.",
  headcount: "{n}",
  saved: "Saved",
  compareTitle: "Cleaning monthly comparison",
  excludeToggle: "Exclude trainees and staff",
  avgPerRoom: "Average pay per room",
  avgMinutes: "Average time per room",
  flagged: "More than {n}% off average",
  checkTitle: "People to check",
  checkLine: "{pay} for {rooms} rooms",
  checkPer: "{per} per room ({dev})",
  checkMinutes: "{min} min per room",
  checkMore: "{n} more · show only flagged people in the table",
  checkNone: "Nobody is far off the average this month",
  attendanceLink: "Attendance",
  readGuide: "Pay per room = monthly pay ÷ rooms cleaned (each room with your own record counts as 1). Being off isn't a mistake — other work, large rooms or travel may explain it. Pay comes straight from Attendance · Payroll.",
  chartCaption: "Rooms cleaned and pay",
  chartX: "Rooms cleaned",
  chartY: "Pay",
  chartAvg: "Average {v}/room",
  legHigh: "Above average",
  legLow: "Below average",
  legIn: "Within range",
  legOut: "Left out",
  offCount: "Off average",
  colDays: "Days",
  colAssigned: "Assigned",
  colCleaned: "Cleaned",
  colHours: "Hours",
  colPay: "Pay",
  colPerRoom: "Per room",
  colPerMinutes: "Min per room",
  colSignal: "Signal",
  colDiff: "vs average",
  diffHigh: "high",
  diffLow: "low",
  sigHigh: "{n}% above average pay per room — check",
  sigLow: "{n}% below average pay per room",
  sigTrainee: "Trainee — not compared",
  sigStaff: "Staff — not compared",
  showAll: "All",
  showFlagged: "To check",
  minutesUnit: " min",
  hoursUnit: "{n} h",
  daysUnit: "{n}",
  compareEmpty: "No assignments this month",
  tierEmpty: "No one yet — people in tier 1 go first among those who signed up that day",
  applyNextMonth: "Apply for {mon}",
  nextMonthDue: "{mon} applications close at month end · {n} days left",
  nextShift: "Next shift",
  nextShiftTitle: "{rel} {time} · {n} rooms",
  markNoneShort: "None",
  ringHint: "An outlined circle is a day you applied for; a filled circle is an assigned day.",
  startAt: "Start {time}",
  roomsN: "{n} rooms",
  matesHead: "Working with you",
  progressDone: "{d} of {n} done",
  nowRoom: "Up next",
  restRooms: "Still to do",
  doneRooms: "Done",
  factCheckin: "Check-in",
  factWith: "With",
  factNote: "Note",
  factDoor: "Door code",
  startRoom: "Start {room}",
  continueCleaning: "Continue cleaning",
  myShiftTitle: "My shifts",
  nextMonthBanner: "Please apply for {mon} shifts by the end of the month",
  goNextMonth: "Go to {mon}",
  monthSummary: "Applied {a} days · assigned {b}",
  legendMyAssigned: "Assigned",
  legendMyWaiting: "Applied · waiting",
  legendMyNone: "No assignment",
  tapHint: "Tap a date to apply, tap again to cancel. For assigned days a cancel request goes to the manager.",
  applyMode: "Apply",
  applyModeOff: "Turn on to apply or cancel by tapping dates",
  applyModeNudge: "Turn this on first to apply",
  applyModeCount: "Days applied in {mon}: {n}",
  applyModeAutosave: "Saved as you tap",
  applyModeSaved: "{mon}: {n} days applied · saved",
  tapHintOn: "Each tap is saved right away. When you are done, turn this off or leave the screen. Tapping an assigned day does not cancel it.",
  tapHintOff: "Tap an assigned day to see its rooms and start time.",
  markRooms: "{n} rm",
  markApplied: "Applied",
  markNone: "None",
  markWorked: "Done",
  upcoming: "Coming up",
  upcomingEmpty: "No shifts in the next 7 days. Turn on Apply and tap the days you can work.",
  upAssigned: "{time} · {n} rooms — {rooms}",
  upWaiting: "Applied · waiting",
  upWaitingSub: "Rooms are still open · decided by the night before",
  upNone: "No assignment",
  upNoneSub: "All rooms that day are assigned · you don't need to come in",
  upCancelled: "The manager cancelled your day",
  withMate: "with {names}",
  sheetDay: "{date} · {rel}",
  sheetTitle: "Start {time} · {n} rooms",
  mates: "Working with · {names}",
  requestCancel: "Request to cancel",
  requestCancelNote: "Assigned days are cancelled after a manager confirms",
  requestPending: "Cancel request sent · waiting for the manager",
  withdrawRequest: "Withdraw request",
  today: "Today",
  tomorrow: "Tomorrow",
  errAssigned: "You're assigned that day — tap the date to send a cancel request",
  errCancelledDay: "A manager cancelled this day — contact them if you can still work",
  errPast: "Past days can't be changed",
  errTooFar: "You can apply up to about 3 months ahead",
  todayTitle: "My rooms today",
  todayHeadline: "start · {n} rooms · {d} done",
  changedLastNight: "Changed last night",
  changedBody: "{time} · {rooms} added",
  startCleaning: "Start cleaning",
  viewRecord: "View record",
  roomLinks: "Directions · door code",
  stateWaitingRoom: "To do",
  stateDoneRoom: "Done",
  stateProgressRoom: "Cleaning",
  alone: "On your own",
  todayMates: "Working with you today",
  tomorrowLine: "Tomorrow {date}",
  emptyTitle: "No rooms for you today",
  emptyBodyNone: "You applied, but all rooms that day are assigned. You don't need to come in.",
  emptyBodyWaiting: "You applied. Rooms are still being assigned.",
  emptyBodyFree: "You didn't apply for today",
  emptyBodyCancelled: "An admin cancelled your day. You don't need to come in.",
  goMyShift: "View my shifts",  psOpen: "Open {name}'s shift calendar",
  psClose: "Close",
  psPrevPerson: "Previous person",
  psNextPerson: "Next person",
  psStatApplied: "Applied",
  psStatAssigned: "Assigned",
  psStatRooms: "Rooms",
  psStatWorked: "Worked",
  psUnitDay: " days",
  psUnitRoom: " rooms",
  psBaseStart: "Usually starts {time}",
  psSameMonth: "Same month as the board",
  psUpcoming: "Coming up",
  psUpcomingEmpty: "No upcoming applications",
  psStWorked: "Worked",
  psStNoRecord: "No record",
  psStNone: "Not assigned",
  psStAssigned: "Assigned",
  psStReq: "Cancel request",
  psStWaiting: "Applied · not assigned yet",
  psStFree: "Didn't apply",
  psHeadRooms: "Starts {time} · {n} rooms",
  psHeadNoRecord: "{n} rooms assigned · no cleaning record",
  psSubNoRecord: "There's no cleaning record from this person that day. Check whether someone else cleaned or they didn't come in.",
  psHeadNonePast: "Applied, but there were no rooms",
  psHeadNone: "No rooms left to assign that day",
  psHeadWaiting: "No rooms yet",
  psSubWaiting: "{n} rooms unassigned that day",
  psHeadFree: "Didn't apply for this day",
  psSubFree: "You can apply on their behalf if needed",
  psHeadPast: "Day off",
  psAssignedBy: "Assigned by {name} · {at}",
  psByAdmin: "Added by an admin",
  psReqAt: "Asked to cancel this day at {at}",
  psRoomTime: "{start} – {end}",
  psRoomMinutes: "{n} min",
  psRoomStarted: "Started {start} · not finished",
  psRoomEndUnknown: "Started {start} · end time unknown",
  psRoomNotStarted: "Not started",
  psNotStartedTag: "Not started",
  psOpenDay: "Open in day view",
  psFixDay: "Edit in day view",
  psAddDay: "Assign in day view",
  psAccept: "Accept",
  psReject: "Decline",
  psApplyFor: "Apply for them",
  psRemoveApply: "Remove application",
  psCall: "Call",
  psLegendAssigned: "Assigned",
  psLegendApplied: "Applied",
  psLegendWorked: "Worked",
  psLegendCheck: "Check",
  psSection: "Shifts",
  psRowTitle: "{mon}: applied {a} · assigned {b}",
  psRowNext: "Next shift {rel} {time} · {n} rooms",
  psRowNoNext: "No upcoming assigned days",
  psDone: "Done",  seatAdd: "Person",
  seatAddMore: "+1",
  seatAddAria: "Add someone to {room}",
  seatRemoveAria: "Remove {name} from {room}",
  seatRemoved: "Removed {name} from {room}",
  seatPickerTitle: "Who to add to {room} · unassigned first",
  seatNoneLeft: "No applicants left to add",
  seatWaiting: "Unassigned",
  seatRoomsN: "{n} rooms",
  seatVerbAdd: "Add",  searchNone: "No matches",  overTitle: "{room} usually takes {n}",
  overBody: "{names} ({n}) are already in. Adding {name} makes {total}.",
  overCount: "{total} / usually {n}",
  overTrainee: "If you're pairing a trainee, go ahead — trainees never work alone.",
  overConfirm: "Add as {total}",
  overKeep: "Keep as is",
  overKeys: "Enter to add · Esc to keep",
  overTag: "{have}/{need} · {more} over",
  myStarting: "Starting…",
  myFinish: "Finish cleaning",
  myFinishRoom: "Finish {room}",
  myFinishing: "Finishing…",
  myFinishedToast: "{room} done · {n} min",
  myUndo: "Undo",
  myMateCleaning: "Your partner is cleaning this room",
  mateStateProgress: "{name} · cleaning",
  mateStateDone: "{name} · done",
  myTimerLabel: "{n} min cleaning",
  myStartedAt: "Started {time}",
  myLost: "Report lost item",
  myIssue: "Report an issue",
  myOtherCleaning: "Other rooms · setup cleaning",
  myErrStart: "Couldn’t start. Try again.",
  myErrProcessed: "Someone already started or finished this room today.",
  myErrActive: "You’re cleaning another room. Finish that one first.",
  myErrFinish: "Couldn’t finish. Try again.",
  myErrUndo: "Couldn’t undo.",
  myErrClose: "Couldn’t close the record. Try again.",
  myErrChanged: "The booking changed — this room isn’t cleaned today.",
  myChangedNote: "Booking changed · no cleaning",
  stateChangedRoom: "Booking changed · no cleaning",
  skippedRooms: "Not cleaned today",
  myErrHeld: "A manager postponed this room — no cleaning today.",
  myErrNotMine: "This room is no longer assigned to you.",
  myErrDayChanged: "The day changed — reloading today’s rooms.",
  myErrResolved: "A manager closed this room — no cleaning today.",
  allSkippedTitle: "Nothing to clean today",
  allSkippedBody: "None of your assigned rooms are cleaned today.",
  myHeldNote: "Postponed by a manager · no cleaning",
  stateHeldRoom: "Postponed · no cleaning",
  stateResolvedRoom: "Closed · no cleaning",
  myResolvedNote: "Closed by a manager · no cleaning",
  factTask: "Cleaning type",
  taskLongStay: "Long stay (guest staying)",
  taskSimple: "Quick clean (check-in today)",
  staleHead: "A cleaning was never finished",
  staleBody: "{room} cleaning started {date} {time} is still “in progress”. Close it to start today’s rooms.",
  staleHint: "Tap “I cleaned it” if you finished, or “Didn’t clean” if not. Uncleaned rooms go back on the list; an admin can fix the finish time.",
  staleCleaned: "I cleaned it",
  staleNotCleaned: "Didn’t clean",
  staleAlreadyClosed: "This record was already closed.",
  staleClosing: "Closing…",
  staleClosed: "Closed. You can start today’s rooms now.",
  myNoClockIn: "You haven’t clocked in yet.",
  myClockInGo: "Clock in",
  boardTitle: "Cleaning status",
  boardLive: "Live",
  boardProgress: "{d} of {n} done",
  boardFilterLabel: "Filter by status",
  boardFilterAll: "All",
  boardFilterDone: "Done",
  boardFilterProgress: "Cleaning",
  boardFilterWaiting: "Waiting",
  boardFilterOpen: "Unassigned",
  boardAttention: "Needs attention",
  boardLate: "{t} past start time",
  boardLateHours: "Due to start {t} ago",
  boardLateTag: "{t} late",
  boardUnitHour: "h",
  boardUnitMin: "m",
  boardPlanned: "{name} · due {time}",
  boardIn: "In {time}",
  boardGuests: "{n} guests",
  boardNoIn: "No check-in today",
  boardAdd: "Assign",
  boardView: "View",
  boardMinutes: "{n} min",
  boardWaiting: "Waiting",
  boardRecords: "Past cleaning records",
  boardWork: "Start cleaning yourself",
  boardEmpty: "No rooms to clean today",
  boardEmptyFilter: "No rooms in this state",
  boardSheetQ: "Who should clean {room}?",
  boardSheetEdit: "{room} assignees",
  boardPeopleHead: "Working today · nearby first · pick one or more",
  boardOthers: "Show {n} more not working today",
  boardRoomsN: "{n} rooms today",
  boardNoRooms: "No rooms yet",
  boardSaveOne: "Assign {name} to {room}",
  boardSaveMany: "Save {room} assignees",
  boardSavedOne: "Assigned {name} to {room}",
  boardSavedMany: "Updated {room} assignees",
  boardFailed: "Couldn’t save. Try again.",
  boardConflict: "Someone else just changed this. Reloaded.",
  boardDayCancelled: "This person’s day was cancelled. Use “Restore” on the PC assignment screen first.",
  boardPartlySaved: "Earlier changes were saved.",
  boardCancelledTag: "Day cancelled",
  boardWillShow: "They’ll see it in “My rooms today” right away.",
  boardPaneEmpty: "Tap a room to assign it here.",
  boardLocked: "Rooms already started can’t be changed here.",
  boardNoPeople: "No one is working today.",
  boardUnchanged: "No changes",
};

const COPY: Record<Locale, CleaningAssignCopy> = { en, ja, ko };

export function getCleaningAssignCopy(locale: Locale): CleaningAssignCopy {
  return COPY[locale] ?? ko;
}

/** `{name}` 자리표시자 채우기. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template
    .replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match))
    // 영어 단수 — 「{n} rooms」 문구가 수십 개라 키마다 나누지 않고 여기서 하나로(CLAUDE.md 「English plurals」). 21 rooms · 1.5 는 그대로.
    .replace(/(^|[^\d.])1 (room|guest|day|building)s\b/g, "$11 $2")
    .replace(/(^|[^\d.])1 people\b/g, "$11 person");
}

/** 배정 서버 액션 실패 → 화면 문구. 화면마다 따로 고르지 않는다. */
/** 인원 · 하루 몫 초과 확인 창 문구(문서 45 L6) — 방 추가 창 · 모바일 담당 넣기가 같이 쓴다. 인원 초과가 있으면 그게 제목, 몫 초과는 보조 줄. */
export function addWarningText(
  copy: CleaningAssignCopy,
  warning: { overHeadcount: boolean; overCapNames: readonly string[]; total: number },
  place: { room: string; usual: number },
): { title: string; body: string; hint: string | null; confirm: string } {
  const cap = warning.overCapNames.length > 0 ? fill(copy.capManyBody, { cap: DAILY_CAP, names: warning.overCapNames.join(" · ") }) : null;
  if (warning.overHeadcount) {
    return {
      body: fill(copy.overManyBody, { total: warning.total }),
      confirm: fill(copy.overConfirm, { total: warning.total }),
      hint: cap,
      title: fill(copy.overTitle, { n: Math.max(1, place.usual), room: place.room }),
    };
  }
  return { body: cap ?? "", confirm: copy.capConfirm, hint: null, title: copy.capManyTitle };
}

/** 취소 요청 받아 주기 · 돌려보내기 실패 — `stale` 은 방이 아니라 요청이 바뀐 것이다(A15). */
export function cancelRequestFailText(reason: string, copy: CleaningAssignCopy): string {
  return reason === "stale" ? copy.errRequestGone : assignFailText(reason, copy);
}

export function assignFailText(reason: string, copy: CleaningAssignCopy): string {
  if (reason === "conflict") return copy.conflict;
  if (reason === "cancelled") return copy.errDayCancelled;
  if (reason === "busy") return copy.errBusyDay;
  if (reason === "has_record") return copy.errHasRecord;
  if (reason === "stale") return copy.errRoomChanged;
  return copy.failed;
}
