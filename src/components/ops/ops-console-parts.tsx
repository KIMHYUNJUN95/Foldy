"use client";

import { useCallback, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import type { OpsConsoleActionError } from "@/app/ops/console-actions";
import type { OpsConsoleCopy } from "@/components/ops/ops-shell";

export type OpsOrgOption = { id: string; name: string };

/** 회사 고르기 — 「회사 이름으로 찾기」. 고르면 주소의 `?org=` 만 바꾼다(다른 걸러 내기 값은 그대로). */
export function OpsOrgPicker({
  copy,
  organizations,
  value,
  allLabel,
  param = "org",
}: {
  copy: OpsConsoleCopy;
  organizations: readonly OpsOrgOption[];
  value: string;
  /** 주면 맨 위에 「모든 회사」(값 "") 줄. */
  allLabel?: string;
  param?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const options = [
    ...(allLabel ? [{ value: "", label: allLabel }] : []),
    ...organizations.map((org) => ({ value: org.id, label: org.name })),
  ];
  return (
    <AdmDropdown
      ariaLabel={copy.pickCompanyAria}
      keepFirst={Boolean(allLabel)}
      noResultLabel={copy.noCompanyMatch}
      onChange={(next) => {
        const query = new URLSearchParams(params.toString());
        if (next) query.set(param, next);
        else query.delete(param);
        query.delete("id");
        const qs = query.toString();
        router.push(qs ? `${pathname}?${qs}` : pathname);
      }}
      options={options}
      placeholder={copy.pickCompany}
      searchable
      searchPlaceholder={copy.pickCompany}
      value={value}
      wide
    />
  );
}

export function opsErrorText(copy: OpsConsoleCopy, error: OpsConsoleActionError): string {
  switch (error) {
    case "forbidden":
      return copy.errForbidden;
    case "invalid":
      return copy.errInvalid;
    case "not_found":
      return copy.errNotFound;
    case "org_not_empty":
      return copy.errOrgNotEmpty;
    case "slug_taken":
      return copy.errSlugTaken;
    case "rate_limited":
      return copy.errRateLimited;
    case "already_open":
      return copy.errAlreadyOpen;
    case "expired":
      return copy.errExpired;
    default:
      return copy.errFailed;
  }
}

/** 결과 알림 한 줄(같은 자리에 하나씩). */
export function useOpsToast() {
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const show = useCallback((text: string) => setToast({ id: Date.now(), text }), []);
  const dismiss = useCallback(() => setToast(null), []);
  return { toast, show, dismiss };
}
