/**
 * 채용 사이트 지원서 문서 → Foldy 행으로 옮기는 **순수 변환**.
 *
 * 서버 전용 import 가 없다. 그래야 테스트에서 그대로 부를 수 있다.
 *
 * 원본은 Firebase/Firestore 문서다. 폼 항목은 앞으로도 바뀌므로(이미 구 폼 `applicants` 의 흔적이
 * 남아 있다) 이 변환은 **모르는 값을 만들지 않는다** — 없으면 NULL 이고, 원문은 `raw_payload` 에
 * 통째로 남는다.
 *
 * 도메인 계약: docs/product/30-recruit-workflow.md
 */

export type RecruitSource = "applications" | "applicants";

/** Firestore 문서 한 건. 값의 타입을 신뢰하지 않는다 — 전부 unknown 으로 받아 좁힌다. */
export type RecruitDocument = Record<string, unknown>;

export type NormalizedApplication = {
  source: RecruitSource;
  externalId: string;
  jobExternalId: string | null;
  jobTitle: string | null;
  employmentType: string | null;
  appliedPosition: string | null;
  applicantName: string;
  age: string | null;
  gender: string | null;
  phone: string | null;
  kakaoId: string | null;
  address: string | null;
  commuteTime: string | null;
  uniformSize: string | null;
  nationality: string | null;
  visaType: string | null;
  visaPeriod: string | null;
  workDays: string[];
  daysPerWeek: string | null;
  duration: string | null;
  startDate: string | null;
  hasIndustryExp: string | null;
  industryTasks: string[];
  sourceChannel: string | null;
  motivation: string | null;
  resumeFileName: string | null;
  resumeSourceUrl: string | null;
  appliedAt: string | null;
  rawPayload: RecruitDocument;
};

/**
 * 입력 상한(2026-12-03 채용 점검). 지원서 값은 지원자가 마음대로 넣는다 — 칸마다 길이를 자르고 목록 개수를 줄인다.
 * 자른 값은 화면 · 내보내기에 쓰이고, 원문은 아래 `raw_payload` 상한 안에서 남는다.
 */
export const RECRUIT_FIELD_LIMITS = {
  /** 이름 · 국적 · 비자 같은 짧은 값. */
  short: 200,
  /** 주소 · 근무 내용 같은 중간 값. */
  medium: 1000,
  /** 지원 동기 같은 긴 글. */
  long: 8000,
  phone: 40,
  /** 목록(근무 요일 · 경험 업무) 최대 개수. */
  listItems: 30,
  /** 문서 id · 공고 id. 넘으면 거부한다(자르면 다른 문서와 겹칠 수 있다). */
  id: 200,
  url: 2048,
} as const;

/**
 * `raw_payload` 최대 크기(바이트). DB 제약 `job_applications_raw_payload_size`
 * (`octet_length(raw_payload::text) <= 65536`)와 같은 값 · **같은 재는 법**(`jsonbTextBytes`)이다.
 */
export const RECRUIT_RAW_PAYLOAD_MAX_BYTES = 65_536;

const utf8 = new TextEncoder();

/** 지수 꼴 숫자(`1e+21` · `1.5e-7`)를 Postgres numeric 이 찍는 보통 꼴(`1000…` · `0.00000015`)의 길이로. */
function plainNumberLength(text: string): number {
  const match = /^(-?)(\d+)(?:\.(\d+))?e([+-]?\d+)$/i.exec(text);
  if (!match) return text.length;
  const [, sign, intPart, fracPart = "", expText] = match;
  const digits = (intPart + fracPart).replace(/^0+(?=\d)/, "");
  const point = intPart.replace(/^0+(?=\d)/, "").length + Number(expText);
  let body: number;
  if (point <= 0) body = 2 + -point + digits.length; // 0.000ddd
  else if (point >= digits.length) body = point; // ddd000
  else body = digits.length + 1; // dd.d
  return sign.length + body;
}

function measureJsonb(value: unknown): number {
  if (value === null) return 4;
  if (typeof value === "boolean") return value ? 4 : 5;
  if (typeof value === "number") return plainNumberLength(JSON.stringify(value));
  if (typeof value === "string") return utf8.encode(JSON.stringify(value)).length;
  if (Array.isArray(value)) {
    if (value.length === 0) return 2;
    let total = 2 + 2 * (value.length - 1); // [] + ", "
    for (const item of value) total += measureJsonb(item);
    return total;
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0) return 2;
  let total = 2 + 2 * (entries.length - 1); // {} + ", "
  for (const [key, item] of entries) total += utf8.encode(JSON.stringify(key)).length + 2 + measureJsonb(item); // ": "
  return total;
}

/**
 * DB 가 재는 것과 같은 크기 — `octet_length(값::jsonb::text)`. jsonb 글자 꼴은 `JSON.stringify` 와 달리
 * 「": "」 · 「, 」 띄어쓰기가 들어가고 지수 숫자를 풀어 쓴다. `JSON.stringify` 로 재면 앱은 통과시킨 원문을
 * DB 가 거부해 받기가 실패했다(2026-12-03 독립 검사). 직렬화할 수 없으면 던진다.
 */
export function jsonbTextBytes(value: unknown): number {
  const text = JSON.stringify(value);
  if (text === undefined) throw new TypeError("unserializable");
  return measureJsonb(JSON.parse(text));
}

/**
 * Postgres 가 받지 못하는 글자 — NUL(`\u0000`, text · jsonb 모두 거부)과 짝 없는 서러게이트(jsonb 가 `\ud800` 류를 거부,
 * text 칸도 UTF-8 로 못 바꿈). 하나라도 있으면 그 문서는 매 동기화마다 넣기가 실패해 영영 못 들어왔다(2026-12-03 재검사).
 */
const UNSTORABLE_CHARS = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

export function stripUnstorableChars(value: string): string {
  return value.replace(UNSTORABLE_CHARS, "");
}

/** 문서 안 모든 문자열(키 포함)에서 저장 못 하는 글자를 뺀다. 숫자 · 참거짓 · null 은 그대로. */
export function sanitizeRecruitValue(value: unknown): unknown {
  if (typeof value === "string") return stripUnstorableChars(value);
  if (Array.isArray(value)) return value.map(sanitizeRecruitValue);
  if (value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value)) out[stripUnstorableChars(key)] = sanitizeRecruitValue(inner);
    return out;
  }
  return value;
}

function capped(value: string | null, max: number): string | null {
  if (value === null) return null;
  // 자른 자리에서 이모지(서러게이트 쌍)가 반으로 갈리면 짝 없는 글자가 남는다 — 그것도 뺀다.
  return value.length > max ? stripUnstorableChars(value.slice(0, max)) : value;
}

/** 원문이 상한을 넘으면 통째로 싣지 않고 잘림 표시만 남긴다(값은 이미 칸별로 옮겨졌다). */
function cappedRawPayload(doc: RecruitDocument): RecruitDocument {
  let size: number;
  try {
    size = jsonbTextBytes(doc);
  } catch {
    return { _truncated: true, _reason: "unserializable" };
  }
  if (size <= RECRUIT_RAW_PAYLOAD_MAX_BYTES) return doc;
  return { _truncated: true, _originalBytes: size, _keys: Object.keys(doc).slice(0, 100).map((key) => key.slice(0, 100)) };
}

function text(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  // 폼이 나이를 문자열로 받지만 관리자 화면에서 숫자로 저장된 문서가 섞일 수 있다.
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  return null;
}

function textArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    // 구 폼은 같은 항목을 콤마 문자열로 보냈을 수 있다.
    const single = text(value);
    return single ? single.split(",").map((v) => v.trim()).filter(Boolean) : [];
  }
  return value.map(text).filter((v): v is string => v !== null);
}

function cappedList(value: unknown): string[] {
  return textArray(value)
    .slice(0, RECRUIT_FIELD_LIMITS.listItems)
    .map((v) => (v.length > RECRUIT_FIELD_LIMITS.short ? v.slice(0, RECRUIT_FIELD_LIMITS.short) : v));
}

/**
 * Firestore Timestamp 는 전송 형태가 여러 가지다. Cloud Functions 가 `toDate().toISOString()` 로
 * 보내면 문자열, 그대로 직렬화하면 `{_seconds, _nanoseconds}` 또는 `{seconds, nanoseconds}` 다.
 * 셋 다 받는다. 판독 불가면 **지금 시각으로 대체하지 않고** null 을 돌려준다 — 접수 시각을
 * 지어내면 목록 정렬이 조용히 틀어진다.
 */
export function toIsoTimestamp(value: unknown): string | null {
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    // 초 단위와 밀리초 단위를 구분한다(10^12 미만이면 초로 본다 = 2001년 이전 ms 값은 없다).
    const ms = value < 1e12 ? value * 1000 : value;
    return new Date(ms).toISOString();
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const seconds = record._seconds ?? record.seconds;
    if (typeof seconds === "number" && Number.isFinite(seconds)) {
      return new Date(seconds * 1000).toISOString();
    }
  }
  return null;
}

/**
 * 첨부 URL 에서 원래 파일명을 되살린다.
 *
 * 현재 폼은 `resumeFileName` 을 함께 저장하지만 **구 폼은 저장하지 않았다** — 백필한 89건 중
 * 대부분이 파일명 없이 들어왔다. 업로드 경로가 `resumes/{timestamp}_{원본파일명}` 이라 URL 에서
 * 되살릴 수 있다. 화면에 「resume」 대신 「간단이력서-홍길동.xlsx」 가 뜨는 차이다.
 */
export function fileNameFromStorageUrl(url: string | null): string | null {
  if (!url) return null;
  const match = /\/o\/([^?]+)/.exec(url);
  if (!match) return null;
  let object: string;
  try {
    object = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  const base = object.split("/").pop() ?? "";
  // `{timestamp}_` 접두사는 업로드가 붙인 것이라 떼어낸다.
  const stripped = base.replace(/^\d{10,}_/, "").trim();
  return stripped.length > 0 ? stripped : null;
}

/**
 * 지원자 이름. 채용 사이트 폼은 `name` 을 필수로 받지만, 구 폼 문서나 손상된 문서가 섞일 수 있다.
 * 이름이 없으면 행을 만들 수 없다(NOT NULL) — 호출부가 이 null 을 보고 거부한다.
 */
function applicantName(doc: RecruitDocument): string | null {
  return text(doc.name) ?? text(doc.applicant_name) ?? text(doc.applicantName);
}

export function normalizeApplication(args: {
  source: RecruitSource;
  externalId: string;
  document: RecruitDocument;
}): NormalizedApplication | null {
  // 저장 못 하는 글자는 크기 재기 · 칸 옮기기 · 원문 저장 **전에** 뺀다(원문 raw_payload 도 같은 값).
  const doc = sanitizeRecruitValue(args.document) as RecruitDocument;
  const L = RECRUIT_FIELD_LIMITS;
  const name = capped(applicantName(doc), L.short);
  // 구 폼은 `resume_url`, 현재 폼은 `resumeUrl`. 너무 긴 주소는 버린다(잘린 주소는 쓸모가 없다).
  const rawResumeUrl = text(doc.resumeUrl) ?? text(doc.resume_url);
  const resumeUrl = rawResumeUrl && rawResumeUrl.length <= L.url ? rawResumeUrl : null;
  const externalId = stripUnstorableChars(args.externalId).trim();
  if (!name || !externalId || externalId.length > L.id) return null;
  const short = (value: unknown) => capped(text(value), L.short);
  const medium = (value: unknown) => capped(text(value), L.medium);

  return {
    source: args.source,
    externalId,
    jobExternalId: short(doc.job_id),
    jobTitle: short(doc.job_title),
    employmentType: short(doc.employment_type),
    appliedPosition: short(doc.applied_position),
    applicantName: name,
    age: short(doc.age),
    gender: short(doc.gender),
    phone: capped(text(doc.phone), L.phone),
    kakaoId: short(doc.kakao_id),
    address: medium(doc.address),
    commuteTime: short(doc.commute_time),
    uniformSize: short(doc.uniform_size),
    nationality: short(doc.nationality),
    visaType: short(doc.visa_type),
    visaPeriod: short(doc.visa_period),
    workDays: cappedList(doc.days),
    daysPerWeek: short(doc.days_per_week),
    duration: short(doc.duration),
    startDate: short(doc.start_date),
    hasIndustryExp: short(doc.has_industry_exp),
    industryTasks: cappedList(doc.industry_tasks),
    // 폼의 `source`(지원 경로)다. 컬렉션 이름을 담는 `source` 컬럼과 다르다.
    sourceChannel: short(doc.source),
    motivation: capped(text(doc.motivation), L.long),
    resumeSourceUrl: resumeUrl,
    resumeFileName: capped(
      text(doc.resumeFileName) ?? text(doc.resume_file_name) ?? fileNameFromStorageUrl(resumeUrl),
      L.short,
    ),
    appliedAt: toIsoTimestamp(doc.createdAt) ?? toIsoTimestamp(doc.appliedAt),
    rawPayload: cappedRawPayload(doc),
  };
}
