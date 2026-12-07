-- 게시판 첨부(board-attachments) 읽기 — 지운 글의 첨부는 막는다(2026-12-07, 2026-11-26 보안 점검 「낮음」).
--
-- 게시글 지우기는 소프트 삭제다(`board_posts.deleted_at`, `deleteBoardPost` · 신고 처리). 파일은 저장소에 그대로 남는다.
-- 앱은 서명 주소를 서버(service role)에서만 만들고 지운 글이면 거절한다(`getBoardAttachmentDownloadUrl`). 그런데 202606250001 의
-- 읽기 정책은 「그 조직 활성 멤버」만 봐서, 같은 조직 사람이 사용자 키로 저장소 API(createSignedUrl · download · list)를 직접 부르면
-- 지운 글의 첨부를 계속 받을 수 있었다(경로 = {org}/{post}/{uuid}.{ext}, 경로는 지우기 전 화면에서 알 수 있다).
--
-- 바꾼 것: 읽기 = 활성 멤버 AND ( 지우지 않은 같은 조직 글의 폴더 OR 내가 1시간 안에 올린 파일 ).
--   · 두 번째 갈래는 글 저장 실패 때 브라우저가 방금 올린 내 파일을 되지우는 `removeBoardUploads` 용이다 — storage remove() 는
--     읽기 정책으로 보이는 행만 지운다(202611240001 request-images 와 같은 까닭 · 같은 1시간).
--   · 올리기 · 지우기 정책은 그대로 둔다.
-- 202606250001 은 운영 적용됨 — 고치지 않고 여기서 정책만 바꾼다.
--
-- 되돌리기:
--   drop policy if exists "board attachments: members can read live post files" on storage.objects;
--   그리고 202606250001 의 "board attachments: org members can read" 블록을 다시 실행.
--
-- 확인 SQL(읽기만):
--   select policyname, qual from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'board attachments%';
--   -- 기대: 읽기(SELECT) 정책은 "board attachments: members can read live post files" 하나, qual 에 deleted_at is null

drop policy if exists "board attachments: org members can read" on storage.objects;
drop policy if exists "board attachments: members can read live post files" on storage.objects;

create policy "board attachments: members can read live post files"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'board-attachments'
    and exists (
      select 1 from public.memberships m
      where m.organization_id::text = split_part(name, '/', 1)
        and m.user_id = (select auth.uid())
        and m.status = 'active'
    )
    and (
      exists (
        select 1 from public.board_posts p
        where p.id::text = split_part(name, '/', 2)
          and p.organization_id::text = split_part(name, '/', 1)
          and p.deleted_at is null
      )
      or (
        owner_id = (select auth.uid())::text
        and created_at > now() - interval '1 hour'
      )
    )
  );
