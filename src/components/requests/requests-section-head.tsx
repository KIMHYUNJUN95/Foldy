import Link from "next/link";
import { ShoppingBag, ShoppingCart, Wrench } from "lucide-react";
import "@/components/requests/requests-list.css";

/**
 * 요청 화면 머리(큰 제목 · 한 줄 · 바로가기 타일 셋) — 요청 목록과 리넨 탭 화면(`/mobile/linen-return`, 0-H 3/4)이 같이 쓴다.
 * 탭을 바꿔도 머리가 그대로라 같은 화면 안에서 탭만 바뀐 것처럼 보인다.
 */
export function RequestsSectionHead({
  copy,
}: {
  copy: { title: string; sub: string; lost: string; maintenance: string; order: string };
}) {
  return (
    <>
      {/* 제목 · 한 줄 → 옅은 타일 셋(2026-11-27 unslop: 아이콘 옆 글자, 긴 말은 칸 안 두 줄). */}
      <div className="rqw-head">
        <h1>{copy.title}</h1>
        <p>{copy.sub}</p>
      </div>
      <div className="rqw-quick">
        <Link href="/mobile/lost-found/new">
          <ShoppingBag aria-hidden="true" />
          <span>{copy.lost}</span>
        </Link>
        <Link href="/mobile/maintenance/new">
          <Wrench aria-hidden="true" />
          <span>{copy.maintenance}</span>
        </Link>
        <Link href="/mobile/requests/orders/new">
          <ShoppingCart aria-hidden="true" />
          <span>{copy.order}</span>
        </Link>
      </div>
    </>
  );
}
