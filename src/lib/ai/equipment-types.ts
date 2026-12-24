/** 설비 체크표 — 화면 · 서버 액션이 같이 쓰는 모양. 문구는 화면이 키로 고른다. docs/product/51a §10-18. */

export type EquipmentLevel = "building" | "room";
/** 표 위에서 고르는 묶음. `building` = 건물 줄에 보이는 항목 · `custom` = 회사가 추가한 객실 항목. */
export type EquipmentGroup = "building" | "kitchen" | "bath" | "laundry" | "room" | "safety" | "kids" | "custom";
export type EquipmentValue = "present" | "absent";
/** human = 사람이 정함(늘 이김) · ai = 자료 · 리스팅에서 AI 가 채움. */
export type EquipmentOrigin = "human" | "ai";

export type EquipmentKind = {
  key: string;
  level: EquipmentLevel;
  /** 기본 설비는 사전 이름, 회사가 더한 설비는 회사가 붙인 이름 — 서버가 화면 언어로 골라 준다. */
  name: string;
  custom: boolean;
  group: EquipmentGroup;
};

export type EquipmentEvidence = {
  /** reference = 참고 자료(링크 · 파일) · listing = Beds24 로 읽은 에어비앤비 리스팅 · beds24 = Beds24 의 숙소 · 객실 설정. */
  source: "reference" | "listing" | "beds24";
  title: string;
  /** 자료에서 그 설비를 말한 짧은 대목(가린 글). */
  quote: string | null;
  /**
   * source = "listing" 일 때 채널 리스팅 번호(지금은 에어비앤비뿐 — `channel`). 화면이 사전으로 「Airbnb · 번호」 같은 제목을 만든다.
   * 이때 `title` 은 번호만 담는다(저장 글에 문구를 넣지 않는다). 참고 자료 근거에는 없다.
   */
  listingId?: string | null;
  channel?: "airbnb" | null;
};

export type EquipmentCell = {
  /** null = 미확인. */
  value: EquipmentValue | null;
  origin: EquipmentOrigin | null;
  evidence: EquipmentEvidence | null;
  /** `evidence` 와 같은 값을 말하는 다른 자료들. 없으면 칸이 없다. */
  also?: EquipmentEvidence[];
  /** 지금 값과 다른 값을 말하는 자료(사람이 정한 값은 바꾸지 않고 여기에만 알린다 · 자료끼리 다르면 value = null). */
  conflict: { value: EquipmentValue; evidence: EquipmentEvidence; also?: EquipmentEvidence[] } | null;
  updatedAt: string | null;
};

/** 화면 한 줄 = 실제 객실 하나. 같은 방을 여러 판매 유닛이 나눠 팔면 roomIds 가 여럿이고 값은 늘 같이 바뀐다. */
export type EquipmentRoom = { key: string; label: string; roomIds: string[]; cells: Record<string, EquipmentCell> };
export type EquipmentBuilding = { id: string; name: string; cells: Record<string, EquipmentCell>; rooms: EquipmentRoom[] };

export type EquipmentFailure = {
  ok: false;
  error: "forbidden" | "invalid" | "not_found" | "failed" | "duplicate" | "limit" | "consent_required" | "ai_disabled" | "busy"
    /** 이은 리스팅이 없다(Beds24 에도 없다) · Beds24 를 지금 읽을 수 없다. */
    | "no_listings"
    | "beds24_unavailable";
};

export type EquipmentGridResult =
  | {
      ok: true;
      /** 이 표의 회사 — 실시간 신호를 받을 토픽을 정한다. */
      organizationId: string;
      kinds: EquipmentKind[];
      /** 회사가 숨긴 기본 항목 — 다시 표시할 때 쓴다(표에는 없다). */
      hiddenKinds: EquipmentKind[];
      buildings: EquipmentBuilding[];
      unknownCount: number;
      conflictCount: number;
      /** 값 고치기(write 권한). */
      canEdit: boolean;
      /** 설비 더하기 · 지우기 · 주소 · 파일 넣기 · 다시 채우기(referenceAdd 권한). */
      canManage: boolean;
      /** 마지막 자동 채우기. running 이면 화면이 다시 읽는다. */
      fill: { status: "idle" | "running" | "done" | "failed"; finishedAt: string | null; filled: number; conflicts: number; /** 마지막 실행이 AI 사용 한도에 막혔다. */ capped: boolean };
      /** 회사에 등록된 채널 리스팅(룸 링크) 읽기 진행. 관리 권한이 없거나, 등록된 리스팅도 Beds24 연결도 없으면 null. total 0 = Beds24 에서 가져올 수 있다. */
      listings: EquipmentListingProgress | null;
    }
  | EquipmentFailure;

/** done = 한 번이라도 읽어서 채운 리스팅(다시 읽는 중에도 줄지 않는다) · failed = 읽지 못한 리스팅 · mismatched = 룸 링크와 Beds24 의 객실이 달라 채우지 않은 리스팅 · running = 지금 읽는 중. */
export type EquipmentListingProgress = { total: number; done: number; failed: number; mismatched: number; running: number };

/** value null = 미확인으로 되돌리기(사람 값을 지우고 자료가 말하는 값이 있으면 그 값으로). */
export type EquipmentSetInput = {
  kindKey: string;
  value: EquipmentValue | null;
  targets: Array<{ buildingId: string } | { roomIds: string[] }>;
};
export type EquipmentSimpleResult = { ok: true } | EquipmentFailure;
/** 회사 항목 추가, 또는 숨긴 기본 항목 다시 표시(`restoreKey`). */
export type EquipmentKindInput = { restoreKey: string } | EquipmentNewKind;
export type EquipmentNewKind = { level: EquipmentLevel; name: Record<string, string> };

/** 주소 붙여넣기 하나로 받는다 — 서버가 리스팅 주소와 일반 링크를 가른다. */
export type EquipmentLinkResult =
  | { ok: true; kind: "listing" | "reference" }
  | EquipmentFailure
  | {
      ok: false;
      error:
        | "invalid_url"
        /** 이 주소의 리스팅이 회사의 룸 링크 · Beds24 연결에 없다. */
        | "listing_not_linked"
        /** 룸 링크와 Beds24 가 이 리스팅을 서로 다른 객실에 이어 두었다. */
        | "listing_mismatch"
        /** 참고 자료에 이미 있는 주소. */
        | "link_exists"
        /** 자동으로 읽을 수 없는 채널(부킹닷컴 등) 또는 Beds24 연결 없음 → 화면이 캡처 · PDF 올리기를 안내. */
        | "listing_unreadable"
        | "links_full";
    };

/** 액션 이름(src/actions/knowledge-equipment.ts):
 * getEquipmentGrid(): EquipmentGridResult
 * setEquipment(input: EquipmentSetInput): EquipmentSimpleResult
 * createEquipmentKind(input: EquipmentKindInput): EquipmentSimpleResult
 * deleteEquipmentKind(key: string): EquipmentSimpleResult   — 회사가 더한 설비만
 * addEquipmentLink(input: { url: string }): EquipmentLinkResult
 * runEquipmentFill({ from? }): EquipmentSimpleResult        — sources「자료에서 다시 입력」 · listings「등록된 리스팅에서 입력」(못 읽은 것만 이어서)
 * 파일은 기존 createReferenceUploadUrl → 올리기 → finalizeReferenceUpload 를 그대로 쓴다(읽기가 끝나면 서버가 설비도 채운다).
 */
