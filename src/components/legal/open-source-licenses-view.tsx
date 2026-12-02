import { readFileSync } from "node:fs";
import path from "node:path";
import data from "@/lib/legal/open-source-licenses.json";
import type { OpenSourceContent } from "@/lib/legal-content";

// 수정하지 않은 GNU 원문. 서버에서만 읽는다(정적 경로라 빌드 추적에 잡힌다).
const LGPL_TEXT = readFileSync(path.join(process.cwd(), "src/lib/legal/lgpl-3.0.txt"), "utf8");

type Pkg = (typeof data.packages)[number];

/** 오픈소스 라이선스 본문. 목록은 `npm run licenses:generate` 결과(JSON)에서 읽는다 — 이름 · 전문은 번역하지 않는다. */
export function OpenSourceLicensesView({ content }: { content: OpenSourceContent }) {
  const lgpl = data.packages.filter((p) => p.lgpl);
  return (
    <article>
      <h1 className="text-[24px] font-extrabold tracking-[-0.02em]">{content.title}</h1>
      <p className="mt-4 text-[14.5px] leading-7 text-foreground">{content.summary}</p>

      <section className="mt-6" id="lgpl">
        <h2 className="text-[16px] font-semibold tracking-[-0.01em]">{content.lgplHeading}</h2>
        {content.lgplParagraphs.map((paragraph) => (
          <p className="mt-2 text-[14px] leading-7 text-slate-700" key={paragraph}>
            {paragraph}
          </p>
        ))}
        <h3 className="mt-3 text-[13.5px] font-semibold">{content.lgplLinksHeading}</h3>
        <ul className="mt-1.5 list-disc space-y-1 pl-5 text-[14px] leading-7">
          {content.lgplLinks.map((link) => (
            <li key={link.href}>
              <a className="break-all text-primary underline-offset-2 hover:underline" href={link.href} rel="noreferrer" target="_blank">
                {link.label}
              </a>
            </li>
          ))}
        </ul>
        <details className="mt-3">
          <summary className="cursor-pointer text-[13px] font-semibold text-primary">{content.viewText}</summary>
          <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/40 p-3 text-[12px] leading-5 text-slate-700">
            {LGPL_TEXT}
          </pre>
        </details>
        {lgpl.map((pkg) => (
          <PackageRow content={content} key={pkg.name} pkg={pkg} />
        ))}
      </section>

      <section className="mt-8" id="all">
        <h2 className="text-[16px] font-semibold tracking-[-0.01em]">{content.allHeading}</h2>
        <p className="mt-2 text-[14px] leading-7 text-slate-700">{content.allSummary}</p>
        <div className="mt-2 border-b-[0.5px] border-[color:var(--separator)]">
          {data.packages.map((pkg) => (
            <PackageRow content={content} key={pkg.name} pkg={pkg} />
          ))}
        </div>
      </section>
    </article>
  );
}

function PackageRow({ pkg, content }: { pkg: Pkg; content: OpenSourceContent }) {
  return (
    <details className="border-t-[0.5px] border-[color:var(--separator)] py-3">
      <summary className="flex cursor-pointer flex-wrap items-baseline gap-x-2 text-[14px] font-semibold marker:content-none">
        <span className="break-all">{pkg.name}</span>
        <span className="text-[12.5px] font-medium text-muted-foreground">
          {pkg.version} · {pkg.license}
        </span>
        {pkg.lgpl && (
          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11.5px] font-semibold text-primary">
            {content.lgplBadge}
          </span>
        )}
      </summary>
      <dl className="mt-2 space-y-1 text-[13px] text-slate-700">
        <div>
          <dt className="inline font-semibold">{content.licenseLabel}: </dt>
          <dd className="inline">{pkg.license}</dd>
        </div>
        {pkg.repository && (
          <div>
            <dt className="inline font-semibold">{content.sourceLabel}: </dt>
            <dd className="inline">
              <a className="break-all text-primary underline-offset-2 hover:underline" href={pkg.repository} rel="noreferrer" target="_blank">
                {pkg.repository}
              </a>
            </dd>
          </div>
        )}
      </dl>
      <details className="mt-2">
        <summary className="cursor-pointer text-[13px] font-semibold text-primary">{content.viewText}</summary>
        {pkg.licenseText ? (
          <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/40 p-3 text-[12px] leading-5 text-slate-700">
            {pkg.licenseText}
          </pre>
        ) : (
          <p className="mt-2 text-[13px] text-muted-foreground">{content.noText}</p>
        )}
      </details>
    </details>
  );
}
