/** 자유 글 · 짧은 글에 붙여 넣은 토큰과 주소(Y5-9b) — 문서 51c 「Y5-9b 에서 정한 세부」 ①. 이름용 규칙(더 엄한 쪽)은 `yura-connections.test.ts`. */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const stored = vi.hoisted(() => ({ secrets: [] as string[], seen: [] as string[] }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({}) }));
vi.mock("@/lib/guest-messages/guest-info-server", () => ({ loadBuildingGuestInfos: async () => stored.secrets.map((wifiPassword) => ({ guestInfo: { wifiPassword }, sharedAccess: [] })) }));
vi.mock("@/lib/ai/access-codes-server", () => ({ maskStoredAccessCodes: async (_db: unknown, _org: string, texts: string[]) => (stored.seen.push(...texts), texts) }));
vi.mock("@/actions/ai-handoffs", () => ({}));
vi.mock("@/actions/reservation-messages", () => ({}));
vi.mock("@/lib/guest-messages/inbox-server", () => ({}));
vi.mock("@/lib/guest-messages/saved-replies-server", () => ({}));

import { maskTexts } from "@/lib/ai-yura/chat/guest-messages-loaders";
import { maskConnectionText } from "@/lib/ai-yura/chat/connection-names";
import { maskKnownTokens } from "@/lib/ai-yura/tools/secret-shapes";
import { hostOnlyUrls, maskFree, maskShort } from "@/lib/ai-yura/chat/text-mask";

const session = { organization: { id: "o" } } as never;
/** 키 모양 글자를 그대로 적으면 비밀값 검사가 막는다 — 돌 때 만든다. */
const real = (raw: string) => raw.replaceAll("~~", "").replaceAll("@@", "SECRET");
const TOKENS = [
  "xo~~xb-1234567890-0987654321-@@abcdef", "xa~~pp-1-A0-@@abc", "wh~~sec_@@abcdefghijklmnop12345", "sk-~~ant-@@abcdefghijklmnop", "sk-~~@@abcdefghijklmnop12", "sk_~~live_@@12345", "ey~~JhbGciOiJIUzI1NiJ9.@@eyJzdWIi.abc",
  "gh~~p_@@abcdef123456", "github_~~pat_@@abc", "gl~~pat-@@abc", "AI~~za@@abcdef-123_4", "AK~~IA@@ABCDEF1234", "SG~~.@@abcdefghijklmnop.x", "Bearer @@abc123def456", "services/T0AAA/B0BBB/abcd@@", "T0AAA/B0BBB/abcd@@", "/webhooks/12345/@@abc",
  "wh\u200bsec_@@abcdefgh12", "ｘｏｘｂ-1-@@abc",
  "sb_~~secret_@@abcdef12345", "sb~~p_@@0a1b2c3d4e5f", "np~~m_@@aB3dE6gH9jK2", "ya~~29.@@aB3dE6gH9j", "nt~~n_@@aB3dE6gH9jK2", "secret~~_@@aB3dE6gH9jK2mN5pQ8sT1v", "shp~~ss_@@0a1b2c3d4e5f", "xo~~xe.@@-1-aB3dE6gH9j", "Basic @@aB3dE6gH9jK2mN5p==", "123456789:~~AA@@aB3dE6gH9jK2mN5pQ8sT1vW4xY",
  "gh~~p_@@aB3dE6gH9jK2", "h~~f_@@aB3dE6gH9jK2",
  "GOC~~SPX-@@aB3dE6gH9jK2", "AS~~IA@@1234567890", "vc~~p_@@aB3dE6gH9jK2", "lin~~_api_@@aB3dE6gH9jK2", "re~~_@@aB3dE6gH9jK2mN5pQ8", "re~~_aB3dE6gH_@@aB3dE6gH9jK2mN5pQ8",
  "services/TAAAAAA/BBBBBBB/@@aB3dE6gH9jK2", "T0AAAAAA/BBBBBBB/@@aB3dE6gH9jK2",
].map(real);
const ADDRESSES = ["n8n.mycorp.cloud/webhook/@@", "mycorp.cloud/x/@@", "hook.internal.zone/in/@@", "flows.example.tech/@@", "https://n8n.mycorp.cloud/@@", "example.com/a/@@", "my.zz/k/a1@@b2c3d4e5f6"].map(real);
const PLAIN = [
  "Mr.Kim/Ms.Lee", "node.js/react", "report.final/v2.pdf", "3/5", "a.m./p.m.", "e.g.towels/soap", "check.in/check.out", "체크인 2026-12-28 15:00", "TEAM/BOOKING", "TOKYO/BRANCH", "xoxo-Anna",
  "sk-team 회식", "SG.50 달러", "bearer of news", "the bearer responsible", "가족실 👨‍👩‍👧", "！注意！", "수건/services/세탁",
  "TOKYO/BANGKOK/SEOUL", "TEAM/BOOKING/2026", "see /hook/room12 now", "hf_room", "ghi_house", "eyJacket", "secret_santa", "npm_build", "Basic information", "basic accommodation",
  "npm_package_name_long", "basic InternationalCommunication", "re_order_towels_and_sheets", "re_InternationalCommunication", "ASIA", "ASIAPACIFICREGIONBRANCH", "TEAM/BOOKING/internationalization", "vcp_room", "lin_api_notes_for_the_team",
];

beforeEach(() => void (stored.seen.length = 0));

describe("알려진 토큰 — 자유 글 · 짧은 글 · 공용 가리기 모두", () => {
  it.each(TOKENS)("%s", async (token) => {
    const text = `회계 연동 값은 ${token} 이고 내일 바꿔요`;
    for (const [out] of [await maskFree(session, [text]), await maskTexts(session, [text]), (await maskShort(session, [text])).map((item) => item.text)]) {
      expect(out).not.toMatch(/SECRET/);
      expect(out).toMatch(/^회계 연동 값은 .*이고 내일 바꿔요$/);
    }
    expect(stored.seen.join("\n")).not.toMatch(/SECRET/);
  });
  it("띄어쓰기 없는 글에서 토큰만 지우고 뒤 문장은 남긴다", async () => {
    expect(await maskTexts(session, [real("値はxo~~xb-1-@@abcです。次は明日。")])).toEqual(["値は[…]です。次は明日。"]);
  });
});

describe("드문 끝 마디의 주소", () => {
  it.each(ADDRESSES)("%s", async (address) => {
    const text = `연결은 ${address} 로 해요`;
    expect(hostOnlyUrls(text)).not.toMatch(/SECRET/);
    expect((await maskShort(session, [text]))[0]).toMatchObject({ changed: true });
    expect((await maskShort(session, [text]))[0]!.text).not.toMatch(/SECRET/);
    expect((await maskFree(session, [text]))[0]).not.toMatch(/SECRET/);
  });
  it("도메인은 남긴다", () => expect(hostOnlyUrls("장부 n8n.mycorp.cloud/webhook/x1 방")).toBe("장부 n8n.mycorp.cloud/… 방"));
});

it.each(PLAIN)("보통 글은 그대로 — %s", async (text) => {
  expect(hostOnlyUrls(text)).toBe(text);
  expect(await maskFree(session, [{ options: { source: "org" }, text }])).toEqual([text]);
  expect(await maskShort(session, [text])).toEqual([{ changed: false, text }]);
});
/** 번호가 주인인 짧은 글은 앞 단계 규칙(`outside-text.ts`)이 따로 본다 — 여기서 더한 규칙이 번호를 지우지 않는지만 본다. */
it.each(["예약 HMABCD1234 확인", "Mr.Kim/HMABCD1234", "송장 4012-8890-1123-4456 도착", "모델 RAS-X40N2-W", "송장 JD014600003828292837", "요청 123e4567-e89b-12d3-a456-426614174000", "Booking 5839201746", "T100/B200/room301", "sbp_meeting_notes_2026", "Basic RoomCleaningChecklist2026"])("번호를 지우지 않는다 — %s", (text) => {
  expect(hostOnlyUrls(text)).toBe(text);
  expect(maskKnownTokens(text)).toBe(text);
});

describe("아주 긴 글", () => {
  it("같은 앞머리가 이어져도 빠르다", async () => {
    for (const piece of ["sk-", "sk-a", "Bearer ", "bearer a", "/hook/", "T000/B000", "secret_", "Basic ", "eyJ", "1"]) {
      const at = performance.now();
      maskKnownTokens(piece.repeat(60_000 / piece.length));
      expect(performance.now() - at, piece).toBeLessThan(300);
    }
  });
  it("먼저 자르되 자른 자리에 걸린 토큰의 앞부분이 남지 않는다", async () => {
    const token = real("AK~~IA@@ABCDEF1234567");
    // 자르는 자리(20,000자)를 토큰의 모든 글자 사이에 놓아 본다.
    for (let inside = 1; inside < token.length; inside += 1) {
      const [out] = await maskTexts(session, [`${"가 ".repeat(9_980)}${" ".repeat(40 - inside)}${token} 뒤 ${"나 ".repeat(5_000)}`]);
      expect(out!.length).toBeLessThanOrEqual(20_000);
      expect(out, String(inside)).not.toMatch(/AK|나/);
    }
  });
  it("자른 자리에 걸린 등록값 · 전화번호의 앞부분도 남지 않고, 2만 자까지는 끝을 버리지 않는다", async () => {
    stored.secrets = ["sunnyfield4821"];
    for (const secret of ["sunnyfield4821", "080-1234-5678"]) {
      // 자르는 자리(20,000자)와 버리는 자리(그 200자 앞)를 값의 모든 글자 사이에 놓아 본다.
      for (const edge of [20_000, 19_800]) for (let inside = 0; inside <= secret.length; inside += 1) {
        const [out] = await maskTexts(session, [{ options: { source: "org" }, text: `${"가".repeat(edge - inside - 1)} ${secret} ${"나".repeat(3_000)}` }]);
        expect(out!.replace(/[가나 ]|\[?…?\]?/g, ""), `${secret} ${edge} ${inside}`).toBe("");
      }
    }
    stored.secrets = [];
    const whole = `${"가 ".repeat(9_999)}끝.`;
    expect(await maskTexts(session, [whole])).toEqual([whole]);
  });
  it("이름 칸도 새 앞머리를 가리고 긴 글에서 빠르다", () => {
    for (const token of TOKENS) expect(maskConnectionText(`값 ${token} 끝`), token).not.toMatch(/SECRET/);
    for (const piece of ["！", "AKIA", "い", "四", "[…]"]) {
      const at = performance.now();
      maskConnectionText(piece.repeat(20_000));
      expect(performance.now() - at, piece).toBeLessThan(300);
    }
  });
});
