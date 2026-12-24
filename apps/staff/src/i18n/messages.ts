// 로그인 결과 → 보여 줄 글. 순수 로직. 글은 모두 사전에서 온다(웹 로그인 화면과 같은 문장).
import type { BlockReason, LoginMessage } from '../core/login';
import { fill, type Copy } from './copy';

export function loginMessageText(t: Copy, message: LoginMessage): string {
  switch (message.key) {
    case 'invalid':
      return t.errInvalid;
    case 'email_not_confirmed':
      return t.errEmailNotConfirmed;
    case 'captcha_required':
      return t.errCaptchaRequired;
    case 'captcha_failed':
      return t.errCaptchaFailed;
    case 'ip_limited':
      return fill(t.errIpLimited, { minutes: message.minutes });
    case 'rate_limited':
      return fill(t.errTooMany, { minutes: message.minutes });
    case 'unavailable':
      return t.errUnavailable;
    case 'network':
      return t.errNetwork;
    case 'storage':
      return t.errStorage;
    case 'google_failed':
      return t.errGoogleFailed;
    case 'google_unavailable':
      return t.errGoogleUnavailable;
    case 'google_email_unverified':
      return t.errGoogleEmailUnverified;
    case 'google_signup_closed':
      return t.errSignupDisabled;
    default:
      return t.errGeneric;
  }
}

export type BlockCopy = { eyebrow?: string; title: string; body: string; note?: string };

export function blockCopy(t: Copy, reason: BlockReason): BlockCopy {
  switch (reason) {
    case 'locked':
      return { eyebrow: t.lockedEyebrow, title: t.lockedTitle, body: t.lockedBody, note: t.lockedAdminNote };
    case 'suspended':
      return { eyebrow: t.suspendedEyebrow, title: t.suspendedTitle, body: t.suspendedBody };
    case 'removed':
      return { eyebrow: t.removedEyebrow, title: t.removedTitle, body: t.removedBody };
    case 'disabled':
      return { eyebrow: t.disabledEyebrow, title: t.disabledTitle, body: t.disabledBody };
    default:
      return { title: t.operatorOnlyTitle, body: t.operatorOnlyBody };
  }
}
