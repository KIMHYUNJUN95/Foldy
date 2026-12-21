import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { StartFlow } from "@/components/start-flow";
import { lookupGuestLink } from "@/lib/buildings/link";
import { buildingNameOf } from "@/lib/buildings/model";
import { clientIpOf } from "@/lib/guest/request";
import { getDictionary, LOCALES, type Locale } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n/server";
import { createCheckinServiceClient } from "@/lib/supabase/service";
import { todayTokyo } from "@/lib/tokyo-date";

// 건물 고정 공개 링크(44 FR-W01). 메시지 · QR 이 모두 이 주소를 연다.
// 주소의 손님 링크 id(`public.buildings.guest_link_id`)가 회사와 건물을 정한다. 없는 id 는 404,
// 닫힌 링크(다시 만들어 버린 id · 보관 · 셀프 체크인 끔)는 회사 · 건물을 밝히지 않는 안내 화면.
export const dynamic = "force-dynamic";

function Notice({ title, body }: { title: string; body: string }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-5">
      <h1 className="link-notice-title w-h text-[26px] [text-wrap:balance]">{title}</h1>
      <p className="link-notice-body mt-3 text-[15px] leading-relaxed text-[var(--muted)] [text-wrap:pretty]">{body}</p>
    </main>
  );
}

export default async function BuildingStart({ params }: { params: Promise<{ link: string }> }) {
  const [{ link }, locale, headerList] = await Promise.all([params, getLocale(), headers()]);
  const secret = process.env.CHECKIN_HASH_SECRET;
  if (!secret) throw new Error("CHECKIN_HASH_SECRET 가 없습니다.");

  const found = await lookupGuestLink(createCheckinServiceClient(), link, clientIpOf(headerList), secret, new Date());
  if (found.kind === "unknown") notFound();
  const dict = getDictionary(locale);
  if (found.kind === "limited") return <Notice title={dict.linkClosed.busyTitle} body={dict.linkClosed.busyBody} />;
  if (found.kind === "closed") return <Notice title={dict.linkClosed.title} body={dict.linkClosed.body} />;

  const langPrompts = Object.fromEntries(
    LOCALES.map((option) => {
      const each = getDictionary(option);
      return [option, { prompt: each.lang.prompt, hint: each.lang.hint }];
    }),
  ) as Record<Locale, { prompt: string; hint: string }>;
  const welcomes = Object.fromEntries(LOCALES.map((option) => [option, getDictionary(option).start.welcome])) as Record<
    Locale,
    string
  >;

  return (
    <StartFlow
      link={link}
      buildingName={buildingNameOf(found.building, locale)}
      locale={locale}
      dict={dict}
      langPrompts={langPrompts}
      welcomes={welcomes}
      today={todayTokyo()}
    />
  );
}
