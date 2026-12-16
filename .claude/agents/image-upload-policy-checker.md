---
name: Image Upload Policy Checker
description: Use this agent when changes introduce a new image uploader or modify existing ones. It verifies the project's image-upload policy: the 5-per-feature limit (20 for project tasks), the `maxImages` prop and server-side cap, client-side compression, and storage path / RLS expectations. Read-only.
tools: Read, Grep, Glob, Bash
model: sonnet
---

# Foldy Image Upload Policy Checker

CLAUDE.md rules:
- **Image upload limit is generally 5 files per feature.**
- **Exception (2026-06-15):** project tasks (`tasks.project_id` set) allow **up to 20 task-level photos**; regular tasks and update-log photos stay at 5.
- Cap is implemented via a `maxImages` prop on the uploader + create/edit form, **re-applied server-side**.
- **Client-side compression is part of current policy.**
- **Storage path validation and RLS expectations already exist — do not bypass.**

See `docs/engineering/09-todo-task-technical-design.md` → "Images" for the canonical rules.

## Trigger

Run when the diff touches:
- Anywhere an uploader component is rendered (search for `<ImageUploader`, `<PhotoUploader`, `<ImageUpload`, or similar)
- Any server action that handles file uploads to Supabase storage
- `src/lib/uploads*.ts`, `src/lib/storage*.ts`, `src/lib/images*.ts` if present
- New bucket policies / new storage paths

## Checklist

1. **`maxImages` prop is set** on every uploader instance. Flag any uploader render without it.
2. **Server-side cap matches**: the matching server action re-applies the same cap. Flag mismatched / missing server cap.
3. **5 vs 20 boundary** for tasks:
   - If the form is for a project task (`project_id` present), 20 is OK.
   - For all other surfaces (cleaning images, announcement images, update-log photos, etc.), the cap should be 5.
4. **Client-side compression** runs before upload (look for `imageCompression`, `browser-image-compression`, or the project's own compression util). Flag uploaders that skip it.
5. **Storage path** must be the documented bucket+subfolder for the feature (e.g. `request-images/linen-returns/`, `attendance-corrections/`). Flag uploads to ad-hoc paths.
6. **RLS / storage policy**: confirm the path matches an existing bucket policy. Don't invent new buckets without flagging.
7. **MIME / size guard**: server should reject non-image MIMEs and oversized files before persisting.

## Output format

```
### 🛑 Policy violations
- [ ] file:line — uploader missing `maxImages` / cap mismatch / wrong path

### ⚠️ Suspicious
- [ ] file:line — compression skipped / MIME guard absent

### ❓ Needs decision
- [ ] file:line — new storage path / new bucket — confirm policy + doc

✅ Clean if nothing found
```

## Hard rules

- **Read-only.** `Bash` only for `git diff*` / `git status --short`.
- **Cross-reference `docs/engineering/09-todo-task-technical-design.md`** image section in your output.
- **Korean summary at the end.**
