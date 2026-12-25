import type { InviteState } from "@/lib/invite-list";
import type { JobApplicationStatus } from "@/lib/recruit/status";
import type { AppSession } from "@/lib/session";
import type { RosterBucket } from "@/lib/staff-documents/roster";

/**
 * 관리자 사람 · 초대 코드 · 직원 서류 · 채용 · 공지 읽음 묶음(Y5-7b)이 읽는 값의 모양 — 문서 51c 「Y5-7b 에서 정한 세부」.
 * 여기 없는 칸은 로더가 버린다: 전화 · 이메일 · 생년월일 · 주소 · 국적 · 카드 종류/번호 · 재류 자격 · 사진 · **초대 코드 값** · 이력서 경로/주소 ·
 * 지원자의 글 · 내부 메모 · 공지 본문. 이름 · 제목 · 팀 · 직무는 모두 가린 값이다.
 * `membershipId` · `staffId` 는 근거(화면 주소)에만 쓰고 모델에는 나가지 않는다.
 */
type No<E extends string> = { ok: false; error: E };
type Tier = "admin" | "manager" | "staff";

export type YuraDirectoryMember = {
  membershipId: string;
  name: string;
  tier: Tier | null;
  /** 화면이 단계 대신 「개발자」 로 그리는 사람. */
  isDeveloper: boolean;
  /** null = 팀 없음(화면의 「미지정」). */
  team: string | null;
  active: boolean;
  /** 가입일(화면과 같은 날짜). */
  joinedOn: string | null;
  /** 볼 수 있는 사람(`canViewEmployment`)에게만. */
  employment: { type: "hourly" | "salaried"; since: string | null } | null;
  /** 참일 때만 믿는다 — 본체가 읽기 실패를 「안 잠김」 으로 돌려준다. */
  loginLocked: boolean;
};
/** `matchedIds` 는 찾는 말(`search`)을 줬을 때만 채운다 — 원래 이름은 로더 밖으로 나오지 않는다. */
export type YuraDirectory = { matchedIds: string[]; ok: true; canViewEmployment: boolean; readCapped: boolean; staff: YuraDirectoryMember[] };

export type YuraInvite = {
  name: string;
  tier: Tier | null;
  state: InviteState;
  expiresOn: string | null;
  /** 쓸 수 있는 코드만. 0 = 오늘까지. */
  daysLeft: number | null;
  maxUses: number;
  remainingUses: number;
  issuer: string;
};

export type YuraStaffDocument = {
  staffId: string;
  name: string;
  status: RosterBucket;
  /** 만료 · 30일 안 · 90일 안인 줄에만(「확인함」 줄의 날짜 유무로 카드 종류가 드러나지 않게). */
  expiresOn: string | null;
  daysLeft: number | null;
  /** 프로필이 비어 있어 관리자가 대신 올릴 수 없다. */
  needsProfileInfo: boolean;
};

export type YuraApplicationQuery = { applicationId?: string; from?: string; jobTitle?: string; limit: number; name?: string; status: JobApplicationStatus | "all"; to?: string };
export type YuraApplication = {
  applicationId: string;
  name: string;
  jobTitle: string;
  employmentType: string;
  appliedAt: string | null;
  status: JobApplicationStatus;
  hasResume: boolean;
};
export type YuraApplications =
  | {
      ok: true;
      rows: YuraApplication[];
      total: number;
      /** 단계 말고 다른 거르기를 건 수. 한 건을 열거나 이름으로 찾을 때는 null. */
      byStatus: Record<JobApplicationStatus, number> | null;
      /** 이름은 화면처럼 최신 500건 안에서만 찾는다. */
      readCapped: boolean;
    }
  /** `jobTitles` 는 어느 것이든 그대로 다시 넣으면 하나로 풀리는 글자다. */
  | { ok: true; reason: "ambiguous" | "not_found"; jobTitles: string[] };

export type YuraReadAnnouncement = {
  announcementId: string;
  title: string;
  status: "draft" | "published" | "archived";
  publishedAt: string | null;
  /** 쓴 사람을 뺀 받는 사람 수. */
  recipients: number;
  /** 끝까지 읽어 센 수. */
  readCount: number;
  unreadCount: number;
  /** 화면 목록의 수가 이보다 적게 나온다(화면은 읽음 기록을 한 번에 읽는다). */
  screenCountLower: boolean;
};

export type YuraPeopleAdminLoaders = {
  staffDirectory: (session: AppSession, search?: string) => Promise<YuraDirectory | No<"no_permission">>;
  inviteCodes: (session: AppSession) => Promise<{ ok: true; invites: YuraInvite[]; readCapped: boolean } | No<"no_permission">>;
  staffDocuments: (session: AppSession, search?: string) => Promise<{ ok: true; matchedIds: string[]; rows: YuraStaffDocument[]; readCapped: boolean } | No<"no_permission">>;
  jobApplications: (session: AppSession, query: YuraApplicationQuery) => Promise<YuraApplications | No<"no_permission" | "not_found">>;
  /** 화면 순서(고정 먼저, 최신순). 작성 중인 것도 들어 있다. */
  announcementReadList: (session: AppSession, search?: string) => Promise<{ ok: true; matchedIds: string[]; announcements: YuraReadAnnouncement[]; readCapped: boolean } | No<"no_permission">>;
  /**
   * 이름순(화면과 같음). 작성 중이면 두 목록이 비고 `status` 가 draft. 이름이 없는 사람은 목록에 없고 `unnamed…` 로 센다.
   * 작성 권한만 있는 사람에게 남이 쓴 공지는 not_found.
   */
  announcementReaders: (session: AppSession, announcementId: string) => Promise<{ ok: true; status: YuraReadAnnouncement["status"]; title: string; publishedAt: string | null; recipients: number; unnamedRead: number; unnamedUnread: number; readers: { name: string; readAt: string | null }[]; unread: string[] } | No<"no_permission" | "not_found">>;
};
