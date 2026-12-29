/** 손님용 안내 글에서 비밀 이야기 문장을 통째로 숨긴다 — 문서 51c 「Y5-9b 에서 정한 세부」. 로더를 지나는 전체 차례는 `yura-activity-checkin-real.test.ts` 가 같은 예문으로 본다. */
import { describe, expect, it } from "vitest";

import { maskGuideText } from "@/lib/ai-yura/tools/guide-mask";
import { GUIDE_BLOCKS, GUIDE_KEPT, GUIDE_NOTICES, GUIDE_OVER, GUIDE_PARTLY, GUIDE_SECRETS } from "./yura-guide-examples";

describe("안내 글의 비밀 이야기", () => {
  it.each([...GUIDE_SECRETS, ...GUIDE_BLOCKS, ...GUIDE_OVER])("숨김 — %s", (text) => expect(maskGuideText(text)).toBe("[…]"));
  it.each(GUIDE_PARTLY)("일부 숨김 — %s", (text, left) => expect(maskGuideText(text)).toBe(left));
  it.each([...GUIDE_KEPT, ...GUIDE_NOTICES, GUIDE_NOTICES.join("\n")].filter((text) => !text.includes("://")))("그대로 — %s", (text) => expect(maskGuideText(text)).toBe(text));
  it("비밀 이야기는 문단 끝까지 숨기고, 보통 문장으로 시작하는 다음 문단에서 멈춘다", () => {
    expect(maskGuideText("3층으로 오세요. 현관 비밀번호는 1234 입니다. 엘리베이터를 타세요.\n주차는 뒤쪽입니다.\n\n체크아웃 때는 문을 닫아 주세요.")).toBe("3층으로 오세요.[…]\n\n체크아웃 때는 문을 닫아 주세요.");
    expect(maskGuideText("WiFi\n\n1F: Ocean / sunny\n\n| 2F | moon |\n\n쓰레기는 매일 아침 버려 주세요.\n\n- 수건은 욕실에")).toBe("[…]\n\n쓰레기는 매일 아침 버려 주세요.\n\n- 수건은 욕실에");
  });
  it("같은 문단의 앞 문장은 뜻 모를 숫자가 있을 때만 숨긴다", () => {
    expect(maskGuideText("역에서 5분입니다. 먼저 48 입니다. 그것이 비밀번호입니다.")).toBe("역에서 5분입니다.[…]");
    expect(maskGuideText("바다하늘 입니다. 위의 말이 비밀번호입니다.")).toBe("[…]");
  });
  it("번지는 주소의 첫 번호에만", () => {
    expect(maskGuideText("주소: 荒木町3-12")).toBe("주소: 荒木町3-12");
    expect(maskGuideText("주소: 荒木町3-12, 48-21")).toBe("[…]");
  });
  it("빈 글 · 줄바꿈은 그대로", () => {
    for (const text of ["", "\n", "역에서 5분\n\n편의점 옆…"]) expect(maskGuideText(text)).toBe(text);
  });
  it("긴 글에서도 빠르다", () => {
    for (const piece of ["비밀번호 ", "1", "1 ", "1,", "1,000", "20", "3-", "공 ", "# ", "a1", "「", "one ", "。", "주소 1-", "¥1"]) {
      const at = performance.now();
      maskGuideText(piece.repeat(20_000 / piece.length));
      expect(performance.now() - at, piece).toBeLessThan(400);
    }
  });
});
