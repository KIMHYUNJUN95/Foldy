"use client";

import { useOptimistic, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setOpsOrganizationFeature } from "@/app/ops/console-actions";
import { opsErrorText, useOpsToast } from "@/components/ops/ops-console-parts";
import type { OpsConsoleCopy } from "@/components/ops/ops-shell";
import { ResultToast } from "@/components/service-pause/ops-service-pause-console";
import { FEATURE_KEYS, FEATURE_REGISTRY, type FeatureKey } from "@/config/features";
import type { OpsLocale } from "@/lib/ops-console";

export type OpsFeatureLogLine = { id: string; time: string; text: string };

/** 회사 하나의 기능 스위치(FEATURE_KEYS 한 줄씩) + 바꾼 기록. 켜고 끄기는 ops_set_organization_feature RPC. */
export function OpsFeaturesConsole({
  copy,
  locale,
  organizationId,
  organizationName,
  enabled,
  log,
}: {
  copy: OpsConsoleCopy;
  locale: OpsLocale;
  organizationId: string;
  organizationName: string;
  enabled: Record<FeatureKey, boolean>;
  log: OpsFeatureLogLine[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [state, setOptimistic] = useOptimistic(enabled, (current, change: { key: FeatureKey; on: boolean }) => ({ ...current, [change.key]: change.on }));
  const { toast, show, dismiss } = useOpsToast();

  const toggle = (key: FeatureKey) => {
    const next = !state[key];
    startTransition(async () => {
      setOptimistic({ key, on: next });
      const result = await setOpsOrganizationFeature(organizationId, key, next);
      if (result.ok) {
        show((next ? copy.featureOnToast : copy.featureOffToast).replace("{feature}", copy.featureNames[key]).replace("{company}", organizationName));
        router.refresh();
      } else {
        show(opsErrorText(copy, result.error));
      }
    });
  };

  return (
    <div className="opc" lang={locale}>
      <section className="opc__sec">
        <p className="opc__lede">{copy.featuresHelp}</p>
        <ul className="opc__list">
          {FEATURE_KEYS.map((key) => {
            const needs = FEATURE_REGISTRY[key].requires ?? [];
            const blocked = needs.some((dep) => !state[dep]);
            return (
              <li className="opc__item" key={key}>
                <div className="opc__item-main">
                  <p className="opc__item-t">{copy.featureNames[key]}</p>
                  <p className="opc__item-d">{blocked && state[key] ? copy.requiresTasks : copy.featureDescs[key]}</p>
                </div>
                <button
                  aria-checked={state[key]}
                  aria-label={copy.featureOnAria.replace("{feature}", copy.featureNames[key])}
                  className={`switch${state[key] ? " on" : ""}`}
                  disabled={pending}
                  onClick={() => toggle(key)}
                  role="switch"
                  type="button"
                >
                  <span aria-hidden="true" className="switch__k" />
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="opc__sec">
        <h2 className="opc__h2">{copy.historyTitle}</h2>
        {log.length === 0 ? (
          <p className="opc__note">{copy.historyEmpty}</p>
        ) : (
          <ul className="opc__log">
            {log.map((line) => (
              <li key={line.id}>
                <span>{line.text}</span>
                <time>{line.time}</time>
              </li>
            ))}
          </ul>
        )}
      </section>

      {toast ? <ResultToast key={toast.id} onDismiss={dismiss} text={toast.text} /> : null}
    </div>
  );
}
