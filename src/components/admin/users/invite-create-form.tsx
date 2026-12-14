"use client";

import { useId, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { AdminDatePicker } from "@/components/admin/shared/admin-date-picker";
import { SegmentedControl } from "@/components/shared/segmented-control";
import { buildInviteName, generateInviteCode } from "@/lib/invite-code-gen";
import { dotDateKey } from "@/lib/users-display";
import { countText } from "@/lib/count-text";

export type InviteCreateOrganization = {
  id: string;
  name: string;
  /** 코드 앞자리를 만드는 데 쓴다 (slug 가 비면 이름). */
  codeSource: string;
};

export type InviteCreateFormCopy = {
  organization: string;
  /** 「단계」 */
  tier: string;
  /** 「고용 형태」 */
  employment: string;
  /** 「나중에 정하기」 */
  employmentLater: string;
  employmentHourly: string;
  employmentSalaried: string;
  autoHint?: string;
  advanced: string;
  regenerate: string;
  autoName: string;
  nameLabel: string;
  codeLabel: string;
  expiresLabel: string;
  maxUsesLabel: string;
  submit: string;
  datePlaceholder: string;
  datePrev: string;
  dateNext: string;
  dateToday: string;
  advancedClose: string;
  /** 「{n}일」 */
  days: string;
  /** 「{n}회」 */
  times: string;
};

type InviteCreateFormProps = {
  /** 서버가 결과를 돌려준다(2026-11-11) — 성공일 때만 폼을 비운다. 배너는 예전처럼 주소 쿼리(`?created=1` · `?error=키`)로 띄운다. */
  action: (formData: FormData) => Promise<{ ok: true } | { ok: false; error: string }>;
  organizations: InviteCreateOrganization[];
  /** 고를 수 있는 단계(서버 판정, 0-J J5 ⑦) — 어드민은 셋, 매니저는 스태프만. */
  tiers: { value: "admin" | "manager" | "staff"; label: string }[];
  /** 고용 형태를 정할 수 있나(어드민 단계만, 결정 5). 아니면 칸을 숨기고 늘 「나중에」(빈 값)로 보낸다. */
  canSetEmployment: boolean;
  /** 도쿄 기준 오늘 (YYYY-MM-DD) — 기본 이름의 날짜와 만료일 하한. */
  today: string;
  /** 서버에서 계산한 기본 만료일. 랜덤이 아니라 하이드레이션 문제는 없다. */
  defaultExpiresAt: string;
  /**
   * 서버에서 미리 만들어 둔 코드. 클라이언트 첫 렌더에서 새로 뽑으면 SSR 결과와 달라져
   * 하이드레이션이 깨지므로, 최초 값은 반드시 서버가 정한다. 이후 재생성은 사용자 조작(조직 변경 /
   * 다시 생성 버튼)에서만 일어난다.
   */
  defaultCode: string;
  /** 처음 고른 조직 — 서버가 지금 조직으로 정한다(pickDefaultInviteOrganization, 2026-11-19). */
  defaultOrganizationId: string;
  defaultMaxUses: number;
  localeTag: string;
};

/**
 * 초대코드 생성 폼 (2026-09-09 재설계).
 *
 * 예전에는 6개 항목을 전부 손으로 채워야 했고, 그래서 조직에는 파트타임용 코드 하나만 만들어져
 * 있었다 — 사무직으로 초대하려면 매번 이름/코드/만료일/횟수를 새로 짜야 했기 때문이다. 이제
 * **조직과 단계만**(0-J J5 ⑦ — 역할 대신 단계, 고용 형태는 어드민만 · 기본 「나중에」) 고르면 나머지는 자동으로 채워지고, 필요할 때만 "세부 설정"을 펼쳐 덮어쓴다.
 */
export function InviteCreateForm({
  action,
  organizations,
  tiers,
  canSetEmployment,
  today,
  defaultExpiresAt,
  defaultCode,
  defaultOrganizationId,
  defaultMaxUses,
  localeTag,
  copy,
}: InviteCreateFormProps & { copy: InviteCreateFormCopy }) {
  const tierLabelId = useId();
  const [organizationId, setOrganizationId] = useState(defaultOrganizationId);
  // 기본은 스태프(가장 흔한 초대) — 고를 수 있는 단계에 없으면 첫 칸.
  const [tier, setTier] = useState(tiers.some((option) => option.value === "staff") ? "staff" : (tiers[0]?.value ?? ""));
  const [employment, setEmployment] = useState("");
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const [code, setCode] = useState(defaultCode);
  const [expiresAt, setExpiresAt] = useState(defaultExpiresAt);
  const [maxUses, setMaxUses] = useState(String(defaultMaxUses));

  // 이름은 사용자가 직접 건드리기 전까지 단계 선택을 따라간다. 한 번이라도 입력하면 그 값을 지킨다.
  const [nameTouched, setNameTouched] = useState(false);
  const [name, setName] = useState("");

  const tierLabel = tiers.find((option) => option.value === tier)?.label ?? "";
  const autoName = buildInviteName(copy.autoName, tierLabel, today);
  const nameValue = nameTouched ? name : autoName;

  function regenerateCode(nextOrganizationId = organizationId) {
    const organization = organizations.find((item) => item.id === nextOrganizationId);
    setCode(generateInviteCode(organization?.codeSource ?? organization?.name ?? ""));
  }

  const [pending, setPending] = useState(false);
  const router = useRouter();
  const pathname = usePathname();

  async function submit(formData: FormData) {
    if (pending) return;
    setPending(true);
    try {
      const result = await action(formData);
      if (!result.ok) {
        // 실패(형식 · 중복 코드 등) — 고칠 수 있게 입력값을 그대로 두고, 배너만 띄운다.
        router.replace(`${pathname}?error=${encodeURIComponent(result.error)}`, { scroll: false });
        return;
      }
      // 같은 코드로 두 번 만들면 중복이라 막힌다 — 성공한 뒤에만 새 코드 · 새 이름으로 비운다(모바일 초대와 같게).
      regenerateCode();
      setNameTouched(false);
      setName("");
      router.replace(`${pathname}?created=1`, { scroll: false });
    } catch {
      /* 네트워크 실패 — 폼은 그대로 두고 다시 누를 수 있게 푼다 */
    } finally {
      setPending(false);
    }
  }

  function handleOrganizationChange(nextId: string) {
    setOrganizationId(nextId);
    regenerateCode(nextId);
  }

  const expiresDays = Math.max(
    0,
    Math.round((Date.parse(`${expiresAt}T00:00:00+09:00`) - Date.parse(`${today}T00:00:00+09:00`)) / 86_400_000),
  );
  const expiresText = expiresAt
    ? `${dotDateKey(expiresAt)} (${countText(copy.days, expiresDays)})`
    : "—";

  // 화이트 리디자인(2026-10-14, 시안 Invite-PC): 이름표 칸 둘(조직 · 역할) → 자동으로 채운 값 요약 → 「세부 설정 바꾸기」로 펼쳐 덮어쓰기.
  return (
    <form action={submit} className="usi-form" aria-busy={pending}>
      <input type="hidden" name="organizationId" value={organizationId} />
      {organizations.length > 1 ? (
      <div className="usi-fd">
        <span className="usi-fd__l" aria-hidden="true">{copy.organization}</span>
        <AdmDropdown
          options={organizations.map((organization) => ({
            value: organization.id,
            label: organization.name,
          }))}
          value={organizationId}
          onChange={handleOrganizationChange}
          placeholder={copy.organization}
          ariaLabel={copy.organization}
        />
      </div>
      ) : null}

      <input type="hidden" name="tier" value={tier} />
      <div className="usi-fd">
        <span className="usi-fd__l" id={tierLabelId}>{copy.tier}</span>
        {tiers.length > 1 ? (
          <SegmentedControl
            fullWidth
            aria-labelledby={tierLabelId}
            options={tiers}
            value={(tier || null) as (typeof tiers)[number]["value"] | null}
            onChange={setTier}
          />
        ) : (
          <b className="usi-fd__v">{tierLabel || "—"}</b>
        )}
      </div>
      <input type="hidden" name="employmentType" value={canSetEmployment ? employment : ""} />
      {canSetEmployment ? (
        <div className="usi-fd">
          <span className="usi-fd__l" aria-hidden="true">{copy.employment}</span>
          <AdmDropdown
            options={[
              { value: "", label: copy.employmentLater },
              { value: "salaried", label: copy.employmentSalaried },
              { value: "hourly", label: copy.employmentHourly },
            ]}
            value={employment}
            onChange={setEmployment}
            placeholder={copy.employmentLater}
            ariaLabel={copy.employment}
          />
        </div>
      ) : null}

      {advancedOpen ? (
        <div className="usi-form" style={{ paddingTop: 12, borderTop: "1px solid #f1f1f4" }}>
          <div className="usi-fd">
            <label htmlFor="usi-name">{copy.nameLabel}</label>
            <input
              id="usi-name"
              name="name"
              value={nameValue}
              onChange={(event) => {
                setNameTouched(true);
                setName(event.target.value);
              }}
              placeholder={autoName}
              autoComplete="off"
            />
          </div>
          <div className="usi-fd" style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <label htmlFor="usi-code">{copy.codeLabel}</label>
            <input id="usi-code" name="code" value={code} spellCheck={false} autoComplete="off" onChange={(event) => setCode(event.target.value)} />
            <button type="button" className="usi-regen" onClick={() => regenerateCode()} title={copy.regenerate} aria-label={copy.regenerate}>
              <RefreshCw aria-hidden="true" />
            </button>
          </div>
          <div className="usi-fd">
            <span className="usi-fd__l" aria-hidden="true">{copy.expiresLabel}</span>
            <AdminDatePicker
              value={expiresAt}
              onChange={setExpiresAt}
              min={today}
              localeTag={localeTag}
              ariaLabel={copy.expiresLabel}
              placeholder={copy.datePlaceholder}
              labels={{
                prevMonth: copy.datePrev,
                nextMonth: copy.dateNext,
                today: copy.dateToday,
              }}
            />
          </div>
          <div className="usi-fd">
            <label htmlFor="usi-max">{copy.maxUsesLabel}</label>
            <input id="usi-max" min={1} type="number" inputMode="numeric" value={maxUses} onChange={(event) => setMaxUses(event.target.value)} />
          </div>
        </div>
      ) : (
        <dl className="usi-sum" style={{ margin: 0 }}>
          <div>
            <dt>{copy.codeLabel}</dt>
            <dd>
              <span className="usi-code">{code}</span>
              <button type="button" className="usi-regen" onClick={() => regenerateCode()} title={copy.regenerate} aria-label={copy.regenerate}>
                <RefreshCw aria-hidden="true" />
              </button>
            </dd>
          </div>
          <div>
            <dt>{copy.nameLabel}</dt>
            <dd>{nameValue}</dd>
          </div>
          <div>
            <dt>{copy.expiresLabel}</dt>
            <dd className="num">{expiresText}</dd>
          </div>
          <div>
            <dt>{copy.maxUsesLabel}</dt>
            <dd className="num">{countText(copy.times, maxUses)}</dd>
          </div>
        </dl>
      )}
      <button type="button" className="usw-link" style={{ alignSelf: "flex-start", padding: 0 }} aria-expanded={advancedOpen} onClick={() => setAdvancedOpen((open) => !open)}>
        {advancedOpen ? copy.advancedClose : copy.advanced}
      </button>

      {/*
        닫혀 있을 때도 값은 hidden 으로 실어 보낸다. 자동 생성값이 서버로 가지 않으면 서버가 다시
        뽑게 되는데, 그러면 화면에 미리 보여준 코드와 실제로 만들어진 코드가 달라진다.
      */}
      {!advancedOpen && <input type="hidden" name="name" value={nameValue} />}
      {!advancedOpen && <input type="hidden" name="code" value={code} />}
      <input type="hidden" name="expiresAt" value={expiresAt} />
      <input type="hidden" name="maxUses" value={maxUses} />

      <button className="usi-submit" disabled={organizations.length === 0 || pending} type="submit">
        {copy.submit}
      </button>
    </form>
  );
}
