import { browserLocalStorage, browserSessionStorage, readOrgItem, removeOrgItem, writeOrgItem } from "@/lib/org-storage";

export const TASK_DRAFT_TTL = 24 * 60 * 60 * 1000;
export function taskDraftName(userId: string, taskId?: string, projectId?: string, sectionId?: string, directive = false, seed = "") {
  return "taskDraft:v2:" + JSON.stringify([userId, taskId, projectId, sectionId, directive]) + (seed ? ":" + seed : "");
}

export function readTaskDraft(org: string, name: string, version: string, now = Date.now()) {
  const storage = browserLocalStorage() ?? browserSessionStorage();
  const raw = readOrgItem(storage, org, name);
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    if (typeof data.savedAt === "number" && data.savedAt <= now && now - data.savedAt < TASK_DRAFT_TTL) {
      if (data.version !== version) return "stale";
      if (typeof data.value?.title === "string") return data.value as Record<string, unknown>;
    }
  } catch { /* 손상된 초안은 버린다. */ }
  removeOrgItem(storage, org, name);
  return null;
}

export function storeTaskDraft(org: string, name: string, version: string, value: object | null) {
  const storage = browserLocalStorage() ?? browserSessionStorage();
  if (!value) removeOrgItem(storage, org, name);
  else writeOrgItem(storage, org, name, JSON.stringify({ savedAt: Date.now(), version, value }));
}
