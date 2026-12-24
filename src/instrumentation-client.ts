// Next 가 하이드레이션 전에 동기로 실행하는 파일. 화면 코드보다 먼저 붙어야 하는 것만 둔다 — 비동기 · 무거운 일 금지.
import { installImeEscapeGuard } from "@/lib/ime-escape-guard";

installImeEscapeGuard(window);
