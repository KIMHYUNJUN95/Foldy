import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// 직원 서류 상세 · 대신 올리기 · 근태 정정 요청 다듬기(2026-12-01 docs-corr unslop) — 바뀐 판단을 실제로 그려 본다.
// 서버 액션 · 라우터 · 저장소는 막는다(그리기만 한다).
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/app/account/id-card/actions", () => ({ reviewIdDocument: vi.fn() }));
vi.mock("@/actions/staff-documents", () => ({
  discardStaffIdUpload: vi.fn(),
  prepareStaffIdUpload: vi.fn(),
  saveStaffIdDocumentByAdmin: vi.fn(),
}));
vi.mock("@/lib/supabase/browser", () => ({ getSupabaseBrowserClient: vi.fn() }));
vi.mock("@/app/mobile/attendance/actions", () => ({ createAttendanceCorrectionRequest: vi.fn() }));
vi.mock("@/components/shell/image-lightbox", () => ({ ImageLightbox: () => null }));
vi.mock("@/components/requests/request-image-upload", () => ({ uploadRequestImages: vi.fn() }));
// 날짜 시트 속을 그대로 그려 보려고 공용 시트는 머리 + 내용만 내는 껍데기로 바꾼다.
vi.mock("@/components/shell/bottom-sheet", () => ({
  BottomSheet: ({ header, children }: { header?: React.ReactNode; children: React.ReactNode | ((a: { close: () => void }) => React.ReactNode) }) => (
    <div>
      {header}
      {typeof children === "function" ? children({ close: () => {} }) : children}
    </div>
  ),
}));

const { IdDocumentPanel, isBrokenImage } = await import("@/components/identity/id-document-panel");
const { DatePickerSheet } = await import("@/components/shell/date-picker-sheet");
const { StaffIdUploadForm } = await import("@/components/identity/staff-id-upload-form");
const { AttendanceCorrectionForm } = await import("@/components/attendance/attendance-correction-form");
const { getDictionary } = await import("@/lib/i18n");
const { EMPTY_ID_FIELDS } = await import("@/lib/staff-documents/fields");
type Doc = NonNullable<Parameters<typeof IdDocumentPanel>[0]["doc"]>;

const doc = (over: Partial<Doc> = {}): Doc => ({
  id: "d1",
  kind: "residence_card",
  status: "pending",
  fields: { ...EMPTY_ID_FIELDS, cardNumber: "AB12345678CD", expiresOn: "2028-04-01" },
  editedFields: [],
  ocrUsed: true,
  frontUrl: "https://example.test/front.jpg",
  backUrl: "https://example.test/back.jpg",
  returnReason: null,
  confirmedAt: null,
  confirmedByName: null,
  submittedAt: "2026-11-20T03:00:00Z",
  uploadedByAdmin: false,
  expiryDays: 500,
  ...over,
});

for (const locale of ["ko", "ja", "en"] as const) {
  const d = getDictionary(locale);
  const c = d.idCard;

  describe(`IdDocumentPanel (${locale})`, () => {
    it("확인 전이면 「다시 요청」 + 「확인함」 주 단추, 초록 줄 없음", () => {
      const html = renderToStaticMarkup(<IdDocumentPanel doc={doc()} locale={locale} newCardHref="/x?upload=1" />);
      expect(html).toContain(c.adminConfirm);
      expect(html).toContain("idp__btn--pri");
      expect(html).toContain(c.adminReturn);
      expect(html).not.toContain("idp__ok");
      expect(html).not.toContain(c.upNewCardShort);
    });

    it("확인함이면 주 단추 없음 · 초록 줄(누가 · 언제) · 메타에서 확인 줄 빠짐 · 새 카드 링크", () => {
      const html = renderToStaticMarkup(
        <IdDocumentPanel
          doc={doc({ status: "confirmed", confirmedAt: "2026-11-21T03:00:00Z", confirmedByName: "Haru" })}
          locale={locale}
          newCardHref="/mobile/users/documents/u1?upload=1"
        />,
      );
      // ko 는 단추 「확인함」과 상태 「확인함」이 같은 글자 — 주 단추 클래스로 본다.
      expect(html).not.toContain("idp__btn--pri");
      expect(html).toContain(c.adminReturn);
      expect(html).toContain('class="idp__ok"');
      expect(html.match(/Haru/g) ?? []).toHaveLength(1);
      expect(html).toContain('href="/mobile/users/documents/u1?upload=1"');
      expect(html).toContain(c.upNewCardShort);
    });

    it("확인함이어도 링크를 안 넘기면(PC) 새 카드 단추 없음", () => {
      const html = renderToStaticMarkup(<IdDocumentPanel doc={doc({ status: "confirmed" })} locale={locale} />);
      expect(html).not.toContain(c.upNewCardShort);
      expect(html).not.toContain("idp__btn--pri");
    });

    it("돌려보낸 서류는 메타에 확인한 사람 · 사유가 그대로", () => {
      const html = renderToStaticMarkup(
        <IdDocumentPanel
          doc={doc({ status: "returned", confirmedAt: "2026-11-21T03:00:00Z", confirmedByName: "Haru", returnReason: "blurry" })}
          locale={locale}
        />,
      );
      expect(html).toContain("Haru");
      expect(html).toContain("blurry");
      expect(html).not.toContain("idp__ok");
    });

    it("빈 값은 「—」 + is-empty, 값이 있는 칸은 아님", () => {
      const html = renderToStaticMarkup(<IdDocumentPanel doc={doc()} locale={locale} />);
      expect(html).toContain('<dd class="is-empty">—</dd>');
      expect(html).toContain("<dd>AB12345678CD</dd>");
    });
  });

  describe(`StaffIdUploadForm mobile (${locale})`, () => {
    const html = renderToStaticMarkup(
      <StaffIdUploadForm
        confirmerName="Haru"
        locale={locale}
        onSaved={() => {}}
        target={{ userId: "u1", name: "Kim", kind: "residence_card" }}
        variant="mobile"
      />,
    );
    it("빈 앞 · 뒤 칸은 카드 그림 + 짧은 「찍기」 · 「파일」", () => {
      expect(html.match(/siu__card-ico/g) ?? []).toHaveLength(2);
      expect(html).toContain(c.upCameraShort);
      expect(html).toContain(c.upPickShort);
    });
    it("만료일은 기본 날짜 입력이 아니라 날짜 시트 단추", () => {
      expect(html).not.toContain('type="date"');
      expect(html).toContain("siu__in--date");
      expect(html).toContain(c.upPickDate);
    });
    it("만료일 단추 이름 = 칸 이름 + 고른 날짜(aria-labelledby)", () => {
      const m = html.match(/aria-labelledby="([^"]+)-lbl \1-val"[^>]*class="siu__in siu__in--date"/);
      expect(m).not.toBeNull();
      expect(html).toContain(`id="${m![1]}-lbl"`);
      expect(html).toContain(`id="${m![1]}-val"`);
    });
  });

  describe(`AttendanceCorrectionForm (${locale})`, () => {
    const html = renderToStaticMarkup(
      <AttendanceCorrectionForm locale={locale} myRequests={[]} organizationId="o1" sessionContext={null} sessionId={null} sites={[]} />,
    );
    it("기록 없는 날 안내 · 아래 안내 문구가 새 문장", () => {
      expect(html).toContain(d.attendance.corrSubExceptionShort);
      expect(html).toContain(d.attendance.corrFieldHelper);
    });
    it("내 정정 요청 칸이 폼과 함께 그려진다(폰 · 폴드에서도 보임)", () => {
      expect(html).toContain("corrw-mine");
      expect(html).toContain(d.attendance.corrMyRequests);
    });
  });
}

describe("문구 · CSS 계약", () => {
  it("정정 요청 새 문구(ko · ja · en)", () => {
    expect(getDictionary("ko").attendance.corrSubExceptionShort).toBe("이번 달 · 지난달 근무만 고칠 수 있어요");
    expect(getDictionary("ja").attendance.corrFieldHelper).toBe("管理者が確認したあとで記録に反映されます");
    expect(getDictionary("en").attendance.corrSubExceptionShort).toBe("Only this month and last month");
  });

  const css = readFileSync(path.resolve("src/components/attendance/attendance.css"), "utf8");
  it("사유 칩은 격자(폰 2열 · 600px↑ 3열) · 고른 칸 옅은 보라 + 안쪽 선", () => {
    expect(css).toContain(".att.att--corrw .corrw-chips { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));");
    expect(css).toContain("@media (min-width: 600px) { .att.att--corrw .corrw-chips { grid-template-columns: repeat(3, minmax(0, 1fr)); } }");
    expect(css).toMatch(/\.corrw-chip\.on \{ background: #f1ecfd; color: #5a30cf; font-weight: 600; box-shadow: inset 0 0 0 1\.5px #7a52e6; \}/);
    // 예전 알약(22px) 덮어쓰기가 남아 격자 칸을 다시 둥글게 만들지 않는다.
    expect(css).not.toContain("corrw-chip { height: 44px; border-radius: 22px;");
  });
  it("내 정정 요청은 폰 · 폴드에서 숨기지 않는다", () => {
    expect(css).not.toContain(".att.att--corrw .corrw-mine { display: none; }");
  });
});

describe("사진 만료 — 하이드레이션 전에 실패한 img 도 잡는다", () => {
  it("다 받았는데 크기 0 이면 실패, 받는 중 · 정상 · 없음은 아님", () => {
    expect(isBrokenImage({ complete: true, naturalWidth: 0 })).toBe(true);
    expect(isBrokenImage({ complete: false, naturalWidth: 0 })).toBe(false);
    expect(isBrokenImage({ complete: true, naturalWidth: 640 })).toBe(false);
    expect(isBrokenImage(null)).toBe(false);
  });
});

describe("DatePickerSheet opt-in 연도 넘기기 · 비우기", () => {
  const labels = { title: "T", prevMonth: "PM", nextMonth: "NM", today: "TD", prevYear: "PY", nextYear: "NY", clear: "CLR" };
  const base = { labels, locale: "ko", onClose: () => {}, onSelect: () => {}, today: "2026-12-01" };
  it("기본은 달 넘김만 · 비우기 없음(예전 그대로)", () => {
    const html = renderToStaticMarkup(<DatePickerSheet {...base} value="2026-12-10" />);
    expect(html).toContain('aria-label="PM"');
    expect(html).not.toContain('aria-label="PY"');
    expect(html).not.toContain("CLR");
  });
  it("yearNav · onClear 를 주면 « » 와 「비우기」", () => {
    const html = renderToStaticMarkup(<DatePickerSheet {...base} onClear={() => {}} value="2029-04-01" yearNav />);
    expect(html).toContain('aria-label="PY"');
    expect(html).toContain('aria-label="NY"');
    expect(html).toContain("CLR");
  });
  it("값이 비면 오늘 달을 보이되 고른 날로 칠하지 않는다", () => {
    const html = renderToStaticMarkup(<DatePickerSheet {...base} onClear={() => {}} value="" yearNav />);
    expect(html).not.toContain("is-sel");
    expect(html).toContain('aria-current="date"');
    expect(html).toMatch(/class="dps-clear"[^>]*disabled/);
  });
});

describe("만료일 시트 문구(ko · ja · en)", () => {
  it("연도 넘기기 · 비우기 키가 세 언어 모두 있다", () => {
    for (const locale of ["ko", "ja", "en"] as const) {
      const c = getDictionary(locale).idCard;
      expect(c.upPrevYear).toBeTruthy();
      expect(c.upNextYear).toBeTruthy();
      expect(c.upClearDate).toBeTruthy();
    }
  });
});
