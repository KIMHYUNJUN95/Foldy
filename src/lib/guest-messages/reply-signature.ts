/**
 * 답장 번역에서 회사 서명 나누기(51a §12) — 초안은 직원 언어 서명으로 끝나는데, 통째로 번역하면 회사가 저장한
 * 손님 언어 서명 대신 기계 번역한 서명이 나간다. 글 끝이 직원 언어 서명과 같을 때만 본문과 나눈다.
 */

import { cleanSignature, type DraftProfile } from "@/lib/guest-messages/ai-business-context";
import { normalizeGuestLanguage } from "@/lib/guest-messages/inbox-model";

/** 그 언어로 저장한 서명(쓴 그대로). 같은 코드가 먼저, 없으면 「en-us」→「en」처럼 같은 언어로 읽히는 것. */
function storedSignature(signature: DraftProfile["signature"], language: string): string {
  if (signature[language]) return signature[language];
  return Object.entries(signature).find(([code]) => normalizeGuestLanguage(code) === language)?.[1] ?? "";
}

const comparable = (line: string) => line.normalize("NFC").trimEnd();

/** 글의 마지막 줄들이 서명과 같으면 서명이 시작하는 자리, 아니면 -1. 줄 끝 공백 · 줄바꿈 문자만 다른 것은 같다고 본다. */
function signatureStart(text: string, signature: string): number {
  const wanted = signature.trim().split(/\r\n|\r|\n/).map(comparable);
  if (!wanted[0]) return -1;
  const starts = [0, ...[...text.matchAll(/\r\n|\r|\n/g)].map((hit) => hit.index + hit[0].length)];
  const lines = text.split(/\r\n|\r|\n/).map(comparable);
  const first = lines.length - wanted.length;
  return first >= 0 && wanted.every((line, i) => lines[first + i] === line) ? starts[first] : -1;
}

/**
 * 번역할 본문 · 서명 앞 빈자리(줄바꿈 그대로) · 붙일 손님 언어 서명. 나눌 수 없으면 null(= 글 전체를 번역).
 * 초안에는 지시문에 넣으며 다듬은 서명이 들어가므로 다듬은 모양을 먼저, 저장한 모양을 다음으로 견준다.
 */
export function splitReplySignature(args: {
  text: string;
  signature: DraftProfile["signature"];
  staffLanguage: string;
  guestLanguage: string;
}): { body: string; gap: string; guestSignature: string } | null {
  const staff = storedSignature(args.signature, args.staffLanguage);
  const guestSignature = cleanSignature(storedSignature(args.signature, args.guestLanguage));
  if (!staff || !guestSignature) return null;
  const start = [cleanSignature(staff), staff].map((candidate) => signatureStart(args.text, candidate)).find((at) => at >= 0);
  if (start === undefined) return null;
  const before = args.text.slice(0, start);
  const body = before.trimEnd();
  return { body, gap: before.slice(body.length), guestSignature };
}
