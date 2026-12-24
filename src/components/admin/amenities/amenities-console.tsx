"use client";

import { KbEquipmentView } from "@/components/admin/knowledge-base/kb-equipment";
import { ADMIN_TOAST_ERROR_MS, AdminToast, useAdminToast } from "@/components/admin/shared/admin-toast";
import type { Locale } from "@/lib/i18n";
import { kbEquipmentDictionary } from "@/lib/kb-equipment-i18n";

/** 설정 › 숙소 정보 › 편의시설 — 표에 토스트를 붙인 껍데기(`.gm-root` 는 표가 쓰는 색 토큰). */
export function AmenitiesConsole({ locale, baseLang, languages }: { locale: Locale; baseLang: string; languages: readonly string[] }) {
  const { toast, showToast, showActionToast, dismiss, setPaused } = useAdminToast();
  return (
    <div className="gm-root eq-page">
      <KbEquipmentView
        locale={locale}
        baseLang={baseLang}
        languages={languages}
        loadingLabel={kbEquipmentDictionary[locale].loading}
        toasts={{
          show: (message, tone) => (tone === "error" ? showToast(message, false, ADMIN_TOAST_ERROR_MS) : showToast(message)),
          action: (message, label, onAction, ms) => showActionToast(message, { label, onAction }, ms),
        }}
      />
      {toast ? <AdminToast message={toast.message} action={toast.action} onDismiss={dismiss} onPauseChange={setPaused} /> : null}
    </div>
  );
}
