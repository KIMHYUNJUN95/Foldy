/**
 * 참고 자료 글 꺼내기(묶음 E2) — 바이트 + 형식 → 쪽별 글. docs/product/51a §10-13.
 * PDF = unpdf · Word = mammoth · txt = UTF-8(BOM) · HTML = 가벼운 태그 걷기 · 그림 · 글자 층 없는 PDF = 넣어 주는 읽기 함수(Claude).
 * 돌려준 글은 **가리기 전 글** — 저장 · 임베딩 전에 부르는 쪽이 반드시 가린다. 실패는 오류 키로만.
 */

import "server-only";

import { inflateRawSync } from "node:zlib";

import type { DocumentReader } from "@/lib/ai/providers/document-reader";
import type { ReferenceFileMime, ReferencePage } from "@/lib/ai/reference-model";
import { estimatePages, REFERENCE_RULES } from "@/lib/ai/reference-model";

export type ExtractMime = ReferenceFileMime | "text/html";

export type ExtractError =
  | "type_mismatch"
  | "unsupported_type"
  | "too_many_pages"
  | "unreadable"
  | "empty"
  | "reader_unavailable"
  | "reader_failed"
  | "reader_too_large"
  | "too_large"
  | "budget_exhausted"
  | "reader_deferred"
  | "consent_required"
  | "failed";

export type ExtractResult =
  | { ok: true; pages: ReferencePage[]; pageCount: number; readBy: "parser" | "reader"; readerCostMicroUsd: number }
  | { ok: false; error: ExtractError; pageCount?: number };

export type ExtractOptions = {
  /** 파일당 쪽 상한(회사 설정) — 넘으면 `too_many_pages`. */
  maxPages: number;
  reader: DocumentReader;
  /** HTML · txt 문자 집합(링크 응답 머리에서). */
  charset?: string | null;
};

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_MAGIC = [0xff, 0xd8, 0xff];

function startsWith(bytes: Uint8Array, magic: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + magic.length) return false;
  return magic.every((byte, i) => bytes[offset + i] === byte);
}

/** 앞 바이트가 밝힌 형식과 맞나. txt · HTML 은 NUL 바이트가 없으면 글로 본다. */
export function magicMatches(bytes: Uint8Array, mime: ExtractMime): boolean {
  switch (mime) {
    case "application/pdf": {
      // 앞에 쓰레기 바이트가 조금 붙는 PDF 가 있다 — 첫 1KB 안에서 찾는다.
      const head = bytes.subarray(0, 1024);
      for (let i = 0; i + PDF_MAGIC.length <= head.length; i += 1) if (startsWith(head, PDF_MAGIC, i)) return true;
      return false;
    }
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
      return startsWith(bytes, ZIP_MAGIC);
    case "image/png":
      return startsWith(bytes, PNG_MAGIC);
    case "image/jpeg":
      return startsWith(bytes, JPEG_MAGIC);
    case "text/plain":
    case "text/html":
      return !bytes.subarray(0, 8192).includes(0);
    default:
      return false;
  }
}

/** 글 바이트 → 문자열. BOM(UTF-8 · UTF-16) 우선, 다음 밝힌 문자 집합, UTF-8 이 깨지면 Shift_JIS 로 한 번 더. */
export function decodeText(bytes: Uint8Array, charset?: string | null): string | null {
  if (startsWith(bytes, [0xef, 0xbb, 0xbf])) return new TextDecoder("utf-8").decode(bytes.subarray(3));
  if (startsWith(bytes, [0xff, 0xfe])) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (startsWith(bytes, [0xfe, 0xff])) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  const declared = charset?.trim().toLowerCase();
  if (declared && declared !== "utf-8" && declared !== "utf8") {
    try {
      return new TextDecoder(declared).decode(bytes);
    } catch {
      // 모르는 이름 — 아래 UTF-8 로.
    }
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder("shift_jis", { fatal: true }).decode(bytes);
    } catch {
      return null;
    }
  }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

/** 해석 전 HTML 상한 — 이 뒤는 읽지 않는다(큰 페이지로 서버를 붙잡지 않게). */
export const MAX_HTML_CHARS = 512 * 1024;

const SKIP_TAGS = new Set(["script", "style", "noscript", "template", "svg", "nav", "header", "footer", "aside", "form", "iframe", "head"]);
const BLOCK_TAGS = new Set([
  "p", "div", "section", "article", "main", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "table", "tr", "thead", "tbody",
  "blockquote", "pre", "dl", "dt", "dd", "figure", "figcaption",
]);
const TAG_NAME = /\/?([a-zA-Z][a-zA-Z0-9-]{0,40})/y;

/**
 * HTML → 읽을 글. script · style · nav · header · footer · 주석 · 숨긴 칸은 걷고, 블록 태그는 줄바꿈으로.
 * 정규식 되짚기 없이 `indexOf` 로 한 번만 훑는다(「<」 반복 같은 입력에도 길이에 비례) — 앞 512KB 만.
 */
export function htmlToText(input: string): string {
  const html = input.length > MAX_HTML_CHARS ? input.slice(0, MAX_HTML_CHARS) : input;
  const lower = html.toLowerCase();
  const out: string[] = [];
  // 숨김 태그마다 다음 닫는 태그 위치 — 같은 이름을 다시 찾을 때 앞에서부터 다시 훑지 않는다.
  const closeAt = new Map<string, number>();
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt < 0) {
      out.push(html.slice(i));
      break;
    }
    out.push(html.slice(i, lt));
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      if (end < 0) break;
      out.push(" ");
      i = end + 3;
      continue;
    }
    TAG_NAME.lastIndex = lt + 1;
    const m = TAG_NAME.exec(html);
    if (!m) {
      out.push("<");
      i = lt + 1;
      continue;
    }
    const gt = html.indexOf(">", lt + 1);
    if (gt < 0) break;
    const closing = html[lt + 1] === "/";
    const name = m[1].toLowerCase();
    // 이름 바로 뒤가 글자면 다른 태그(예: <navigation>) — 이름 끝 확인.
    const after = html[lt + 1 + m[0].length];
    const exact = after === undefined || !/[a-zA-Z0-9-]/.test(after);
    i = gt + 1;
    if (!closing && exact && SKIP_TAGS.has(name)) {
      let close = closeAt.get(name);
      if (close === undefined || close < i) {
        close = findClose(lower, name, i);
        closeAt.set(name, close);
      }
      if (close < 0) break;
      const closeGt = lower.indexOf(">", close);
      if (closeGt < 0) break;
      out.push(" ");
      i = closeGt + 1;
      continue;
    }
    if (!exact) out.push(" ");
    else if (name === "br" || name === "hr") out.push("\n");
    else if (name === "li" && !closing) out.push("\n- ");
    else if (BLOCK_TAGS.has(name)) out.push("\n\n");
    else if (name === "td" || name === "th") out.push(" \t ");
    else out.push(" ");
  }
  return decodeEntities(out.join(""))
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** `from` 뒤 첫 `</name` + (공백)* + `>` 위치. 없으면 -1. 한 번 찾은 위치는 위에서 저장해 다시 쓰므로 합쳐도 선형. */
function findClose(lower: string, name: string, from: number): number {
  const needle = `</${name}`;
  let at = lower.indexOf(needle, from);
  while (at >= 0) {
    let k = at + needle.length;
    while (k < lower.length && /\s/.test(lower[k])) k += 1;
    if (lower[k] === ">") return at;
    at = lower.indexOf(needle, at + needle.length);
  }
  return -1;
}

function textPages(text: string, maxPages: number): ExtractResult {
  // 글자 상한 먼저 — 아주 긴 글을 정리 · 셈하기 전에 거절(앞뒤 공백 여유 2배).
  if (text.length > maxPages * REFERENCE_RULES.charsPerPage * 2) return { ok: false, error: "too_many_pages", pageCount: estimatePages(text) };
  const clean = text.replace(/\r\n?/g, "\n").trim();
  if (!clean) return { ok: false, error: "empty" };
  const pageCount = estimatePages(clean);
  if (pageCount > maxPages) return { ok: false, error: "too_many_pages", pageCount };
  return { ok: true, pages: [{ page: null, text: clean }], pageCount, readBy: "parser", readerCostMicroUsd: 0 };
}

async function readWith(reader: DocumentReader, input: Parameters<DocumentReader>[0], pageCount: number): Promise<ExtractResult> {
  const read = await reader(input);
  if (!read.ok) return { ok: false, error: read.error };
  const pages = read.pages.map((text, index) => ({ page: input.kind === "pdf" ? index + 1 : null, text: text.trim() })).filter((p) => p.text);
  if (pages.length === 0) return { ok: false, error: "empty" };
  return { ok: true, pages, pageCount, readBy: "reader", readerCostMicroUsd: read.costMicroUsd };
}

/** 쪽마다 글자가 이보다 적으면 글자 층이 없는 PDF(스캔)로 본다. */
const PDF_TEXT_MIN_CHARS_PER_PAGE = 20;

async function extractPdf(bytes: Uint8Array, options: ExtractOptions): Promise<ExtractResult> {
  let numPages: number;
  let texts: string[];
  try {
    const { getDocumentProxy, extractText } = await import("unpdf");
    // pdf.js 가 버퍼를 떼어 가므로 복사본을 넘긴다(읽기 함수에 원본이 필요).
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    numPages = pdf.numPages;
    if (numPages > options.maxPages) return { ok: false, error: "too_many_pages", pageCount: numPages };
    texts = (await extractText(pdf, { mergePages: false })).text;
  } catch {
    return { ok: false, error: "unreadable" };
  }
  const total = texts.reduce((sum, text) => sum + text.trim().length, 0);
  if (total < PDF_TEXT_MIN_CHARS_PER_PAGE * Math.max(1, numPages)) {
    return readWith(options.reader, { kind: "pdf", bytes, pages: numPages }, numPages);
  }
  const pages = texts.map((text, index) => ({ page: index + 1, text: text.trim() })).filter((p) => p.text);
  return { ok: true, pages, pageCount: numPages, readBy: "parser", readerCostMicroUsd: 0 };
}

/** docx(zip) 풀린 크기 합 · 압축비 상한 — 작은 파일이 풀면서 수 GB 가 되는 압축 폭탄을 mammoth 에 넘기기 전에 막는다. */
export const DOCX_LIMITS = { maxUncompressedBytes: 30 * 1024 * 1024, maxRatio: 100 } as const;

/**
 * zip 을 실제로 풀면서 풀린 크기 합을 센다(선언된 크기는 믿지 않는다 — 속인 폭탄도 상한에서 멈춤). 풀린 글은 버린다.
 * 항목 위치 · 압축 크기는 중앙 디렉터리 값(mammoth 안 JSZip 도 같은 값으로 푼다). 끝 레코드(EOCD) · 항목을 못 읽으면 null,
 * 합이 `limit` 를 넘으면 그 자리에서 `Infinity`. Zip64(0xFFFFFFFF) 는 docx 에 필요 없는 크기이므로 넘음.
 */
export function zipInflatedTotal(bytes: Uint8Array, limit: number): number | null {
  if (bytes.length < 22) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minEnd = Math.max(0, bytes.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= minEnd; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const entries = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  let total = 0;
  for (let n = 0; n < entries; n += 1) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) return null;
    const method = view.getUint16(at + 10, true);
    const compressed = view.getUint32(at + 20, true);
    const local = view.getUint32(at + 42, true);
    if (compressed === 0xffffffff || view.getUint32(at + 24, true) === 0xffffffff) return Number.POSITIVE_INFINITY;
    if (local + 30 > bytes.length || view.getUint32(local, true) !== 0x04034b50) return null;
    const dataStart = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (dataStart + compressed > bytes.length) return null;
    const remaining = limit - total;
    if (method === 0) {
      total += compressed;
    } else if (method === 8) {
      try {
        total += inflateRawSync(bytes.subarray(dataStart, dataStart + compressed), { maxOutputLength: remaining + 1 }).byteLength;
      } catch (error) {
        if ((error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") return Number.POSITIVE_INFINITY;
        return null;
      }
    } else {
      return null;
    }
    if (total > limit) return Number.POSITIVE_INFINITY;
    at += 46 + view.getUint16(at + 28, true) + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return total;
}

async function extractDocx(bytes: Uint8Array, maxPages: number): Promise<ExtractResult> {
  const total = zipInflatedTotal(bytes, Math.min(DOCX_LIMITS.maxUncompressedBytes, bytes.byteLength * DOCX_LIMITS.maxRatio));
  if (total === null) return { ok: false, error: "unreadable" };
  if (total > DOCX_LIMITS.maxUncompressedBytes || total > bytes.byteLength * DOCX_LIMITS.maxRatio) return { ok: false, error: "too_large" };
  try {
    const mammoth = await import("mammoth");
    const text = (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value;
    return textPages(text, maxPages);
  } catch {
    return { ok: false, error: "unreadable" };
  }
}

export async function extractReferenceText(bytes: Uint8Array, mime: ExtractMime, options: ExtractOptions): Promise<ExtractResult> {
  if (bytes.byteLength === 0) return { ok: false, error: "empty" };
  if (!magicMatches(bytes, mime)) return { ok: false, error: "type_mismatch" };
  switch (mime) {
    case "application/pdf":
      return extractPdf(bytes, options);
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
      return extractDocx(bytes, options.maxPages);
    case "text/plain": {
      const text = decodeText(bytes, options.charset);
      return text === null ? { ok: false, error: "unreadable" } : textPages(text, options.maxPages);
    }
    case "text/html": {
      const html = decodeText(bytes, options.charset);
      return html === null ? { ok: false, error: "unreadable" } : textPages(htmlToText(html), options.maxPages);
    }
    case "image/jpeg":
    case "image/png":
      return readWith(options.reader, { kind: "image", mime, bytes }, 1);
    default:
      return { ok: false, error: "unsupported_type" };
  }
}
