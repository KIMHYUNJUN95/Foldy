// 빌드 설정(EXPO_PUBLIC_*) 읽기 — 서버 주소 · Supabase 주소 · 공개 키. 회사 이름 · 주소를 코드에 박지 않는다.
// http 는 개발 빌드에서만 받는다(로컬 서버 시험용). 공개 키는 비밀이 아니지만 화면 · 로그에 찍지 않는다.
import { parseHttpUrl } from './urls';

export type AppConfig = { origin: string; supabaseUrl: string; supabaseKey: string };

export type ConfigIssue = 'server_url' | 'supabase_url' | 'supabase_key';

export type ConfigResult = { ok: true; config: AppConfig } | { ok: false; issues: ConfigIssue[] };

export type RawConfig = { serverUrl?: string; supabaseUrl?: string; supabaseKey?: string };

function httpOrigin(value: string | undefined, dev: boolean): string | null {
  const parsed = parseHttpUrl(value);
  if (!parsed) return null;
  if (!dev && !parsed.origin.startsWith('https://')) return null;
  return parsed.origin;
}

export function readConfig(raw: RawConfig, dev: boolean): ConfigResult {
  const origin = httpOrigin(raw.serverUrl, dev);
  const supabaseUrl = httpOrigin(raw.supabaseUrl, dev);
  const supabaseKey = (raw.supabaseKey ?? '').trim();
  const issues: ConfigIssue[] = [];
  if (!origin) issues.push('server_url');
  if (!supabaseUrl) issues.push('supabase_url');
  if (!supabaseKey || /\s/.test(supabaseKey)) issues.push('supabase_key');
  if (!origin || !supabaseUrl || issues.length > 0) return { ok: false, issues };
  return { ok: true, config: { origin, supabaseUrl, supabaseKey } };
}

/** 스토어 주소(선택) — https 만. 아니면 null(단추를 그리지 않는다). */
export function readStoreUrl(value: string | undefined): string | null {
  const url = (value ?? '').trim();
  return parseHttpUrl(url)?.origin.startsWith('https://') ? url : null;
}
