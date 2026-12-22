import type { Locale } from "@/lib/i18n";

const messages = {
  ko: {
    preparing: "사진을 준비하고 있습니다.",
    uploading: "사진을 업로드하고 있습니다.",
    saving: "저장하고 있습니다.",
    invalid: "사진을 첨부하지 못했습니다. 다시 선택하거나 오류를 확인해 주세요.",
    dismiss: "실패한 사진 제외",
    conflict: "다른 변경 사항이 있습니다. 최신 내용을 확인한 뒤 다시 수정해 주세요.",
    reattach: "이전에 선택한 사진을 다시 첨부해 주세요.",
  },
  ja: {
    preparing: "写真を準備しています。",
    uploading: "写真をアップロードしています。",
    saving: "保存しています。",
    invalid: "写真を添付できませんでした。もう一度選択するか、エラーを確認してください。",
    dismiss: "失敗した写真を除外",
    conflict: "変更がありました。最新の内容を確認してから、もう一度編集してください。",
    reattach: "前に選択した写真をもう一度添付してください。",
  },
  en: {
    preparing: "Preparing photos…",
    uploading: "Uploading photos…",
    saving: "Saving…",
    invalid: "Couldn’t attach photos. Select them again or review the error.",
    dismiss: "Skip failed photos",
    conflict: "This task has changed. Review the latest version before editing again.",
    reattach: "Please reattach the photos you selected earlier.",
  },
} satisfies Record<Locale, Record<string, string>>;

export function taskFeedback(locale: string) {
  return messages[locale === "ko" || locale === "ja" ? locale : "en"];
}
