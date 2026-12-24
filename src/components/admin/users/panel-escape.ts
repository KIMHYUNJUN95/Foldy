/**
 * 사람 패널의 Esc 판정(순수 함수) — 안쪽부터: 열린 드롭다운(자기가 받고 전파를 끊는다) → 권한 보기 → 패널.
 * - 확인 창(비활성화 · 삭제 · 단계 바꾸기)이 열려 있으면 패널은 받지 않는다(확인 창이 받는다).
 * - 권한 보기에서 나가기는 저장 중에도 된다(읽기 전용 화면). 패널 자체는 저장 중에 닫지 않는다.
 */
export function panelEscape(input: { permView: boolean; confirmOpen: boolean; saving: boolean }): "perm" | "panel" | null {
  if (input.confirmOpen) return null;
  if (input.permView) return "perm";
  return input.saving ? null : "panel";
}
