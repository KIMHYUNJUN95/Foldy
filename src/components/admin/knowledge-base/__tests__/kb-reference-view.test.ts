import { describe, expect, it } from "vitest";
import { REFERENCE_DEFAULTS, REFERENCE_FILE_MIMES, REFERENCE_RULES, checkFileUpload, checkLinkAdd } from "@/lib/ai/reference-model";
import type { ReferenceLimits, ReferenceUsage } from "@/lib/ai/reference-model";
import { dictionaries } from "@/lib/i18n";
import {
  REF_CHANGED_DAYS,
  REF_FILE_MIMES,
  REF_STALE_DAYS,
  refCheckFile,
  refCheckLink,
  refDaysUntilDropped,
  refDisplayStatus,
  refFailingDays,
  refFileKind,
  refHasMask,
  refHost,
  refMaskParts,
  refMb,
  refMeterPercent,
  refMimeOf,
  refFinalizeNext,
  refReason,
  refTextFileName,
  refUploadBody,
} from "../kb-reference-view";

const NOW = new Date("2026-12-16T03:00:00Z");
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();
const LIMITS: ReferenceLimits = { ...REFERENCE_DEFAULTS };
const EMPTY: ReferenceUsage = { files: 0, pages: 0, bytes: 0, links: 0 };

describe("server parity (client copy of reference-model rules)", () => {
  it("allows exactly the server's five file types", () => {
    expect([...REF_FILE_MIMES].sort()).toEqual([...REFERENCE_FILE_MIMES].sort());
  });
  it("uses the server's 7-day stale window", () => {
    expect(REF_STALE_DAYS).toBe(REFERENCE_RULES.staleDays);
    expect(REF_CHANGED_DAYS).toBe(7);
  });
  it("refCheckFile agrees with the server checkFileUpload for allowed types", () => {
    const cases: Array<{ usage: ReferenceUsage; bytes: number }> = [
      { usage: EMPTY, bytes: 1000 },
      { usage: EMPTY, bytes: LIMITS.fileMaxBytes },
      { usage: EMPTY, bytes: LIMITS.fileMaxBytes + 1 },
      { usage: { ...EMPTY, files: LIMITS.maxFiles - 1 }, bytes: 10 },
      { usage: { ...EMPTY, files: LIMITS.maxFiles }, bytes: 10 },
      { usage: { ...EMPTY, files: 1, bytes: LIMITS.maxBytes - 5 }, bytes: 6 },
    ];
    for (const c of cases) {
      expect(refCheckFile({ mime: "application/pdf", bytes: c.bytes, usage: c.usage, limits: LIMITS })).toBe(
        checkFileUpload({ usage: c.usage, limits: LIMITS, bytes: c.bytes }),
      );
    }
  });
  it("link count check agrees with the server checkLinkAdd", () => {
    for (const links of [0, 99, 100]) {
      const usage = { ...EMPTY, links };
      const server = checkLinkAdd(usage, LIMITS);
      expect(refCheckLink("https://example.com/guide", usage, LIMITS)).toBe(server);
    }
  });
});

describe("refDisplayStatus", () => {
  it("maps server states to the five screen words", () => {
    expect(refDisplayStatus({ status: "processing", contentChangedAt: null }, NOW)).toBe("reading");
    expect(refDisplayStatus({ status: "stale", contentChangedAt: null }, NOW)).toBe("dropped");
    expect(refDisplayStatus({ status: "failed", contentChangedAt: null }, NOW)).toBe("failed");
    expect(refDisplayStatus({ status: "warning", contentChangedAt: ago(1) }, NOW)).toBe("failed");
    expect(refDisplayStatus({ status: "active", contentChangedAt: null }, NOW)).toBe("read");
  });
  it("shows 내용 바뀜 for 7 days after content_changed_at, then 읽음", () => {
    expect(refDisplayStatus({ status: "active", contentChangedAt: ago(0) }, NOW)).toBe("changed");
    expect(refDisplayStatus({ status: "active", contentChangedAt: ago(7) }, NOW)).toBe("changed");
    expect(refDisplayStatus({ status: "active", contentChangedAt: ago(7.01) }, NOW)).toBe("read");
    expect(refDisplayStatus({ status: "active", contentChangedAt: "not a date" }, NOW)).toBe("read");
  });
});

describe("failing days", () => {
  it("counts the first failing day as day 1", () => {
    expect(refFailingDays(ago(0), NOW)).toBe(1);
    expect(refFailingDays(ago(2.5), NOW)).toBe(3);
    expect(refFailingDays(null, NOW)).toBeNull();
  });
  it("counts down to the 7-day drop and never goes below 0", () => {
    expect(refDaysUntilDropped(ago(0), NOW)).toBe(7);
    expect(refDaysUntilDropped(ago(6.5), NOW)).toBe(1);
    expect(refDaysUntilDropped(ago(9), NOW)).toBe(0);
    expect(refDaysUntilDropped(null, NOW)).toBeNull();
  });
});

describe("file checks", () => {
  it("picks the type from the extension when the browser leaves it empty", () => {
    expect(refMimeOf({ type: "", name: "Manual.DOCX" })).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    expect(refMimeOf({ type: "application/octet-stream", name: "a.txt" })).toBe("text/plain");
    expect(refMimeOf({ type: "image/png", name: "x" })).toBe("image/png");
    expect(refMimeOf({ type: "image/gif", name: "a.png" })).toBeNull();
    expect(refMimeOf({ type: "", name: "sheet.xlsx" })).toBeNull();
    expect(refMimeOf({ type: "", name: "noext" })).toBeNull();
  });
  it("rejects unknown types before size", () => {
    expect(refCheckFile({ mime: null, bytes: LIMITS.fileMaxBytes + 1, usage: EMPTY, limits: LIMITS })).toBe("unsupported_type");
  });
  it("names pasted text as a .txt file", () => {
    expect(refTextFileName("체크인 안내 / 겨울", "note")).toMatch(/\.txt$/);
    expect(refTextFileName("체크인 안내 / 겨울", "note")).not.toContain("/");
    expect(refTextFileName("   ", "pasted-text")).toBe("pasted-text.txt");
  });
});

describe("link checks", () => {
  it("needs an https address", () => {
    expect(refCheckLink("  ", EMPTY, LIMITS)).toBe("url_required");
    expect(refCheckLink("example.com", EMPTY, LIMITS)).toBe("invalid_url");
    expect(refCheckLink("http://example.com", EMPTY, LIMITS)).toBe("not_https");
    expect(refCheckLink("ftp://example.com", EMPTY, LIMITS)).toBe("invalid_url");
    expect(refCheckLink(" https://example.com/house-rules ", EMPTY, LIMITS)).toBeNull();
  });
  it("follows the company's own link limit", () => {
    expect(refCheckLink("https://a.example", { ...EMPTY, links: 2 }, { maxLinks: 2 })).toBe("links_full");
    expect(refCheckLink("https://a.example", { ...EMPTY, links: 1 }, { maxLinks: 2 })).toBeNull();
  });
});

describe("masked text", () => {
  it("splits every mask token into a •••• part", () => {
    expect(refMaskParts("Wi-Fi {wifi} / door […] room {entry_code_room}.")).toEqual([
      { kind: "text", text: "Wi-Fi " },
      { kind: "mask" },
      { kind: "text", text: " / door " },
      { kind: "mask" },
      { kind: "text", text: " room " },
      { kind: "mask" },
      { kind: "text", text: "." },
    ]);
    expect(refHasMask("no secrets here")).toBe(false);
    expect(refHasMask("[…]")).toBe(true);
  });
});

describe("reasons", () => {
  it("groups server keys and falls back for unknown keys", () => {
    expect(refReason("login_required")).toBe("login");
    expect(refReason("blocked_address")).toBe("address");
    expect(refReason("timeout")).toBe("unreachable");
    expect(refReason("too_many_pages")).toBe("tooManyPages");
    expect(refReason("embed_unavailable")).toBe("retryLater");
    expect(refReason("budget_exhausted")).toBe("budget");
    expect(refReason("toString")).toBe("retryLater");
    expect(refReason(null)).toBeNull();
  });
  it("has copy for every reason and every server error in all three languages", () => {
    const reasons = ["login", "address", "unreachable", "tooBig", "tooManyPages", "type", "unreadable", "empty", "full", "deferred", "unchanged", "budget", "linksFull", "interrupted", "waiting", "retryLater"] as const;
    for (const locale of ["ko", "ja", "en"] as const) {
      const ref = dictionaries[locale].knowledgeBase.ref;
      for (const r of reasons) expect(ref.reasons[r], `${locale}.${r}`).toBeTruthy();
      for (const key of ["links_full", "not_https", "invalid_url", "file_too_large", "unsupported_type", "upload_failed"] as const) {
        expect(ref.errors[key], `${locale}.${key}`).toBeTruthy();
      }
    }
  });
});

describe("small formatters", () => {
  it("meters, MB, host and file kind", () => {
    expect(refMeterPercent(5, 20)).toBe(25);
    expect(refMeterPercent(30, 20)).toBe(100);
    expect(refMeterPercent(1, 0)).toBe(0);
    expect(refMb(1_572_864)).toBe("1.5");
    expect(refMb(209_715_200)).toBe("200");
    expect(refHost("https://www.example.com/a?b")).toBe("example.com");
    expect(refFileKind("image/png")).toBe("image");
    expect(refFileKind("application/pdf")).toBe("pdf");
  });
});

describe("refUploadBody — 확장자로만 형식을 안 파일도 정한 형식으로 올림", () => {
  it("type 이 빈 .docx · .txt 를 정한 형식으로 다시 감쌈", async () => {
    const docxMime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    const docx = new File(["PK"], "manual.docx", { type: "" });
    expect(refMimeOf(docx)).toBe(docxMime);
    const up = refUploadBody(docx, docxMime);
    expect(up.type).toBe(docxMime);
    expect(up.name).toBe("manual.docx");
    expect(up.size).toBe(docx.size);
    expect(await up.text()).toBe("PK");
    const txt = new File(["hi"], "rules.txt", { type: "" });
    expect(refUploadBody(txt, "text/plain").type).toBe("text/plain");
  });
  it("octet-stream 도 바꾸고, 이미 맞으면 그대로", () => {
    const pdf = new File(["%PDF"], "a.pdf", { type: "application/octet-stream" });
    expect(refUploadBody(pdf, "application/pdf").type).toBe("application/pdf");
    const ok = new File(["x"], "b.png", { type: "image/png" });
    expect(refUploadBody(ok, "image/png")).toBe(ok);
  });
  it("압축된 Blob(이름 없음)도 원래 이름으로", () => {
    const blob = new Blob(["x"], { type: "" });
    const up = refUploadBody(blob, "image/jpeg", "photo.jpg");
    expect(up.name).toBe("photo.jpg");
    expect(up.type).toBe("image/jpeg");
  });
});

describe("refFinalizeNext — 마무리 실패 뒤 할 일", () => {
  it("성공이면 끝", () => {
    expect(refFinalizeNext({ ok: true }, 0)).toBe("done");
  });
  it("통신 실패 · failed · not_uploaded 는 한 번 다시, 그다음엔 지움", () => {
    expect(refFinalizeNext(null, 0)).toBe("retry");
    expect(refFinalizeNext({ ok: false, error: "failed" }, 0)).toBe("retry");
    expect(refFinalizeNext({ ok: false, error: "not_uploaded" }, 0)).toBe("retry");
    expect(refFinalizeNext({ ok: false, error: "failed" }, 1)).toBe("delete");
    expect(refFinalizeNext(null, 1)).toBe("delete");
  });
  it("busy(이미 읽기 시작) 는 지우지 않음", () => {
    expect(refFinalizeNext({ ok: false, error: "busy" }, 0)).toBe("keep");
  });
  it("서버가 이미 지운 거절(형식 · 한도)은 다시 하지 않고 지움 호출(없으면 조용히 끝)", () => {
    expect(refFinalizeNext({ ok: false, error: "unsupported_type" }, 0)).toBe("delete");
    expect(refFinalizeNext({ ok: false, error: "files_full" }, 0)).toBe("delete");
  });
});

describe("크기 · 실패 날 문구 — 세 언어, 단위 하드코딩 없음", () => {
  it("sizeMb 는 {n} 자리, en failedDays 는 1일에도 어색하지 않은 라벨 먼저 꼴", () => {
    for (const lang of ["ko", "ja", "en"] as const) {
      const ref = dictionaries[lang].knowledgeBase.ref;
      expect(ref.sizeMb).toContain("{n}");
      expect(ref.sizeMb).toMatch(/MB/);
      expect(ref.failedDays).toContain("{n}");
    }
    expect(dictionaries.en.knowledgeBase.ref.failedDays.replace("{n}", "1")).not.toMatch(/1 days/);
  });
  it("ko 문구에 「대목」 · 「틀림」 없음", () => {
    const flat = JSON.stringify(dictionaries.ko.knowledgeBase.ref);
    expect(flat).not.toMatch(/대목|틀림/);
  });
});

describe("새 실패 이유 — 링크 한도 · 읽다 멈춤 · 대기", () => {
  it("links_full 은 「가득 참」 갈래지만 링크 수 문구", () => {
    expect(refReason("links_full")).toBe("linksFull");
    for (const lang of ["ko", "ja", "en"] as const) {
      const r = dictionaries[lang].knowledgeBase.ref.reasons;
      expect(r.linksFull).not.toBe(r.full);
    }
    expect(dictionaries.en.knowledgeBase.ref.reasons.linksFull).toMatch(/link/i);
    expect(dictionaries.ko.knowledgeBase.ref.reasons.linksFull).toMatch(/링크/);
    expect(dictionaries.ja.knowledgeBase.ref.reasons.linksFull).toMatch(/リンク/);
  });
  it("read_interrupted → interrupted(「지금 다시 읽기」 안내), reader_deferred → waiting", () => {
    expect(refReason("read_interrupted")).toBe("interrupted");
    expect(refReason("reader_deferred")).toBe("waiting");
    expect(dictionaries.ko.knowledgeBase.ref.reasons.interrupted).toMatch(/지금 다시 읽기/);
    expect(dictionaries.en.knowledgeBase.ref.reasons.interrupted).toMatch(/Read again now/);
  });
});

describe("refFinalizeNext — 서버 한도 키(P0001 → 한도 키)는 지움", () => {
  it.each(["file_too_large", "file_too_many_pages", "files_full", "pages_full", "bytes_full"])("%s → delete(다시 안 함)", (key) => {
    expect(refFinalizeNext({ ok: false, error: key }, 0)).toBe("delete");
  });
});
