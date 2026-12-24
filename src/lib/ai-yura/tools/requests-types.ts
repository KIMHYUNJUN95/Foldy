import type { LostItemCategory, LostItemStatus, LostReturnMethod } from "@/lib/lost-found-constants";
import type { MaintenanceCategory, MaintenancePriority, MaintenanceStatus } from "@/lib/maintenance-constants";
import type { AppSession } from "@/lib/session";

/**
 * 수리 · 분실물 · 주문 · 불만 · 리뷰 읽기(Y5-5) — 로더가 도구에 넘기는 모양. 설계: `docs/product/51c-yura-actions-plan.md` 「Y5-5」.
 *
 * - **글 칸은 모두 가린 뒤의 글**이다(로더 `chat/requests-loaders.ts` 가 자르기 전에 가린다).
 * - 사진 주소 · 전화 · 메일 · 원본 응답(raw) · 사람 id 는 이 모양에 아예 없다. 사진은 장 수만.
 * - 실패는 던진다(도구가 `failed` 로 답한다). 한 건 읽기의 null = 그 회사에 없는 건.
 */

export type YuraPeriod = { from: string; to: string };
/** 기간을 무엇으로 재는가 — 올린 날(분실물은 찾은 날) 또는 끝난 날. */
export type YuraPeriodBy = "reported" | "closed";

/** 주문 상태 — 화면처럼 `received` 는 `ordered` 로 접어서 보여 준다. */
export type YuraOrderStatus = "requested" | "approved" | "ordered" | "closed";
export type YuraComplaintStatus = "open" | "resolved";
export type YuraReviewProvider = "airbnb" | "booking";

export type YuraRequestListArgs<S extends string> = {
  statuses: readonly S[];
  /** null = 기간으로 거르지 않는다. */
  period: YuraPeriod | null;
  /** all = 모든 건에 기간을 건다 · closed = 끝난 건에만(안 끝난 건은 오래돼도 빠지지 않는다). */
  periodOn: "all" | "closed";
  periodBy: YuraPeriodBy;
  property?: string;
  room?: string;
};

export type YuraRequestList<T> = {
  /** 최근 것부터. 상태 · 기간 · 건물 · 방으로 거른 뒤, 가리기 상한까지만 싣는다. */
  rows: T[];
  /** 거른 뒤의 전체 건수(`rows` 보다 많을 수 있다). */
  matched: number;
  /** 읽기 상한에 닿았다 — `matched` 보다 더 있을 수 있다. */
  readCapped: boolean;
  statusCounts: Record<string, number>;
  /** 회사 데이터의 건물 이름(+ 기록에 적힌 목록 밖 이름). `property_ambiguous` 면 물은 이름에 맞는 후보들. */
  properties: string[];
  /** 건물 · 방 이름을 줬는데 그런 곳이 없다 · `property_ambiguous` = 물은 이름이 건물 둘 이상에 맞는다(고르지 않는다). */
  placeMiss: "property" | "property_ambiguous" | "room" | null;
  property: string | null;
  rooms: string[] | null;
};

export type YuraLinkedConversation = { conversationId: string };

export type YuraMaintenanceRow = {
  id: string;
  status: MaintenanceStatus;
  priority: MaintenancePriority;
  category: MaintenanceCategory;
  property: string | null;
  room: string | null;
  /** 위치 이름을 일부러 가렸다(지금 목록에 없는 이름에 비밀값 · 전화 · 이메일이 섞임). */
  placeHidden: boolean;
  buildingOnly: boolean;
  createdAt: string;
  /** 화면의 「오래됨」 — 접수 상태로 정해 둔 시간을 넘겼다. */
  aging: boolean;
  by: string | null;
  completedAt: string | null;
  completedBy: string | null;
  photos: number;
  resolutionPhotos: number;
  title: string;
  description: string;
  resolutionMemo: string;
  guest: string;
};

export type YuraLostItemRow = {
  id: string;
  status: LostItemStatus;
  category: LostItemCategory;
  property: string | null;
  room: string | null;
  /** 위치 이름을 일부러 가렸다(지금 목록에 없는 이름에 비밀값 · 전화 · 이메일이 섞임). */
  placeHidden: boolean;
  foundDate: string | null;
  by: string | null;
  /** 보관 시계 — 끝난 건(반환 · 폐기)은 null. */
  dueDate: string | null;
  daysLeft: number | null;
  dueSoon: boolean;
  expired: boolean;
  extended: boolean;
  /** 폐기된 건의 삭제 시계. */
  autoDisposed: boolean;
  deleteDate: string | null;
  deleteDaysLeft: number | null;
  deleteSoon: boolean;
  handledAt: string | null;
  handledBy: string | null;
  returnMethod: LostReturnMethod | null;
  /** 가리기에 걸리지 않은 송장 번호만. */
  tracking: string | null;
  trackingHidden: boolean;
  photos: number;
  handlingPhotos: number;
  item: string;
  memo: string;
  guest: string;
  holdReason: string;
  handlingMemo: string;
};

export type YuraOrderItem = { name: string; quantity: string; memo: string; linkHost: string | null; photos: number };
export type YuraOrderRow = {
  id: string;
  status: YuraOrderStatus;
  urgency: string;
  property: string | null;
  room: string | null;
  /** 위치 이름을 일부러 가렸다(지금 목록에 없는 이름에 비밀값 · 전화 · 이메일이 섞임). */
  placeHidden: boolean;
  createdAt: string;
  by: string | null;
  /** 납품일 — 화면처럼 기간이 있으면 기간, 없으면 하루. */
  delivery: { date: string } | YuraPeriod | null;
  items: YuraOrderItem[];
  /** 품목 상한을 넘어 싣지 않은 수. */
  itemsOmitted: number;
  title: string;
  description: string;
  reason: string;
  closeMemo: string;
};

export type YuraComplaintRow = {
  id: string;
  status: YuraComplaintStatus;
  platform: string;
  rating: number | null;
  property: string | null;
  room: string | null;
  /** 위치 이름을 일부러 가렸다(지금 목록에 없는 이름에 비밀값 · 전화 · 이메일이 섞임). */
  placeHidden: boolean;
  createdAt: string;
  by: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
  photos: number;
  /** 리뷰에서 넘어온 불만이면 그 리뷰. */
  reviewId: string | null;
  title: string;
  description: string;
  guest: string;
  /** 채널 쪽 참조 번호 — 가리기를 거쳐도 그대로일 때만 싣는다. */
  platformRef: string;
  /** 참조 번호가 있지만 가려져 싣지 않았다. */
  platformRefHidden: boolean;
};
export type YuraComplaintComment = { at: string; by: string | null; photos: number; text: string };

export type YuraReviewRow = {
  id: string;
  provider: YuraReviewProvider;
  rating: number | null;
  scale: number | null;
  /** 화면의 「낮은 점수」 판정 그대로(`risk` = 낮음 · `unrated` = 점수 없음). */
  risk: string;
  reviewedDate: string | null;
  property: string | null;
  room: string | null;
  repliedDate: string | null;
  complaintId: string | null;
  guest: string;
  headline: string;
  text: string;
  positive: string;
  negative: string;
  reply: string;
};

export type YuraScoreStat = { average: number | null; reviewCount: number; riskCount: number };
/** `averageApprox`: 여러 줄을 합친 평균인데 점수 없는 리뷰가 어느 채널 것인지 알 수 없어 리뷰 수로 가중했다(근사). */
export type YuraPlaceScore = { name: string; reviewCount: number; riskCount: number; riskRatio: number | null; unratedCount: number; airbnb: YuraScoreStat; booking: YuraScoreStat; averageApprox?: boolean };
/** `unknownPlace`: 어느 건물인지 알 수 없는 리뷰를 모은 줄(이름 없음). */
export type YuraBuildingScore = YuraPlaceScore & { standalone: boolean; unmappedCount: number; rooms: YuraPlaceScore[]; unknownPlace?: boolean };

export type YuraRequestsLoaders = {
  maintenanceReports(session: AppSession, args: YuraRequestListArgs<MaintenanceStatus> & { agingOnly: boolean; priority?: MaintenancePriority }): Promise<YuraRequestList<YuraMaintenanceRow>>;
  /** `conversation`: undefined = 손님 메시지를 볼 수 없는 사람이라 찾지 않았다 · null = 이어진 대화 없음. */
  maintenanceReport(session: AppSession, id: string): Promise<(YuraMaintenanceRow & { conversation?: YuraLinkedConversation | null }) | null>;
  lostItems(session: AppSession, args: YuraRequestListArgs<LostItemStatus> & { due?: "soon" | "expired" | "soon_or_expired"; today: string }): Promise<YuraRequestList<YuraLostItemRow>>;
  lostItem(session: AppSession, args: { id: string; today: string }): Promise<(YuraLostItemRow & { conversation?: YuraLinkedConversation | null }) | null>;
  orderRequests(session: AppSession, args: YuraRequestListArgs<YuraOrderStatus> & { delivery?: YuraPeriod }): Promise<YuraRequestList<YuraOrderRow>>;
  orderRequest(session: AppSession, id: string): Promise<YuraOrderRow | null>;
  complaints(session: AppSession, args: YuraRequestListArgs<YuraComplaintStatus> & { platform?: string }): Promise<YuraRequestList<YuraComplaintRow>>;
  complaint(session: AppSession, id: string): Promise<(YuraComplaintRow & { comments: YuraComplaintComment[]; commentsOmitted: number; commentsReadCapped: boolean; conversation?: YuraLinkedConversation | null }) | null>;
  /** 리뷰 목록 — **비공개 의견은 없다.** `placeMiss` = 건물 이름을 줬는데 그런 건물이 없다 · 둘 이상에 맞는다. */
  guestReviews(
    session: AppSession,
    args: { from: string; to: string; provider?: YuraReviewProvider; lowOnly: boolean; property?: string; page: number; pageSize: number },
  ): Promise<{ rows: YuraReviewRow[]; total: number; properties: string[]; property: string | null; placeMiss: "property" | "property_ambiguous" | null }>;
  /** 리뷰 한 건 — 비공개 의견은 여기에만 있다. `privateFeedback`: undefined = 그런 칸이 없는 채널 · "" = 없음. 못 읽으면 던진다. */
  guestReview(session: AppSession, id: string): Promise<(YuraReviewRow & { privateFeedback?: string }) | null>;
  /**
   * `properties` = 지금 회사의 실제 건물 이름(리뷰가 0건인 건물도 들어 있다). `property` 를 주면 로더가 회사 데이터의 이름으로 맞춰 그 건물의 줄만 돌려준다
   * (`property` = 맞은 이름 · `placeMiss` = 없다 / 둘 이상에 맞는다). 건물은 서로 합치지 않는다.
   */
  reviewScores(session: AppSession, args: YuraPeriod & { property?: string }): Promise<{ buildings: YuraBuildingScore[]; properties: string[]; property: string | null; placeMiss: "property" | "property_ambiguous" | null }>;
};
