"use client";

import { useEffect, useState, type ComponentProps } from "react";
import { AnnouncementPopup } from "@/components/announcements/announcement-popup";
import { staffPaneDocument } from "@/lib/staff-app";

type Props = Pick<ComponentProps<typeof AnnouncementPopup>, "announcements" | "locale" | "userId">;

/**
 * 웹 홈의 팝업 공지를 네이티브 홈 앞에. 쉬는 동안(웹 탭을 보는 동안) 갖고 있던 목록은 그 탭에서 이미 읽은 공지일 수 있다 —
 * 깨어난 뒤 서버에서 새 목록(다른 배열)이 올 때까지 그리지 않는다(배지의 `createStaffBadgeCourier` 와 같은 규칙).
 * 새로 읽기는 `CompanionBadges` 가 시킨다. 실패하면 새 목록이 오지 않으므로 팝업은 뜨지 않는다.
 */
export function CompanionPopup({ announcements, locale, userId }: Props) {
  const [outdated, setOutdated] = useState<Props["announcements"] | null>(null);

  useEffect(() => {
    const doc = staffPaneDocument();
    const onChange = () => {
      if (doc.visibilityState === "hidden") setOutdated(announcements);
    };
    onChange();
    doc.addEventListener("visibilitychange", onChange);
    return () => doc.removeEventListener("visibilitychange", onChange);
  }, [announcements]);

  if (announcements.length === 0 || announcements === outdated) return null;
  return <AnnouncementPopup announcements={announcements} detailHrefBase="/mobile/announcements" locale={locale} userId={userId} />;
}
