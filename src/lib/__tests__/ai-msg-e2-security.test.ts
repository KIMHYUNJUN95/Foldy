import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import { extractReferenceText, htmlToText, MAX_HTML_CHARS } from "@/lib/ai/reference-extract";
import { looksLikeLoginPage, pinnedHttpsRequest, safeFetch, type PinnedRequest, type ResolvedAddress } from "@/lib/ai/safe-fetch";

vi.mock("server-only", () => ({}));

const httpsCalls = vi.hoisted(() => [] as Array<Record<string, unknown>>);
vi.mock("node:https", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:https")>();
  return {
    ...actual,
    request: (options: Record<string, unknown>) => {
      httpsCalls.push(options);
      const handlers: Record<string, (error: Error) => void> = {};
      return {
        on: (event: string, fn: (error: Error) => void) => {
          handlers[event] = fn;
        },
        end: () => queueMicrotask(() => handlers.error?.(new Error("stub"))),
      };
    },
  };
});

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const neverRead = async () => {
  throw new Error("reader must not be called");
};
const TWO_MB = 2 * 1024 * 1024;

function timed<T>(fn: () => T): { value: T; ms: number } {
  const start = performance.now();
  const value = fn();
  return { value, ms: performance.now() - start };
}

describe("S1 — 큰 HTML 도 한 번 훑기(선형)", () => {
  for (const unit of ["<", "<nav", "<!--", "<input ", "<script", "</", "<a href='x'"]) {
    it(`2MB "${unit}" 반복 — htmlToText 1초 안`, () => {
      const input = unit.repeat(Math.ceil(TWO_MB / unit.length));
      const { ms } = timed(() => htmlToText(input));
      expect(ms).toBeLessThan(1000);
    });
    it(`2MB "${unit}" 반복 — looksLikeLoginPage 1초 안`, () => {
      const input = unit.repeat(Math.ceil(TWO_MB / unit.length));
      const { value, ms } = timed(() => looksLikeLoginPage(input));
      expect(value).toBe(false);
      expect(ms).toBeLessThan(1000);
    });
  }

  it("해석 전 HTML 은 앞 512KB 만", () => {
    const html = `<p>앞</p>${"x".repeat(MAX_HTML_CHARS)}<p>뒤쪽 비밀</p>`;
    const text = htmlToText(html);
    expect(text).toContain("앞");
    expect(text).not.toContain("뒤쪽 비밀");
  });

  it("기존 규칙 그대로 — 블록 줄바꿈 · 목록 · 표 · 숨김 태그 · 닫히지 않은 태그", () => {
    expect(htmlToText("<ul><li>하나</li><li>둘</li></ul>")).toBe("- 하나\n\n- 둘");
    expect(htmlToText("<p>첫</p><p>둘</p>")).toBe("첫\n\n둘");
    expect(htmlToText("줄<br>바꿈<hr/>끝")).toBe("줄\n바꿈\n끝");
    expect(htmlToText("<table><tr><td>A</td><td>B</td></tr></table>")).toBe("A B");
    expect(htmlToText("<NAV class=x>메뉴</Nav ><p>본문</p>")).toBe("본문");
    expect(htmlToText("<script>a</script><script>b</script >c")).toBe("c");
    expect(htmlToText("<navigation>보임</navigation>")).toBe("보임");
    expect(htmlToText("앞 <!-- 끝 없는 주석")).toBe("앞");
    expect(htmlToText("<script>안 닫힘 본문")).toBe("");
    expect(htmlToText("a < b 그리고 c")).toBe("a < b 그리고 c");
    expect(htmlToText("<span>a</span><b>b</b>")).toBe("a b");
  });

  it("looksLikeLoginPage — 비밀번호 칸 찾기 그대로", () => {
    expect(looksLikeLoginPage('<form><input name="p" type="password"></form>')).toBe(true);
    expect(looksLikeLoginPage("<INPUT TYPE=PASSWORD>")).toBe(true);
    expect(looksLikeLoginPage('<input type="text">')).toBe(false);
  });
});

async function zip(files: Record<string, string>, level = 9): Promise<Uint8Array> {
  const z = new JSZip();
  for (const [name, body] of Object.entries(files)) z.file(name, body);
  return z.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level } });
}

describe("S2 — docx 압축 폭탄은 풀기 전에 거절", () => {
  it("풀린 크기 합이 상한(30MB)을 넘으면 too_large", async () => {
    const bomb = await zip({ "word/document.xml": "a".repeat(31 * 1024 * 1024) });
    expect(bomb.byteLength).toBeLessThan(200_000);
    const { value, ms } = await (async () => {
      const start = performance.now();
      const v = await extractReferenceText(bomb, DOCX, { maxPages: 50, reader: neverRead });
      return { value: v, ms: performance.now() - start };
    })();
    expect(value).toEqual({ ok: false, error: "too_large" });
    expect(ms).toBeLessThan(1000);
  });

  it("압축비가 100 을 넘으면 too_large(작아도)", async () => {
    const bomb = await zip({ "word/document.xml": "a".repeat(5 * 1024 * 1024) });
    expect(await extractReferenceText(bomb, DOCX, { maxPages: 50, reader: neverRead })).toEqual({ ok: false, error: "too_large" });
  });

  it("풀린 크기를 작게 속인 폭탄도 실제로 풀면서 막는다(mammoth 까지 안 감)", async () => {
    const bomb = await zip({ "word/document.xml": "a".repeat(64 * 1024 * 1024) });
    const view = new DataView(bomb.buffer, bomb.byteOffset, bomb.byteLength);
    // 로컬 헤더 · 중앙 디렉터리의 풀린 크기를 1000 바이트로 조작.
    for (let i = 0; i + 46 <= bomb.length; i += 1) {
      if (view.getUint32(i, true) === 0x04034b50) view.setUint32(i + 22, 1000, true);
      if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, 1000, true);
    }
    const heapBefore = process.memoryUsage().arrayBuffers;
    const start = performance.now();
    const value = await extractReferenceText(bomb, DOCX, { maxPages: 50, reader: neverRead });
    expect(value).toEqual({ ok: false, error: "too_large" });
    expect(performance.now() - start).toBeLessThan(2000);
    // 64MB 를 다 풀지 않는다(상한 근처에서 멈춤).
    expect(process.memoryUsage().arrayBuffers - heapBefore).toBeLessThan(48 * 1024 * 1024);
  });

  it("압축비를 속여도 실제 풀린 합으로 판정", async () => {
    const bomb = await zip({ "word/document.xml": "a".repeat(5 * 1024 * 1024) });
    const view = new DataView(bomb.buffer, bomb.byteOffset, bomb.byteLength);
    for (let i = 0; i + 46 <= bomb.length; i += 1) {
      if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, 10, true);
    }
    expect(await extractReferenceText(bomb, DOCX, { maxPages: 50, reader: neverRead })).toEqual({ ok: false, error: "too_large" });
  });

  it("22바이트보다 짧은 zip 은 오류 없이 unreadable", async () => {
    for (const length of [4, 21, 22, 23]) {
      const bytes = new Uint8Array(length);
      bytes.set([0x50, 0x4b, 0x03, 0x04]);
      expect(await extractReferenceText(bytes, DOCX, { maxPages: 50, reader: neverRead })).toEqual({ ok: false, error: "unreadable" });
    }
  });

  it("중앙 디렉터리 없는 zip 은 unreadable", async () => {
    expect(await extractReferenceText(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]), DOCX, { maxPages: 50, reader: neverRead })).toEqual({
      ok: false,
      error: "unreadable",
    });
  });
});

const V6 = "2606:2800:220:1:248:1893:25c8:1946";
const V4 = "93.184.216.34";

describe("S4 · S5 · S6 — 고정 연결", () => {
  it("S4 — 프록시 환경에서도 고정 IP 로: 전용 Agent(keepAlive 끔)를 넘긴다", async () => {
    const { Agent } = await vi.importActual<typeof import("node:https")>("node:https");
    httpsCalls.length = 0;
    await pinnedHttpsRequest(new URL("https://example.com/x"), [{ address: V4, family: 4 }], new AbortController().signal).catch(() => undefined);
    const agent = httpsCalls[0]?.agent as InstanceType<typeof Agent> | undefined;
    expect(agent).toBeInstanceOf(Agent);
    expect((agent as unknown as { keepAlive: boolean }).keepAlive).toBe(false);
  });

  it("S6 — 검사 통과한 주소 전체를 all:true 콜백으로(IPv6 → IPv4 넘어가기)", async () => {
    httpsCalls.length = 0;
    const list: ResolvedAddress[] = [
      { address: V6, family: 6 },
      { address: V4, family: 4 },
    ];
    await pinnedHttpsRequest(new URL("https://example.com/x"), list, new AbortController().signal).catch(() => undefined);
    const lookup = httpsCalls[0]?.lookup as (h: string, o: { all?: boolean }, cb: (...args: unknown[]) => void) => void;
    const all = vi.fn();
    lookup("example.com", { all: true }, all);
    expect(all).toHaveBeenCalledWith(null, list);
    const one = vi.fn();
    lookup("example.com", {}, one);
    expect(one).toHaveBeenCalledWith(null, V6, 6);
  });

  it("S6 — safeFetch 가 요청에 검사한 목록 전체를 넘긴다", async () => {
    const seen: ResolvedAddress[][] = [];
    const request: PinnedRequest = async (_url, addresses) => {
      seen.push([...addresses]);
      return new Response("<p>ok</p>", { status: 200, headers: { "content-type": "text/html" } });
    };
    const resolve = async () => [
      { address: V6, family: 6 as const },
      { address: V4, family: 4 as const },
    ];
    expect(await safeFetch("https://example.com/", { resolve, request })).toMatchObject({ ok: true });
    expect(seen[0].map((a) => a.address)).toEqual([V6, V4]);
  });

  it("S5 — 이름 풀기가 멈춰도 시간 안에 timeout", async () => {
    const request = vi.fn<PinnedRequest>();
    const resolve = () => new Promise<ResolvedAddress[]>(() => undefined);
    const start = performance.now();
    expect(await safeFetch("https://example.com/", { resolve, request, timeoutMs: 50 })).toEqual({ ok: false, error: "timeout" });
    expect(performance.now() - start).toBeLessThan(1000);
    expect(request).not.toHaveBeenCalled();
  });
});
