/**
 * 유라 「업무 관리」 · 「업무일지」 묶음(Y5-6b-2)의 로더 모양 — 내 할 일 · 할 일 한 건 · 프로젝트 · 내 업무일지 보내기 예약.
 *
 * - 모든 로더는 **세션의 회사 · 세션의 사람**이 화면에서 보는 것만 읽는다(사람을 고르는 인자가 없다).
 *   할 일은 참여자에게만, 프로젝트는 구성원에게만 — 권한 키로 넓어지지 않는다.
 * - **아무것도 바꾸지 않는다**(완료 표시 · 순서 · 예약 상태 · 서명 주소 만들기를 부르지 않는다).
 * - 글(제목 · 메모 · 업데이트 글 · 이름 · 태그 · 프로젝트 · 섹션 · 연결된 건물 · 방 · 손님 이름)은 로더가 가린 뒤 넘긴다 — 도구는 자르기만 한다.
 * - 사진은 수만 넘긴다(주소 · 저장 경로 없음). 사람 id · 예약 id · 건물 id · 손님 연락처는 넘기지 않는다.
 * - 읽기 실패는 던진다(도구 실행기가 `failed` 로 바꾼다). `null` = 없거나 이 사람에게 보이지 않는다.
 */
import type { AppSession } from "@/lib/session";

/** 화면의 탭과 같은 보기. `received` · `sent` = 지시 탭의 받은 · 보낸, `date` = 캘린더의 하루, `completed` = 완료 탭. */
export type YuraTaskView = "today" | "tomorrow" | "inbox" | "received" | "sent" | "date" | "completed";

/** 할 일에 연결된 숙소 정보(가린 글). `unknown` = 연결은 있는데 이름을 읽지 못했다. */
export type YuraTaskLinked = {
  building: string;
  room: string;
  guest: string;
  checkIn: string | null;
  checkOut: string | null;
  unknown: boolean;
};

export type YuraTaskRow = {
  id: string;
  title: string;
  /** 가린 메모 전체 — 목록 도구는 앞부분만, 한 건 도구는 길게 자른다. */
  note: string;
  status: string;
  priority: string;
  /** 화면 줄이 보여 주는 날짜 — 한 번짜리는 마감 날짜(없으면 예정 날짜), 반복은 **다음 회차**(날짜 보기에서는 그 날짜). */
  date: string | null;
  /** `date` 의 뜻 — due(마감) · scheduled(예정일만 있고 마감이 없다 · 지나도 「지연」 이 아니다) · occurrence(반복의 회차). 날짜가 없으면 null. */
  dateKind: "due" | "scheduled" | "occurrence" | null;
  /** 반복 할 일이 시작된 날짜(마감이 아니다). 반복이 아니면 null. */
  startDate: string | null;
  time: string | null;
  /** 반복 규칙(daily · weekly · custom:1,3 …). 반복이 아니면 null. */
  recurrence: string | null;
  /** 화면의 「지연」 칸에 그리는 줄(기한이 지난 한 번짜리 할 일). */
  overdue: boolean;
  /** 반복 할 일의 밀린 회차 수(오늘보다 앞이고 기록이 없는 회차) — 어느 보기에서나 센다. 회차 기록을 볼 수 없으면(notParticipant) null = 모름. */
  overdueOccurrences: number | null;
  /** 반복 할 일: `date` 회차의 상태. 기록이 없으면 open, 완료 보기의 줄은 completed. 반복이 아니거나 회차가 없으면 null — 회차 기록을 볼 수 없을 때(notParticipant)도 null. */
  occurrence: "open" | "completed" | "skipped" | "moved" | null;
  /** 업무 지시로 만든 할 일. */
  directive: boolean;
  /** 내가 만든 할 일. */
  mine: boolean;
  author: string;
  /** 만든 사람과 묻는 사람 말고 함께하는 사람 이름. */
  people: string[];
  /** 프로젝트 제목(프로젝트 할 일일 때). */
  project: string;
  /** 프로젝트 할 일인데 이 사람은 그 프로젝트를 볼 수 없어 이름을 모른다(직접 초대만 받은 할 일 — 화면도 이름을 그리지 않는다.). */
  projectHidden: boolean;
  /** 프로젝트 구성원이라서만 보인다(직접 참여자가 아니다) — 읽기 정책이 사람 · 업데이트 · 회차 기록을 돌려주지 않으므로 없는 것은 「모름」 이다. */
  notParticipant: boolean;
  /** 프로젝트 한 건: 섹션 제목(섹션 밖이면 빈 글). */
  section: string;
  linked: YuraTaskLinked | null;
  tags: string[];
  imageCount: number;
  /** 완료 시각(화면 시간대의 현지 시각 글자). */
  completedAt: string | null;
  /** `completed` 보기: 완료한 날짜와 내가 완료했는지. */
  completedDay: string | null;
  completedByMe: boolean;
};

/** `projectLimit` 을 주면 `projectToday` 도 읽는다(`my_day` 만 쓴다 — 화면의 「오늘」 에는 프로젝트 할 일이 없어 `my_tasks` 는 싣지 않는다). */
export type YuraTasksMineArgs = { view: YuraTaskView; date: string | null; limit: number; projectLimit?: number };
export type YuraTasksMine = {
  /** 화면과 같은 순서의 앞 `limit` 줄. */
  rows: YuraTaskRow[];
  /** 그 보기에 있는 줄 수(`rows` 는 그중 앞의 `limit` 개). */
  matched: number;
  /** 내가 **직접 참여한** 프로젝트 할 일 가운데 밀린 것 · 오늘 것(「오늘」 보기와 같은 판정 · 순서, `rows` 는 앞의 `projectLimit` 줄). 보낸 지시와 구성원이라서만 보이는 것은 뺀다. */
  projectToday?: { rows: YuraTaskRow[]; matched: number };
  /** 화면의 탭 숫자. `doneToday` = 오늘 끝낸 수(오늘 보기의 줄에는 없다 · 화면처럼 프로젝트 할 일은 뺀다), `doneTodayInProjectsByMe` = 내가 오늘 끝낸 프로젝트 할 일 수(화면에는 없는 수). `receivedUnconfirmed` = 받은 지시 중 아직 확인 안 한 것, `sentOpen` = 보낸 지시 중 안 끝난 것. */
  counts: { today: number; doneToday: number; doneTodayInProjectsByMe: number; tomorrow: number; inbox: number; receivedUnconfirmed: number; sentOpen: number };
  /** 그 보기의 반복 줄 가운데 이미 끝낸 · 옮긴 · 건너뛴 회차 수(`matched` 에 들어 있다 — 날짜 보기에만 0 이 아닐 수 있다). */
  resolvedOccurrences: { completed: number; moved: number; skipped: number };
  /** 화면이 쓰는 오늘 날짜. */
  today: string;
  /** 한 번에 읽는 줄 수(1,000)를 넘어 일부를 읽지 못했을 수 있다. */
  readCapped: boolean;
};

export type YuraTaskUpdate = {
  type: string;
  /** `status_changed` 일 때 바뀐 상태(open · in_progress). */
  statusTo: string | null;
  /** 사람이 남긴 메모(`note`)의 글. 다른 종류는 빈 글. */
  body: string;
  author: string;
  mine: boolean;
  at: string;
  imageCount: number;
};
export type YuraTaskDetail = {
  task: YuraTaskRow;
  /** 최근 `updatesLimit` 개(오래된 순). */
  updates: YuraTaskUpdate[];
  updatesTotal: number;
};

export type YuraProjectRow = {
  id: string;
  title: string;
  note: string;
  shared: boolean;
  /** 이 사람의 자리(owner · member). */
  role: string;
  members: string[];
  /** 구성원을 일부만 읽었다(한 번에 읽는 줄 수를 넘었다). */
  membersUnknown: boolean;
  /** 지우지 않은 할 일 수 · 그중 끝난 수. `null` = 모른다(화면 본체가 읽기 실패를 삼켰거나 한 번에 읽는 줄 수를 넘었다). */
  totalTasks: number | null;
  completedTasks: number | null;
};
export type YuraProjects = { rows: YuraProjectRow[]; total: number; readCapped: boolean };
export type YuraProjectSection = { title: string; total: number; completed: number };
export type YuraProjectDetail = {
  project: YuraProjectRow;
  /** 화면 순서의 섹션(섹션 밖 할 일은 여기에 없다 — `unsectioned`). */
  sections: YuraProjectSection[];
  unsectioned: number;
  /** 화면 순서(섹션 밖 → 섹션 순서)의 앞 `limit` 줄. */
  tasks: YuraTaskRow[];
  taskTotal: number;
  /** 한 번에 읽는 줄 수를 넘어 할 일 줄 · 섹션별 수가 일부만이다(`taskTotal` 은 전체 수). */
  readCapped: boolean;
};

export type YuraReportScheduleRow = {
  /** 일지의 날짜. */
  date: string;
  status: "scheduled" | "sending" | "sent" | "failed";
  /** 보낼 시각 · 보낸 시각(화면 시간대의 현지 시각 글자). */
  sendAt: string | null;
  sentAt: string | null;
};
/** `from` 날짜부터의 일지만 읽는다. `total` = 예약 기록이 있는 날짜 수. 「지금 보내기」 로 보낸 일지는 이 표에 남지 않는다(걸린 예약은 취소로 바뀐다). */
export type YuraReportSchedules = { rows: YuraReportScheduleRow[]; total: number; from: string };

export type YuraTasksLoaders = {
  tasksMine: (session: AppSession, args: YuraTasksMineArgs) => Promise<YuraTasksMine>;
  tasksTask: (session: AppSession, args: { id: string; updatesLimit: number }) => Promise<YuraTaskDetail | null>;
  tasksProjects: (session: AppSession, args: { limit: number }) => Promise<YuraProjects>;
  tasksProject: (session: AppSession, args: { id: string; limit: number }) => Promise<YuraProjectDetail | null>;
  tasksReportSchedule: (session: AppSession, args: { limit: number }) => Promise<YuraReportSchedules>;
};
