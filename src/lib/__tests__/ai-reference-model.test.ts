import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import {
  REFERENCE_DEFAULTS,
  REFERENCE_RULES,
  checkFilePages,
  checkFileUpload,
  checkLinkAdd,
  chunkPages,
  countReferenceUsage,
  dailyRefreshWindow,
  dueForDailyRefresh,
  effectiveStatus,
  estimatePages,
  frequentCandidateRef,
  frequentReferencePassages,
  isReferenceFileMime,
  nextSourceState,
  normalizeTitle,
  planReferenceDailyAttempt,
  referenceLimits,
  safeStorageName,
  sourceContentHash,
  usableAsEvidence,
  zonedDate,
} from "@/lib/ai/reference-model";
import { decodeText, extractReferenceText, htmlToText, magicMatches } from "@/lib/ai/reference-extract";
import type { DocumentReader } from "@/lib/ai/providers/document-reader";

vi.mock("server-only", () => ({}));

const LIMITS = referenceLimits(null);
const EMPTY = { files: 0, pages: 0, bytes: 0, links: 0 };
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

describe("한도", () => {
  it("설정 줄이 없으면 기본값, 이상한 값은 잘라 낸다", () => {
    expect(LIMITS).toEqual(REFERENCE_DEFAULTS);
    const odd = referenceLimits({
      reference_max_files: -3,
      reference_max_pages: 10,
      reference_max_bytes: 100,
      reference_file_max_pages: 9999,
      reference_file_max_bytes: 999_999_999,
    } as Parameters<typeof referenceLimits>[0]);
    expect(odd.maxFiles).toBeGreaterThanOrEqual(0);
    expect(odd.fileMaxBytes).toBeLessThanOrEqual(20_971_520);
  });

  it("파일 올리기 — 파일 크기 · 개수 · 합계 바이트", () => {
    expect(checkFileUpload({ usage: EMPTY, limits: LIMITS, bytes: 1000 })).toBeNull();
    expect(checkFileUpload({ usage: EMPTY, limits: LIMITS, bytes: LIMITS.fileMaxBytes + 1 })).toBe("file_too_large");
    expect(checkFileUpload({ usage: { ...EMPTY, files: LIMITS.maxFiles }, limits: LIMITS, bytes: 1 })).toBe("files_full");
    expect(checkFileUpload({ usage: { ...EMPTY, bytes: LIMITS.maxBytes - 10 }, limits: LIMITS, bytes: 11 })).toBe("bytes_full");
  });

  it("쪽 수 — 파일당 · 회사 합계", () => {
    expect(checkFilePages({ usage: EMPTY, limits: LIMITS, pages: 50 })).toBeNull();
    expect(checkFilePages({ usage: EMPTY, limits: LIMITS, pages: 51 })).toBe("file_too_many_pages");
    expect(checkFilePages({ usage: { ...EMPTY, pages: 480 }, limits: LIMITS, pages: 21 })).toBe("pages_full");
  });

  it("링크 수 가드", () => {
    expect(checkLinkAdd({ ...EMPTY, links: 99 }, { maxLinks: 100 })).toBeNull();
    expect(checkLinkAdd({ ...EMPTY, links: 100 }, { maxLinks: 100 })).toBe("links_full");
    expect(checkLinkAdd({ ...EMPTY, links: 2 }, { maxLinks: 3 })).toBeNull();
    expect(checkLinkAdd({ ...EMPTY, links: 3 }, { maxLinks: 3 })).toBe("links_full");
    expect(referenceLimits({ reference_max_links: 7 }).maxLinks).toBe(7);
    expect(referenceLimits(null).maxLinks).toBe(100);
  });

  it("허용 형식은 5가지(.doc 옛 형식 없음)", () => {
    expect(isReferenceFileMime("application/pdf")).toBe(true);
    expect(isReferenceFileMime(DOCX)).toBe(true);
    expect(isReferenceFileMime("application/msword")).toBe(false);
    expect(isReferenceFileMime("text/html")).toBe(false);
  });
});

describe("저장 이름 · 제목", () => {
  const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
  it.each([
    ["숙소 안내(최종).pdf", "application/pdf"],
    ["../../etc/passwd", "text/plain"],
    [".hidden.png", "image/png"],
    ["a".repeat(400) + ".docx", DOCX],
    ["", "image/jpeg"],
  ] as const)("%s → 버킷 이름 규칙에 맞고 확장자는 형식에서", (name, mime) => {
    const safe = safeStorageName(name, mime);
    expect(safe).toMatch(NAME_RE);
    expect(safe.length).toBeLessThanOrEqual(160);
    expect(safe).not.toContain("/");
    expect(safe.endsWith({ "application/pdf": ".pdf", "text/plain": ".txt", "image/png": ".png", [DOCX]: ".docx", "image/jpeg": ".jpg" }[mime])).toBe(true);
  });

  it("제목은 공백 정리 · 200자", () => {
    expect(normalizeTitle("  가  나 \n")).toBe("가 나");
    expect(normalizeTitle("   ")).toBeNull();
    expect(normalizeTitle(3)).toBeNull();
    expect(Array.from(normalizeTitle("あ".repeat(300)) ?? "").length).toBe(200);
  });

  it("글 길이로 쪽 수 추정", () => {
    expect(estimatePages("a")).toBe(1);
    expect(estimatePages("a".repeat(REFERENCE_RULES.charsPerPage * 2 + 1))).toBe(3);
  });
});

describe("대목 나누기", () => {
  it("빈 쪽은 버리고, 대목은 상한을 넘지 않으며 쪽 번호를 지닌다", () => {
    const long = Array.from({ length: 30 }, (_, i) => `문단 ${i} ` + "가".repeat(150)).join("\n\n");
    const chunks = chunkPages([
      { page: 1, text: long },
      { page: 2, text: "   " },
      { page: 3, text: "짧은 쪽" },
    ]);
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.every((chunk) => chunk.text.length <= 1200)).toBe(true);
    expect(chunks.map((chunk) => chunk.ord)).toEqual(chunks.map((_, i) => i));
    expect(chunks.at(-1)).toMatchObject({ page: 3, text: "짧은 쪽" });
    expect(chunks.some((chunk) => chunk.page === 2)).toBe(false);
  });

  it("아주 긴 한 문단도 상한 안으로 자른다", () => {
    const chunks = chunkPages([{ page: null, text: "x".repeat(5000) }]);
    expect(chunks.every((chunk) => chunk.text.length <= 1200)).toBe(true);
    expect(chunks.length).toBeGreaterThanOrEqual(5);
  });

  it("내용 해시는 대목이 같으면 같고, 하나라도 바뀌면 다르다", () => {
    const a = chunkPages([{ page: 1, text: "A\n\nB" }]);
    const b = chunkPages([{ page: 1, text: "A\n\nB" }]);
    const c = chunkPages([{ page: 1, text: "A\n\nC" }]);
    expect(sourceContentHash(a)).toBe(sourceContentHash(b));
    expect(sourceContentHash(a)).not.toBe(sourceContentHash(c));
    expect(sourceContentHash(a)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("상태(결정 16 — 실패해도 마지막 내용 유지, 7일 넘으면 근거에서 뺌)", () => {
  const t0 = new Date("2026-12-01T00:00:00Z");
  const day = 86_400_000;

  it("성공 → active, 실패 기록 지움", () => {
    const next = nextSourceState({ status: "warning", last_ok_at: "2026-11-01T00:00:00Z", fail_since: "2026-11-30T00:00:00Z" }, { ok: true }, t0);
    expect(next).toMatchObject({ status: "active", fail_since: null, last_error_key: null, last_ok_at: t0.toISOString() });
  });

  it("한 번도 못 읽었으면 failed", () => {
    expect(nextSourceState({ status: "processing", last_ok_at: null, fail_since: null }, { ok: false, errorKey: "http_404" }, t0)).toMatchObject({
      status: "failed",
      fail_since: t0.toISOString(),
      last_error_key: "http_404",
    });
  });

  it("읽은 적 있으면 warning — 처음 실패 시각은 유지, 7일 지나면 stale", () => {
    const prev = { status: "active" as const, last_ok_at: "2026-11-20T00:00:00Z", fail_since: null };
    const first = nextSourceState(prev, { ok: false, errorKey: "timeout" }, t0);
    expect(first).toMatchObject({ status: "warning", fail_since: t0.toISOString(), last_ok_at: prev.last_ok_at });
    const later = nextSourceState({ ...prev, status: "warning", fail_since: first.fail_since }, { ok: false, errorKey: "timeout" }, new Date(t0.getTime() + 8 * day));
    expect(later).toMatchObject({ status: "stale", fail_since: t0.toISOString() });
  });

  it("보이는 상태 · 근거 사용", () => {
    const warning = { status: "warning" as const, last_ok_at: "2026-11-20T00:00:00Z", fail_since: t0.toISOString() };
    expect(effectiveStatus(warning, new Date(t0.getTime() + day))).toBe("warning");
    expect(usableAsEvidence(warning, new Date(t0.getTime() + day))).toBe(true);
    expect(effectiveStatus(warning, new Date(t0.getTime() + 8 * day))).toBe("stale");
    expect(usableAsEvidence(warning, new Date(t0.getTime() + 8 * day))).toBe(false);
    expect(usableAsEvidence({ status: "failed", last_ok_at: null, fail_since: t0.toISOString() }, t0)).toBe(false);
  });

  it("7일 경계는 SQL 과 같다 — 정확히 7일이면 못 씀(stale), 1ms 전은 warning", () => {
    const warning = { status: "warning" as const, last_ok_at: "2026-11-20T00:00:00Z", fail_since: t0.toISOString() };
    const exactly = new Date(t0.getTime() + 7 * day);
    const justBefore = new Date(t0.getTime() + 7 * day - 1);
    expect(effectiveStatus(warning, exactly)).toBe("stale");
    expect(usableAsEvidence(warning, exactly)).toBe(false);
    expect(effectiveStatus(warning, justBefore)).toBe("warning");
    expect(usableAsEvidence(warning, justBefore)).toBe(true);
    expect(nextSourceState(warning, { ok: false, errorKey: "timeout" }, exactly).status).toBe("stale");
  });
});

describe("매일 06:00(회사 시간대)", () => {
  const link = { kind: "link" as const, refresh_mode: "daily" as const, last_tried_at: null as string | null, last_error_key: null as string | null };

  it("회사 시간대의 날짜 · 06:00 문", () => {
    // 도쿄 05:59 / 06:00, 뉴욕은 전날 저녁.
    expect(dailyRefreshWindow("Asia/Tokyo", new Date("2026-12-15T20:59:00Z"))).toEqual({ open: false, runDate: "2026-12-16" });
    expect(dailyRefreshWindow("Asia/Tokyo", new Date("2026-12-15T21:00:00Z"))).toEqual({ open: true, runDate: "2026-12-16" });
    expect(zonedDate("America/New_York", new Date("2026-12-16T03:00:00Z"))).toBe("2026-12-15");
  });

  it("오늘 06:00 뒤에 한 번 시도했으면 다시 안 읽는다 — 다시 할 만한 실패면 예외", () => {
    const now = new Date("2026-12-16T01:00:00Z"); // 도쿄 10:00
    expect(dueForDailyRefresh(link, "Asia/Tokyo", now)).toBe(true);
    expect(dueForDailyRefresh({ ...link, last_tried_at: "2026-12-15T22:00:00Z" }, "Asia/Tokyo", now)).toBe(false);
    expect(dueForDailyRefresh({ ...link, last_tried_at: "2026-12-15T20:00:00Z" }, "Asia/Tokyo", now)).toBe(true);
    expect(dueForDailyRefresh({ ...link, last_tried_at: "2026-12-15T22:00:00Z", last_error_key: "embed_unavailable" }, "Asia/Tokyo", now)).toBe(true);
    expect(dueForDailyRefresh({ ...link, last_tried_at: "2026-12-15T22:00:00Z", last_error_key: "http_404" }, "Asia/Tokyo", now)).toBe(false);
    expect(dueForDailyRefresh({ ...link, refresh_mode: "manual" }, "Asia/Tokyo", now)).toBe(false);
    expect(dueForDailyRefresh({ ...link, kind: "file" }, "Asia/Tokyo", now)).toBe(false);
    expect(dueForDailyRefresh(link, "Asia/Tokyo", new Date("2026-12-15T20:00:00Z"))).toBe(false);
  });

  it("하루 시도 계획 — 다시 할 만한 실패만 30분 뒤 · 최대 3번", () => {
    const now = new Date("2026-12-16T02:00:00Z");
    const ago = (m: number) => new Date(now.getTime() - m * 60_000).toISOString();
    const row = (attempt: number, error_code: string | null, at: string, status = "failed") => ({ attempt, status, error_code, finished_at: at, updated_at: at });
    expect(planReferenceDailyAttempt([], now)).toEqual({ ok: true, attempt: 1 });
    expect(planReferenceDailyAttempt([row(1, "embed_unavailable", ago(31))], now)).toEqual({ ok: true, attempt: 2 });
    expect(planReferenceDailyAttempt([row(1, "embed_unavailable", ago(10))], now)).toEqual({ ok: false });
    expect(planReferenceDailyAttempt([row(1, null, ago(60), "done")], now)).toEqual({ ok: false });
    expect(planReferenceDailyAttempt([row(1, "stale", ago(90)), row(2, "stale", ago(60)), row(3, "stale", ago(40))], now)).toEqual({ ok: false });
  });
});

describe("30일 3번(E2-c 용 순수 함수)", () => {
  const now = new Date("2026-12-16T00:00:00Z");
  it("같은 실행 안 중복은 한 번, 30일 밖은 빼고, 3번 초과만", () => {
    const runs = [
      { id: "r1", created_at: "2026-12-10T00:00:00Z", reference_chunk_hashes: ["h1", "h1", "h2"] },
      { id: "r2", created_at: "2026-12-11T00:00:00Z", reference_chunk_hashes: ["h1"] },
      { id: "r3", created_at: "2026-12-12T00:00:00Z", reference_chunk_hashes: ["h1"] },
      { id: "r4", created_at: "2026-12-13T00:00:00Z", reference_chunk_hashes: ["h1", "h2"] },
      { id: "r0", created_at: "2026-10-01T00:00:00Z", reference_chunk_hashes: ["h2", "h2"] },
    ];
    const counts = countReferenceUsage(runs, now);
    expect(counts.find((c) => c.contentHash === "h1")?.uses).toBe(4);
    expect(counts.find((c) => c.contentHash === "h2")?.uses).toBe(2);
    expect(frequentReferencePassages(counts).map((c) => c.contentHash)).toEqual(["h1"]);
    expect(frequentCandidateRef("h1")).toBe("ref:h1");
  });
});

// ── 꺼내기 ────────────────────────────────────────────────────────────────────

const enc = new TextEncoder();
const neverRead: DocumentReader = async () => {
  throw new Error("reader should not be called");
};

/** 글자 층이 있는 최소 PDF(쪽마다 한 줄). 빈 줄이면 글자 층 없음(스캔)처럼 보인다. */
function makePdf(pageTexts: string[]): Uint8Array {
  const objects: string[] = [];
  const pageIds = pageTexts.map((_, i) => 4 + i * 2);
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageTexts.length} >>`;
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  pageTexts.forEach((text, i) => {
    const pageId = pageIds[i];
    const stream = text ? `BT /F1 12 Tf 72 720 Td (${text}) Tj ET` : "";
    objects[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageId + 1} 0 R >>`;
    objects[pageId + 1] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = body.length;
    body += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xref = body.length;
  body += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id += 1) body += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return enc.encode(body);
}

async function makeDocx(paragraphs: string[]): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${DOCX}.main+xml"/></Types>`,
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
  );
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs
      .map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`)
      .join("")}</w:body></w:document>`,
  );
  return zip.generateAsync({ type: "uint8array" });
}

describe("앞 바이트 확인", () => {
  it("밝힌 형식과 내용이 다르면 거절", async () => {
    expect(magicMatches(makePdf(["Hello"]), "application/pdf")).toBe(true);
    expect(magicMatches(enc.encode("not a pdf"), "application/pdf")).toBe(false);
    expect(magicMatches(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]), "image/png")).toBe(true);
    expect(magicMatches(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), "image/png")).toBe(false);
    expect(magicMatches(new Uint8Array([0x41, 0x00, 0x42]), "text/plain")).toBe(false);
    const result = await extractReferenceText(enc.encode("plain"), "application/pdf", { maxPages: 50, reader: neverRead });
    expect(result).toEqual({ ok: false, error: "type_mismatch" });
    expect(await extractReferenceText(new Uint8Array(), "text/plain", { maxPages: 50, reader: neverRead })).toEqual({ ok: false, error: "empty" });
  });
});

describe("글자 풀기", () => {
  it("BOM · 밝힌 문자 집합 · UTF-8 · Shift_JIS 순서", () => {
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...enc.encode("안녕")]))).toBe("안녕");
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x41, 0x00]))).toBe("A");
    expect(decodeText(enc.encode("こんにちは"))).toBe("こんにちは");
    // 「日本」 Shift_JIS — UTF-8 로는 깨지는 바이트.
    expect(decodeText(new Uint8Array([0x93, 0xfa, 0x96, 0x7b]))).toBe("日本");
    expect(decodeText(new Uint8Array([0x93, 0xfa, 0x96, 0x7b]), "shift_jis")).toBe("日本");
  });

  it("HTML — 스크립트 · 메뉴 · 머리말 · 꼬리말 · 폼은 빼고 본문만", () => {
    const text = htmlToText(
      `<html><head><title>T</title><style>.a{}</style></head><body><nav>메뉴</nav><header>머리</header>` +
        `<script>var secret=1</script><h1>체크인 안내</h1><p>체크인은 15시&nbsp;부터 &amp; 체크아웃 10시</p>` +
        `<form><input name=q></form><!-- 숨김 --><footer>꼬리</footer></body></html>`,
    );
    expect(text).toContain("체크인 안내");
    expect(text).toContain("체크인은 15시 부터 & 체크아웃 10시");
    for (const hidden of ["메뉴", "머리", "secret", "꼬리", "숨김", ".a{}"]) expect(text).not.toContain(hidden);
  });
});

describe("파일 꺼내기", () => {
  it("글자 층 있는 PDF — 쪽별로, 읽기 모델 안 부름", async () => {
    const result = await extractReferenceText(makePdf(["Check-in starts at 3 PM every day.", "Checkout is 10 AM sharp please."]), "application/pdf", {
      maxPages: 50,
      reader: neverRead,
    });
    expect(result).toMatchObject({ ok: true, readBy: "parser", pageCount: 2 });
    if (result.ok) {
      expect(result.pages.map((p) => p.page)).toEqual([1, 2]);
      expect(result.pages[0].text).toContain("Check-in starts at 3 PM");
    }
  });

  it("쪽이 상한을 넘으면 읽기 전에 거절", async () => {
    const result = await extractReferenceText(makePdf(["a".repeat(30), "b".repeat(30), "c".repeat(30)]), "application/pdf", { maxPages: 2, reader: neverRead });
    expect(result).toEqual({ ok: false, error: "too_many_pages", pageCount: 3 });
  });

  it("글자 층 없는 PDF · 그림은 읽기 모델(Claude)에 — 실패는 그대로 돌려준다", async () => {
    const reader = vi.fn<DocumentReader>(async (input) => ({
      ok: true as const,
      pages: input.kind === "pdf" ? ["스캔 1쪽", "스캔 2쪽"] : ["사진 속 안내문"],
      model: "fake",
      inputTokens: 0,
      outputTokens: 0,
      costMicroUsd: 1234,
    }));
    const pdf = await extractReferenceText(makePdf(["", ""]), "application/pdf", { maxPages: 50, reader });
    expect(pdf).toMatchObject({ ok: true, readBy: "reader", pageCount: 2, readerCostMicroUsd: 1234 });
    if (pdf.ok) expect(pdf.pages).toEqual([
      { page: 1, text: "스캔 1쪽" },
      { page: 2, text: "스캔 2쪽" },
    ]);
    expect(reader.mock.calls[0][0]).toMatchObject({ kind: "pdf", pages: 2 });

    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const image = await extractReferenceText(png, "image/png", { maxPages: 50, reader });
    expect(image).toMatchObject({ ok: true, readBy: "reader", pageCount: 1, pages: [{ page: null, text: "사진 속 안내문" }] });

    const down: DocumentReader = async () => ({ ok: false, error: "reader_unavailable", model: "fake", inputTokens: 0, outputTokens: 0, costMicroUsd: 0 });
    expect(await extractReferenceText(png, "image/png", { maxPages: 50, reader: down })).toEqual({ ok: false, error: "reader_unavailable" });
  });

  it("docx — 문단 글", async () => {
    const result = await extractReferenceText(await makeDocx(["주차장은 없습니다.", "근처 코인 주차장을 이용하세요."]), DOCX, { maxPages: 50, reader: neverRead });
    expect(result).toMatchObject({ ok: true, readBy: "parser", pageCount: 1 });
    if (result.ok) expect(result.pages[0].text).toContain("근처 코인 주차장");
  });

  it("깨진 docx · PDF 는 unreadable", async () => {
    expect(await extractReferenceText(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]), DOCX, { maxPages: 50, reader: neverRead })).toEqual({ ok: false, error: "unreadable" });
    expect(await extractReferenceText(enc.encode("%PDF-1.4 garbage"), "application/pdf", { maxPages: 50, reader: neverRead })).toEqual({ ok: false, error: "unreadable" });
  });

  it("txt 는 글자 수로 쪽 수를 세고 상한을 넘으면 거절", async () => {
    expect(await extractReferenceText(enc.encode("a".repeat(REFERENCE_RULES.charsPerPage * 3)), "text/plain", { maxPages: 2, reader: neverRead })).toMatchObject({
      ok: false,
      error: "too_many_pages",
    });
    expect(await extractReferenceText(enc.encode("짧은 글"), "text/plain", { maxPages: 2, reader: neverRead })).toMatchObject({ ok: true, pageCount: 1 });
  });
});
