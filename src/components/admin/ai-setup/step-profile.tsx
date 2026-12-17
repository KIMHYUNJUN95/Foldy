"use client";

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { X } from "lucide-react";
import { getAiSetupState, saveAiSetupProfile } from "@/actions/ai-setup";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import type { AiSetupProfile, AiSetupState } from "@/lib/ai/setup-types";
import type { Locale } from "@/lib/i18n";
import { Segmented, StepFrame, languageName, setupError, type AiSetupStepContext } from "./ai-setup-parts";
import { AI_REPLY_LANGUAGES, SETUP_TEXT_MAX, cleanProfile, disclosureFor, initialGuestLang, profileBase, profileDirty, profileProblem, profileTouched, sampleLocale, type AiSetupCopy, type AiSetupProfileForm } from "./ai-setup-view";

export type AiSetupSamples = Readonly<Record<Locale, AiSetupCopy["samples"]>>;

export function StepProfile({
  ctx,
  form,
  onForm,
  samples,
}: {
  ctx: AiSetupStepContext;
  /** 저장 전 값과 내가 시작한 저장값 — 다른 단계를 보고 와도 남게 마법사가 들고 있다. 시각은 받은 글자 그대로(Date 로 바꾸면 자릿수를 잃어 늘 stale). */
  form: AiSetupProfileForm;
  onForm: Dispatch<SetStateAction<AiSetupProfileForm>>;
  samples: AiSetupSamples;
}) {
  const { copy, state, readOnly, localeTag } = ctx;
  // 저장을 보내는 동안 글 칸은 readOnly(초점 유지), 고르는 칸은 disabled — 응답이 적던 글을 덮지 않게.
  const locked = readOnly || ctx.saving;
  const p = copy.profile;
  const profile = form.draft;
  const [tried, setTried] = useState(false);
  /** 다른 사람이 먼저 저장한 값 — 고를 때까지 다음으로 가지 않는다. 적던 글은 그대로 둔다. */
  const [conflict, setConflict] = useState<AiSetupState | null>(null);
  const conflictRef = useRef<HTMLDivElement>(null);
  const [previewLang, setPreviewLang] = useState<string | null>(null);

  const problem = profileProblem(profile);
  const nameError = tried && problem === "name";
  const name = (lang: string) => languageName(lang, localeTag);
  const set = (patch: Partial<AiSetupProfile>) => onForm((prev) => ({ ...prev, draft: { ...prev.draft, ...patch } }));
  const shown = previewLang && profile.languages.includes(previewLang) ? previewLang : initialGuestLang(profile.languages, localeTag);
  const sample = samples[sampleLocale(shown)];
  const signature = profile.signature[shown]?.trim();

  const showConflict = () => {
    conflictRef.current?.focus({ preventScroll: true });
    conflictRef.current?.scrollIntoView({ block: "center" });
  };
  // 안내가 그려진 뒤 그 자리로 옮긴다.
  useEffect(() => {
    if (conflict) showConflict();
  }, [conflict]);

  function choose(mine: boolean) {
    if (!conflict) return;
    onForm((prev) => ({ draft: mine ? prev.draft : conflict.profile, base: profileBase(conflict) }));
    setConflict(null);
    document.getElementById("as-name")?.focus();
  }

  const save = () => {
    if (conflict) return showConflict();
    setTried(true);
    if (problem) {
      if (problem === "name") document.getElementById("as-name")?.focus();
      return;
    }
    void ctx.run(async () => {
      const mine = cleanProfile(profile, state.disclosureDefaults);
      const result = await saveAiSetupProfile(mine, form.base.savedAt).catch(() => null);
      let saved = result?.ok ? result.state : null;
      if (result && !result.ok && result.error === "stale") {
        const fresh = await getAiSetupState().catch(() => null);
        if (!fresh?.ok) return ctx.toast(setupError("stale", copy.errors), "error");
        ctx.onState(fresh.state);
        // 저장은 됐는데 응답만 못 받은 뒤 다시 누른 때 — 같은 값이면 저장된 것이다.
        if (profileDirty(mine, fresh.state.profile)) {
          // 적은 것이 없었으면 고를 것도 없다 — 방금 새 값으로 바뀌었으니 보고 다시 누르게 한다.
          if (!profileTouched(form, state.disclosureDefaults)) return ctx.toast(setupError("stale", copy.errors), "error");
          return setConflict(fresh.state);
        }
        saved = fresh.state;
      }
      if (!saved) return ctx.toast(setupError(result && !result.ok ? result.error : undefined, copy.errors), "error");
      ctx.onState(saved);
      onForm({ draft: saved.profile, base: profileBase(saved) });
      await ctx.advance(2, "saved");
    });
  };

  /** 바뀐 칸을 견줄 수 있게 저장된 값을 모두 적는다. */
  const savedSummary = (v: AiSetupProfile) =>
    [
      `${p.name}: ${v.guestDisplayName}`,
      `${p.tone}: ${v.tone === "friendly" ? p.friendly : p.polite}`,
      `${p.emoji}: ${v.emoji ? p.on : p.off}`,
      `${p.langs}: ${v.languages.map(name).join(", ")}`,
      ...v.languages.flatMap((l) => (v.signature[l] ? [`${p.sigFor.replace("{lang}", name(l))}: ${v.signature[l]}`] : [])),
      ...v.languages.flatMap((l) => (v.disclosureText[l] ? [`${p.discFor.replace("{lang}", name(l))}: ${v.disclosureText[l]}`] : [])),
    ].join("\n");

  return (
    <StepFrame ctx={ctx} step={2} title={p.h} lead={p.lead} primary={{ label: copy.next, onClick: save }}>
      {conflict ? (
        <div ref={conflictRef} className="as-conflict as-conflict--page" role="alert" tabIndex={-1}>
          <p className="as-error">{p.conflict}</p>
          <p className="as__sub">{p.conflictSaved}</p>
          <p className="as-conflict__saved">{savedSummary(conflict.profile)}</p>
          <div className="as-conflict__foot">
            <button type="button" className="gm-btn" disabled={ctx.saving} onClick={() => choose(false)}>
              {p.useSaved}
            </button>
            <button type="button" className="gm-btn" disabled={ctx.saving} onClick={() => choose(true)}>
              {p.useMine}
            </button>
          </div>
        </div>
      ) : null}
      <div className="as-two">
        <div>
          <div className="as-field">
            <label className="as-field__label" htmlFor="as-name">
              {p.name}
            </label>
            <input
              id="as-name"
              className="as-input"
              value={profile.guestDisplayName}
              placeholder={p.namePh}
              maxLength={80}
              autoComplete="organization"
              disabled={readOnly}
              readOnly={ctx.saving}
              aria-required="true"
              aria-invalid={nameError || undefined}
              aria-describedby={nameError ? "as-name-error" : undefined}
              onChange={(e) => set({ guestDisplayName: e.target.value })}
            />
            {nameError ? (
              <p className="as-error" id="as-name-error" role="alert">
                {p.needName}
              </p>
            ) : null}
          </div>
          <div className="as-field">
            <span className="as-field__label">{p.tone}</span>
            <Segmented
              name="as-tone"
              label={p.tone}
              value={profile.tone}
              disabled={locked}
              options={[
                { value: "polite", label: p.polite },
                { value: "friendly", label: p.friendly },
              ]}
              onChange={(tone) => set({ tone })}
            />
          </div>
          <div className="as-field">
            <span className="as-field__label">{p.emoji}</span>
            <Segmented
              name="as-emoji"
              label={p.emoji}
              value={profile.emoji ? "on" : "off"}
              disabled={locked}
              options={[
                { value: "off", label: p.off },
                { value: "on", label: p.on },
              ]}
              onChange={(v) => set({ emoji: v === "on" })}
            />
          </div>
          <div className="as-field">
            <span className="as-field__label">{p.langs}</span>
            <div className="as-langs">
              {profile.languages.map((lang) => (
                <span key={lang} className="as-lang">
                  {name(lang)}
                  {readOnly ? null : (
                    <button
                      type="button"
                      aria-label={p.removeLang.replace("{lang}", name(lang))}
                      disabled={ctx.saving || profile.languages.length === 1}
                      onClick={() => set({ languages: profile.languages.filter((l) => l !== lang) })}
                    >
                      <X aria-hidden="true" />
                    </button>
                  )}
                </span>
              ))}
              {readOnly ? null : (
                <AdmDropdown
                  size="sm"
                  disabled={ctx.saving}
                  ariaLabel={p.addLang}
                  placeholder={p.addLang}
                  value=""
                  searchable
                  searchPlaceholder={p.searchLang}
                  noResultLabel={p.noLang}
                  options={AI_REPLY_LANGUAGES.filter((l) => !profile.languages.includes(l)).map((l) => ({ value: l, label: name(l) }))}
                  onChange={(lang) => {
                    if (lang) set({ languages: [...profile.languages, lang] });
                  }}
                />
              )}
            </div>
            <p className="as-field__help">{p.langsHelp}</p>
            {tried && problem === "lang" ? (
              <p className="as-error" role="alert">
                {p.needLang}
              </p>
            ) : null}
          </div>
          <div className="as-field">
            <span className="as-field__label">{p.sig}</span>
            {profile.languages.map((lang) => (
              <div key={lang} className="as-perlang">
                <label htmlFor={`as-sig-${lang}`}>
                  <span aria-hidden="true">{name(lang)}</span>
                  <span className="gm-sr-only">{p.sigFor.replace("{lang}", name(lang))}</span>
                </label>
                <textarea
                  id={`as-sig-${lang}`}
                  className="as-text"
                  lang={lang}
                  rows={1}
                  maxLength={SETUP_TEXT_MAX}
                  disabled={readOnly}
                  readOnly={ctx.saving}
                  value={profile.signature[lang] ?? ""}
                  onChange={(e) => set({ signature: { ...profile.signature, [lang]: e.target.value } })}
                />
              </div>
            ))}
            <p className="as-field__help">{p.sigHelp}</p>
          </div>
          <div className="as-field">
            <span className="as-field__label">{p.disc}</span>
            {profile.languages.map((lang) => (
              <div key={lang} className="as-perlang">
                <label htmlFor={`as-disc-${lang}`}>
                  <span aria-hidden="true">{name(lang)}</span>
                  <span className="gm-sr-only">{p.discFor.replace("{lang}", name(lang))}</span>
                </label>
                <textarea
                  id={`as-disc-${lang}`}
                  className="as-text"
                  lang={lang}
                  rows={1}
                  maxLength={SETUP_TEXT_MAX}
                  disabled={readOnly}
                  readOnly={ctx.saving}
                  placeholder={state.disclosureDefaults[lang] ?? state.disclosureDefaults.en}
                  value={profile.disclosureText[lang] ?? state.disclosureDefaults[lang] ?? ""}
                  onChange={(e) => set({ disclosureText: { ...profile.disclosureText, [lang]: e.target.value } })}
                />
              </div>
            ))}
            <p className="as-field__help">{p.discHelp}</p>
          </div>
        </div>
        <section className="as-preview" aria-labelledby="as-preview-h">
          <h2 id="as-preview-h">{p.preview}</h2>
          {profile.languages.length > 1 ? (
            <Segmented name="as-preview-lang" label={p.previewLang} value={shown} options={profile.languages.map((l) => ({ value: l, label: name(l) }))} onChange={setPreviewLang} />
          ) : (
            <div style={{ height: 12 }} />
          )}
          <div className="as-turn">
            <span className="as-bub__who">{p.guest}</span>
            <div className="as-bub as-bub--guest">{sample.guestQ}</div>
          </div>
          <div className="as-turn as-turn--ai">
            <span className="as-bub__who">{profile.guestDisplayName.trim() || p.aiTag}</span>
            <div className="as-bub as-bub--ai">
              {profile.tone === "friendly" ? sample.aiFriendly : sample.aiPolite}
              {profile.emoji ? " 😊" : ""}
              {signature ? `\n\n${signature}` : ""}
            </div>
          </div>
          <p className="as-preview__note">
            {p.discWhen}
            <br />
            <span lang={shown}>{disclosureFor(shown, profile, state.disclosureDefaults)}</span>
          </p>
          <p className="as-preview__note">{p.previewNote}</p>
        </section>
      </div>
    </StepFrame>
  );
}
