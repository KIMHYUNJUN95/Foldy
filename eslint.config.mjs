import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import { orgScopePlugin } from "./eslint-rules/org-scope.mjs";
import { tenantBuildingNamesRule } from "./eslint-rules/no-tenant-building-names.mjs";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // PMS 0-F 4단계: 조직 소유 표를 조직 조건 없이 쓰면 오류(문서 17 §3-3 2번). 가드 테스트와 같은 검사기 · 허용 목록을 읽는다.
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/**/__tests__/**", "src/**/*.test.{ts,tsx}", "src/lib/org-scope/**"],
    plugins: { foldy: orgScopePlugin },
    rules: { "foldy/org-scoped-service-query": "error" },
  },
  // PMS 0-D ②: 고객 회사 건물 이름 · 키를 코드에 박지 않는다(CLAUDE.md 규칙 11) — 건물 카탈로그에서 읽는다.
  // 예외: 테스트 · 옛 표기 맞추기(결정 5) · 사전(i18n — 남은 항목 문서 17c §②).
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/**/__tests__/**",
      "src/**/*.test.{ts,tsx}",
      "src/lib/room-label-normalization.ts",
      "src/lib/i18n.ts",
      // 첫 고객 전용 옛 형식(회사별 칸이 아직 없음 — 방 코드 접두어 · 메시지 이름 · 급여 엑셀 요약 코드). 회사 설정으로 옮기는 건
      // 후속(문서 17c §② 「남긴 것」 · 19 B13). 이 목록에 새 파일을 더하지 않는다.
      "src/lib/automation/data.ts",
      "src/lib/automation/messages.ts",
      "src/lib/attendance-user-payroll-export.ts",
    ],
    plugins: { "foldy-tenant": { rules: { "no-tenant-building-names": tenantBuildingNamesRule } } },
    rules: { "foldy-tenant/no-tenant-building-names": "error" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Dev-only Node.js scripts — not subject to Next.js/TS lint rules
    "scripts/**",
    // 디자인 핸드오프 산출물(standalone HTML + 그 자산). git 추적 대상도 아니고 앱 코드도
    // 아닌데 린트에 잡혀 경고 5건을 내고 있었다 — 그 경고는 고칠 대상이 아니라 소음이다.
    ".handoff/**",
    // Capacitor 네이티브 프로젝트(iOS · Android). 안의 JS 는 Capacitor 가 복사해 넣는 생성물이다(2026-10-06).
    "android/**",
    "ios/**",
    // 세션별 작업 트리(.claude/worktrees/*) — 저장소 사본 + 각자의 .next 라 본 저장소 린트에 29만 건이 섞였다(2026-11-01).
    ".claude/**",
    // 셀프 체크인 독립 앱(apps/checkin · apps/checkin-kiosk) — 자기 설정으로 따로 린트 · 빌드한다(2026-11-02, 16 §2).
    "apps/**",
  ]),
]);

export default eslintConfig;
