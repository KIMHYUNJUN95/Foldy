/**
 * 회사를 지울 때 함께 지우는 저장소 버킷 — 모두 첫 폴더가 회사 id 다(`{회사 id}/…`).
 * 새 버킷을 만들면 여기 두 목록 중 하나에 넣는다(시험 `organization-files-purge.test.ts` 가 마이그레이션과 비교한다).
 */
export const ORGANIZATION_FILE_BUCKETS = [
  "announcement-images",
  "board-attachments",
  "guest-message-media",
  "knowledge-sources",
  "recruit-resumes",
  "request-images",
  "staff-documents",
  "transport-receipts",
] as const;

/**
 * 지우지 않는 버킷. `checkin-documents` 는 숙박자 명부의 여권 · 얼굴 파일이라 보관 기한(`checkin.stays.retain_until`)이 있고,
 * `checkin` 표는 회사를 지워도 CASCADE 로 지워지지 않는다 — 셀프 체크인의 보관 기한 정리가 파일과 줄을 함께 지운다.
 */
export const RETAINED_FILE_BUCKETS = ["checkin-documents"] as const;
