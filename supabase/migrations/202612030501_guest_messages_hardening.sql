-- 손님 메시지 점검 수정(2026-12-03) — 브라우저에서 직접 표를 고치는 칸 권한 회수.
--
-- 202611120002_guest_messages_foundation.sql 은 로그인 사용자(authenticated)에게
--   · guest_conversations 의 status · snooze_until UPDATE
--   · guest_message_channel_state 의 settings · night_pause · credit_reserve · stall_hours UPDATE
-- 칸 권한과 그 칸을 위한 UPDATE 정책 둘을 줬다(「의도」로 남겨 둔 것).
-- 앱은 이 표를 서버 액션(service role)으로만 쓴다 — 대화 상태: src/actions/guest-messages.ts,
-- 설정: src/app/admin/messages/actions.ts. 브라우저 · 사용자 세션 클라이언트에서 이 표를 update 하는 코드는 없다.
-- 그래서 직접 PATCH 로 서버 검사(권한 키 · 값 검사)를 건너뛸 길을 닫는다. SELECT 권한 · 정책은 그대로 둔다.
--
-- 다시 돌려도 안전하다(revoke 는 없는 권한이어도 통과, drop policy if exists).

begin;

revoke update (status, snooze_until) on table public.guest_conversations from authenticated;
revoke update (settings, night_pause, credit_reserve, stall_hours) on table public.guest_message_channel_state from authenticated;
-- 표 전체 UPDATE 가 어디선가 다시 생겼을 때도 닫히게.
revoke update on table public.guest_conversations from public, anon, authenticated;
revoke update on table public.guest_message_channel_state from public, anon, authenticated;

drop policy if exists "guest conversations: repliers can update status" on public.guest_conversations;
drop policy if exists "guest message channel state: managers can update settings" on public.guest_message_channel_state;

commit;
