import { describe, expect, it } from "vitest";
import { getDictionary, type Locale } from "@/lib/i18n";

const locales: Locale[] = ["ko", "ja", "en"];
const TRAILING = /(\.{3}|…|[.。])$/;

describe("수리 · 분실물 · 주문 등록 폼 문구", () => {
  it.each(locales)("%s: 같은 자리 표시 글 · 보내는 사람 · 보내기 단추가 있다", (locale) => {
    const d = getDictionary(locale);
    const m = d.maintenance;
    const l = d.lostFound;
    const o = d.mobile.orderForm;

    expect(m.wFrom).toBeTruthy();
    expect(l.wFrom).toBeTruthy();
    expect(o.wFrom).toBeTruthy();

    expect(l.form.buildingPlaceholder).toBe(m.form.buildingPlaceholder);
    expect(o.buildingPlaceholder).toBe(m.form.buildingPlaceholder);
    expect(l.form.roomPlaceholderSelectBuilding).toBe(m.form.roomPlaceholderSelectBuilding);
    expect(l.form.roomPlaceholderSelectRoom).toBe(m.form.roomPlaceholderSelectRoom);
    expect(l.wCategory).toBe(m.wCategory);

    const placeholders = [
      m.form.buildingPlaceholder,
      m.form.roomPlaceholderSelectBuilding,
      m.form.roomPlaceholderSelectRoom,
      m.issueTitlePlaceholder,
      m.descriptionPlaceholder,
      l.memoPlaceholder,
      l.itemNamePlaceholder,
      o.buildingPlaceholder,
      o.reasonPlaceholder,
    ];
    for (const text of placeholders) expect(text).not.toMatch(TRAILING);
  });

  it("보내기 단추 문구가 승인된 안과 같다", () => {
    const ko = getDictionary("ko");
    expect([ko.maintenance.wSubmit, ko.lostFound.wSubmit, ko.mobile.orderForm.wSubmit]).toEqual([
      "수리 신고 보내기",
      "분실물 신고 보내기",
      "주문 요청 보내기",
    ]);
    const en = getDictionary("en");
    expect([en.maintenance.wSubmit, en.lostFound.wSubmit, en.mobile.orderForm.wSubmit]).toEqual([
      "Send repair report",
      "Send lost item report",
      "Send order request",
    ]);
    const ja = getDictionary("ja");
    expect([ja.maintenance.wSubmit, ja.lostFound.wSubmit, ja.mobile.orderForm.wSubmit]).toEqual([
      "修理報告を送る",
      "落とし物の報告を送る",
      "注文リクエストを送る",
    ]);
  });

  it("종류 이름표와 바뀐 종류 이름", () => {
    expect(getDictionary("ko").maintenance.wCategory).toBe("종류");
    expect(getDictionary("ja").lostFound.wCategory).toBe("種類");
    expect(getDictionary("en").lostFound.wCategory).toBe("Type");
    expect(getDictionary("ko").lostFound.categoryLabels.toiletry).toBe("세면용품");
    expect(getDictionary("ja").lostFound.categoryLabels.toiletry).toBe("洗面用品");
    expect(getDictionary("en").lostFound.categoryLabels.toiletry).toBe("Toiletries");
    expect(getDictionary("ko").maintenance.form.categories.cleaning_condition).toBe("청소 상태");
  });
});
