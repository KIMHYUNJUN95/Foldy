import { readTaskDraft, storeTaskDraft } from "@/lib/task-mobile-draft";

export function noteDraft(org: string, user: string, task: string) {
  const name = "taskNote:v1:" + JSON.stringify([user, task]);
  function clear() {
    storeTaskDraft(org, name, "1", null);
  }
  function save(body: string, reattach: boolean, noteId?: string) {
    if (!body && !reattach) return clear();
    storeTaskDraft(org, name, "1", { title: body, reattach, noteId });
  }
  function read(saved: readonly { id: string }[]) {
    const draft = readTaskDraft(org, name, "1");
    if (!draft || draft === "stale") return null;
    const id = typeof draft.noteId === "string" ? draft.noteId : undefined;
    if (id && saved.some(entry => entry.id === id)) {
      clear();
      return null;
    }
    return { body: String(draft.title), reattach: draft.reattach === true, id };
  }
  return { clear, save, read };
}
