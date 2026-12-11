-- 단계 N2 검사 6 — 웹 푸시 구독 · 앱 기기 토큰: authenticated 직접 쓰기(insert · update) 회수.
-- 저장은 서버 액션(src/actions/push-subscriptions.ts)이 주소 · 키 검사 · 사람당 10개 상한을 확인한 뒤 서비스 롤로만 한다 —
-- 브라우저가 Supabase 로 바로 써서 그 검사를 건너뛰지 못하게. 읽기(select) · 지우기(delete) 는 본인 줄 정책 그대로 남긴다.
-- device_push_tokens 는 아직 쓰는 곳이 없다(RN R3 에서 서버 API 로 쓸 예정) — 같은 방식으로 미리 막는다.
-- 문서: docs/engineering/05-rls-permissions.md (push_subscriptions 줄)

revoke insert, update on public.push_subscriptions from authenticated;
revoke insert, update on public.device_push_tokens from authenticated;
