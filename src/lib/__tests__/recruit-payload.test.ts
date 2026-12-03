import { describe, expect, it } from "vitest";

import {
  fileNameFromStorageUrl,
  jsonbTextBytes,
  normalizeApplication,
  RECRUIT_FIELD_LIMITS,
  RECRUIT_RAW_PAYLOAD_MAX_BYTES,
  stripUnstorableChars,
  toIsoTimestamp,
} from "@/lib/recruit/payload";

// 채용 사이트(haru-recruit) 실제 지원서 문서의 모양. ApplicationPage 의 제출 객체를 그대로 옮겼다.
const REAL_DOC = {
  job_id: "cleaning-staff",
  job_title: "객실 청소 스태프",
  employment_type: "아르바이트",
  applied_position: "",
  name: "김하루",
  age: "27",
  gender: "여성",
  phone: "090-1234-5678",
  kakao_id: "haru_k",
  address: "도쿄도 신주쿠구",
  commute_time: "30분",
  uniform_size: "M",
  nationality: "대한민국",
  visa_type: "워킹홀리데이",
  visa_period: "2027-03",
  days: ["월", "수", "금"],
  days_per_week: "3일",
  duration: "6개월 이상",
  start_date: "즉시",
  has_industry_exp: "예",
  industry_tasks: ["객실 청소", "베딩"],
  source: "인스타그램",
  motivation: "숙박업에서 일해보고 싶습니다.",
  resumeUrl: "https://firebasestorage.googleapis.com/v0/b/haru-recruit/o/resumes%2F1_a.pdf?token=x",
  resumeFileName: "이력서.pdf",
  createdAt: { _seconds: 1_757_000_000, _nanoseconds: 0 },
  status: "대기 중",
};

describe("normalizeApplication", () => {
  it("실제 지원서 문서를 그대로 옮긴다", () => {
    const result = normalizeApplication({
      source: "applications",
      externalId: "doc-1",
      document: REAL_DOC,
    });

    expect(result).not.toBeNull();
    expect(result!.applicantName).toBe("김하루");
    expect(result!.workDays).toEqual(["월", "수", "금"]);
    expect(result!.industryTasks).toEqual(["객실 청소", "베딩"]);
    expect(result!.resumeFileName).toBe("이력서.pdf");
    expect(result!.appliedAt).toBe(new Date(1_757_000_000_000).toISOString());
  });

  it("폼의 `source`(지원 경로)를 컬렉션 이름과 섞지 않는다", () => {
    // `source` 컬럼은 컬렉션 이름, `source_channel` 은 지원자가 고른 유입 경로다. 둘을 바꿔 담으면
    // 「인스타그램」이 컬렉션 이름 자리에 들어가 CHECK 제약에 걸린다.
    const result = normalizeApplication({
      source: "applications",
      externalId: "doc-1",
      document: REAL_DOC,
    })!;
    expect(result.source).toBe("applications");
    expect(result.sourceChannel).toBe("인스타그램");
  });

  it("이름이 없으면 행을 만들지 않는다", () => {
    // applicant_name 은 NOT NULL 이다. 여기서 걸러야 수신 경로가 DB 에러로 500 을 내지 않는다.
    expect(
      normalizeApplication({ source: "applications", externalId: "d", document: { phone: "090" } }),
    ).toBeNull();
    expect(
      normalizeApplication({ source: "applications", externalId: "d", document: { name: "   " } }),
    ).toBeNull();
  });

  it("문서 ID 가 비면 거부한다", () => {
    expect(
      normalizeApplication({ source: "applications", externalId: "  ", document: REAL_DOC }),
    ).toBeNull();
  });

  it("빈 문자열은 NULL 로, 숫자 나이는 문자열로 받는다", () => {
    const result = normalizeApplication({
      source: "applications",
      externalId: "doc-2",
      document: { name: "홍길동", applied_position: "", age: 31 },
    })!;
    expect(result.appliedPosition).toBeNull();
    expect(result.age).toBe("31");
  });

  it("구 폼(applicants)의 다른 필드명도 읽는다", () => {
    // 레거시 컬렉션은 resume_url / appliedAt 을 쓴다.
    const result = normalizeApplication({
      source: "applicants",
      externalId: "old-1",
      document: {
        name: "이전지원자",
        resume_url: "https://example.com/old.pdf",
        appliedAt: "2026-01-02T03:04:05.000Z",
        days: "월, 화",
      },
    })!;
    expect(result.source).toBe("applicants");
    expect(result.resumeSourceUrl).toBe("https://example.com/old.pdf");
    expect(result.appliedAt).toBe("2026-01-02T03:04:05.000Z");
    // 콤마 문자열도 배열로 편다 — text[] 컬럼이라 문자열이 그대로 들어가면 안 된다.
    expect(result.workDays).toEqual(["월", "화"]);
  });

  it("원문을 통째로 보관한다", () => {
    const result = normalizeApplication({
      source: "applications",
      externalId: "doc-1",
      document: REAL_DOC,
    })!;
    expect(result.rawPayload).toEqual(REAL_DOC);
  });
});

describe("toIsoTimestamp", () => {
  it("Firestore Timestamp 의 세 가지 전송 형태를 모두 받는다", () => {
    const expected = new Date(1_757_000_000_000).toISOString();
    expect(toIsoTimestamp({ _seconds: 1_757_000_000, _nanoseconds: 0 })).toBe(expected);
    expect(toIsoTimestamp({ seconds: 1_757_000_000, nanoseconds: 0 })).toBe(expected);
    expect(toIsoTimestamp(expected)).toBe(expected);
  });

  it("초 단위와 밀리초 단위를 구분한다", () => {
    expect(toIsoTimestamp(1_757_000_000)).toBe(new Date(1_757_000_000_000).toISOString());
    expect(toIsoTimestamp(1_757_000_000_000)).toBe(new Date(1_757_000_000_000).toISOString());
  });

  it("판독 불가면 지금 시각으로 대체하지 않고 null 이다", () => {
    // 접수 시각을 지어내면 목록 정렬이 조용히 틀어진다.
    expect(toIsoTimestamp(undefined)).toBeNull();
    expect(toIsoTimestamp("어제")).toBeNull();
    expect(toIsoTimestamp({})).toBeNull();
  });
});

describe("fileNameFromStorageUrl", () => {
  it("첨부 URL 에서 원래 파일명을 되살린다", () => {
    // 구 폼은 resumeFileName 을 저장하지 않았다. 업로드 경로에서 되살린다.
    const url =
      "https://firebasestorage.googleapis.com/v0/b/haru-recruit.firebasestorage.app/o/" +
      "resumes%2F1771454517895_%EA%B0%84%EB%8B%A8%EC%9D%B4%EB%A0%A5%EC%84%9C.xlsx?alt=media&token=x";
    expect(fileNameFromStorageUrl(url)).toBe("간단이력서.xlsx");
  });

  it("파일명이 없는 문서는 URL 에서 채운다", () => {
    const url = "https://firebasestorage.googleapis.com/v0/b/b/o/resumes%2F1785742174839_resume.pdf?alt=media";
    const result = normalizeApplication({
      source: "applicants",
      externalId: "old-2",
      document: { name: "홍길동", resume_url: url },
    })!;
    expect(result.resumeFileName).toBe("resume.pdf");
  });

  it("문서에 파일명이 있으면 그쪽을 우선한다", () => {
    const result = normalizeApplication({
      source: "applications",
      externalId: "d",
      document: { name: "홍길동", resumeUrl: "https://x/o/resumes%2F1_a.pdf", resumeFileName: "내이력서.pdf" },
    })!;
    expect(result.resumeFileName).toBe("내이력서.pdf");
  });

  it("URL 이 없으면 null", () => {
    expect(fileNameFromStorageUrl(null)).toBeNull();
    expect(fileNameFromStorageUrl("https://example.com/nope")).toBeNull();
  });
});

// 2026-12-03 채용 점검 — 입력 상한. 지원자가 마음대로 넣는 값이라 칸마다 길이를 자르고, 원문은 64KB 를 넘기지 않는다.
describe("normalizeApplication — 입력 상한", () => {
  it("칸 길이를 자른다", () => {
    const out = normalizeApplication({
      source: "applications",
      externalId: "doc-1",
      document: { name: "가".repeat(500), motivation: "a".repeat(20_000), phone: "1".repeat(200), days: Array(100).fill("월") },
    });
    expect(out).not.toBeNull();
    expect(out!.applicantName.length).toBeLessThanOrEqual(RECRUIT_FIELD_LIMITS.short);
    expect(out!.motivation!.length).toBeLessThanOrEqual(RECRUIT_FIELD_LIMITS.long);
    expect(out!.phone!.length).toBeLessThanOrEqual(RECRUIT_FIELD_LIMITS.phone);
    expect(out!.workDays.length).toBeLessThanOrEqual(RECRUIT_FIELD_LIMITS.listItems);
  });
  it("문서 id 가 너무 길면 거부", () => {
    expect(normalizeApplication({ source: "applications", externalId: "x".repeat(300), document: { name: "a" } })).toBeNull();
  });
  it("원문이 64KB 를 넘으면 잘린 표시로 바꾼다", () => {
    const out = normalizeApplication({
      source: "applications",
      externalId: "doc-2",
      document: { name: "a", blob: "z".repeat(100_000) },
    });
    expect(jsonbTextBytes(out!.rawPayload)).toBeLessThanOrEqual(RECRUIT_RAW_PAYLOAD_MAX_BYTES);
    expect(out!.rawPayload).toMatchObject({ _truncated: true });
  });
  it("크기는 DB(jsonb 글자 꼴)와 같은 방식으로 잰다 — 띄어쓰기 · 지수 숫자 포함", () => {
    expect(jsonbTextBytes({ a: 1, b: [1, 2] })).toBe('{"a": 1, "b": [1, 2]}'.length);
    expect(jsonbTextBytes([])).toBe(2);
    expect(jsonbTextBytes({ k: "가" })).toBe(new TextEncoder().encode('{"k": "가"}').length);
    expect(jsonbTextBytes({ n: 1e21 })).toBe('{"n": 1000000000000000000000}'.length);
    expect(jsonbTextBytes({ n: 1.5e-7 })).toBe('{"n": 0.00000015}'.length);
    expect(jsonbTextBytes({ s: 'q"\n' })).toBe('{"s": "q\\"\\n"}'.length);
  });
  it("JSON.stringify 로는 64KB 아래지만 jsonb 글자 꼴로 넘는 원문도 잘린 표시로 바꾼다(DB 거부로 받기 실패하지 않게)", () => {
    const document = { name: "a", list: Array(25_000).fill(0) };
    expect(new TextEncoder().encode(JSON.stringify(document)).length).toBeLessThan(RECRUIT_RAW_PAYLOAD_MAX_BYTES);
    expect(jsonbTextBytes(document)).toBeGreaterThan(RECRUIT_RAW_PAYLOAD_MAX_BYTES);
    const out = normalizeApplication({ source: "applications", externalId: "doc-3", document });
    expect(out!.rawPayload).toMatchObject({ _truncated: true });
    expect(jsonbTextBytes(out!.rawPayload)).toBeLessThanOrEqual(RECRUIT_RAW_PAYLOAD_MAX_BYTES);
  });
  it("작은 원문은 그대로", () => {
    const doc = { name: "a", phone: "090-1234-5678" };
    expect(normalizeApplication({ source: "applications", externalId: "d", document: doc })!.rawPayload).toEqual(doc);
  });
});

describe("저장 못 하는 글자(NUL · 짝 없는 서러게이트)", () => {
  it("칸 값 · 원문(키 포함)에서 모두 뺀다 — 짝 맞는 이모지는 그대로", () => {
    const result = normalizeApplication({
      source: "applications",
      externalId: "doc\u0000-1",
      document: {
        ...REAL_DOC,
        name: "김\u0000하루",
        motivation: "깨진 \ud83d 글자 \udc00 끝 😀",
        days: ["월\u0000", "\ud800수"],
        "이상한\u0000키": { deep: ["x\udfffy"] },
      },
    });
    expect(result).not.toBeNull();
    expect(result!.externalId).toBe("doc-1");
    expect(result!.applicantName).toBe("김하루");
    expect(result!.motivation).toBe("깨진  글자  끝 😀");
    expect(result!.workDays).toEqual(["월", "수"]);
    const raw = JSON.stringify(result!.rawPayload);
    expect(raw).not.toMatch(/\\u0000|\\ud[89ab][0-9a-f]{2}(?!\\ud[c-f])|\\ud[c-f][0-9a-f]{2}/i);
    expect(result!.rawPayload).toHaveProperty("이상한키", { deep: ["xy"] });
    expect(result!.rawPayload.name).toBe("김하루");
  });

  it("자른 자리에서 이모지가 반으로 갈려도 짝 없는 글자를 남기지 않는다", () => {
    const max = RECRUIT_FIELD_LIMITS.long;
    const result = normalizeApplication({
      source: "applications",
      externalId: "doc-2",
      document: { ...REAL_DOC, motivation: `${"a".repeat(max - 1)}😀뒤` },
    });
    expect(result!.motivation).toBe("a".repeat(max - 1));
    expect(stripUnstorableChars("a\ud83d")).toBe("a");
  });
});
