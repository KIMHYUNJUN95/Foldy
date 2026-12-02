import type { Metadata } from "next";
import { LegalPageShell, resolvePublicLocale } from "@/components/legal/legal-page-shell";
import { OpenSourceLicensesView } from "@/components/legal/open-source-licenses-view";
import { openSourceContent } from "@/lib/legal-content";

type PageProps = { searchParams: Promise<{ lang?: string }> };

export async function generateMetadata({ searchParams }: PageProps): Promise<Metadata> {
  const locale = await resolvePublicLocale((await searchParams).lang);
  return { title: `${openSourceContent[locale].title} · Foldy` };
}

export default async function Page({ searchParams }: PageProps) {
  const locale = await resolvePublicLocale((await searchParams).lang);
  return (
    <LegalPageShell active="licenses" locale={locale}>
      <OpenSourceLicensesView content={openSourceContent[locale]} />
    </LegalPageShell>
  );
}
