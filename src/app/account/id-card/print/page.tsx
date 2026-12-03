import type { Metadata } from "next";
import { redirect } from "next/navigation";
import "@/components/identity/id-card-print.css";
import { IdCardPrintView } from "@/components/identity/id-card-print-view";
import { getDictionary } from "@/lib/i18n";
import { getCurrentAppSession } from "@/lib/session";
import { parsePrintUserIds } from "@/lib/staff-documents/print";
import { canPrintIdDocuments, loadPrintPeople, recordPrint } from "@/lib/staff-documents/print-server";

/**
 * 신분 서류 A4 인쇄(재류카드 R3, docs/product/41 §3-4) — `?u=<사람id,…>` 한 사람당 A4 한 장.
 *
 * 셸 없는 화면(인쇄물에 사이드바 · 탭바가 섞이면 안 된다). `/admin` 아래가 아닌 이유: 폰에서는 미들웨어가 `/admin/*` 를
 * `/mobile` 로 돌려보내는데, 모바일 사용자 관리 상세에서도 한 사람 인쇄를 연다.
 * 권한: 확인 화면과 같은 문(`staff_documents.view` + 사용자 관리) + 같은 조직 활성 멤버 — 다른 조직 · 정지된 사람 id 는
 * 서버가 걸러 「빠짐」 수로만 보인다.
 * 기록 두 가지(2026-12-03 점검 ③): 화면을 그릴 때 `view`(사진 · 카드 내용이 이미 보이므로), 인쇄할 때(버튼 · Ctrl+P) `print`.
 */

type Props = { searchParams?: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata(): Promise<Metadata> {
  const session = await getCurrentAppSession();
  return { title: getDictionary(session?.user.preferredLanguage ?? "ko").idCard.printTitle, robots: { index: false } };
}

export default async function IdCardPrintPage({ searchParams }: Props) {
  const [session, params] = await Promise.all([getCurrentAppSession(), searchParams]);
  const ids = parsePrintUserIds(params?.u);
  if (!session) {
    redirect(`/auth/login?next=${encodeURIComponent(`/account/id-card/print?u=${ids.join(",")}`)}`);
  }
  const copy = getDictionary(session.user.preferredLanguage).idCard;

  if (!(await canPrintIdDocuments(session))) {
    return (
      <main className="icp-msg">
        <p>{copy.printForbidden}</p>
      </main>
    );
  }

  const { people, skipped, printerName } = await loadPrintPeople(session, ids);
  if (people.length > 0) {
    // 열람 기록 — 실패해도 화면은 그린다(인쇄 때 `print` 기록이 다시 시도된다).
    await recordPrint(session, people.map((p) => p.userId), "view").catch((error: unknown) => {
      console.error("[id-card/print] view log failed", error instanceof Error ? error.message : error);
    });
  }
  return (
    <IdCardPrintView
      copy={{
        printCta: copy.printCta,
        printLoading: copy.printLoading,
        printLarge: copy.printLarge,
        printScaleHint: copy.printScaleHint,
        printCount: copy.printCount,
        printSkipped: copy.printSkipped,
        printEmpty: copy.printEmpty,
        printLogFailed: copy.printLogFailed,
        printBack: copy.printBack,
      }}
      printedAt={new Date().toISOString()}
      printerName={printerName}
      people={people}
      skipped={skipped}
    />
  );
}
