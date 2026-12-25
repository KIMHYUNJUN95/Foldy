// 로그인 — 웹 로그인 화면(src/app/auth/login)과 같은 배치 · 같은 문장. 새 디자인이 아니다.
// Google 단추는 빌드에 클라이언트 id 가 있을 때만 그린다(`googleEnabled`). 없으면 구분선도 없이 비밀번호 로그인만.
import * as Linking from 'expo-linking';
import { Eye, EyeOff } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View, type TextInputInstance } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { BlockReason, LoginOutcome } from '../core/login';
import { withQuery } from '../core/urls';
import { LANGUAGE_NAMES, LOCALES } from '../i18n/copy';
import { blockCopy, loginMessageText } from '../i18n/messages';
import { AppText, useFontStyle } from '../ui/AppText';
import { useSession } from '../session/SessionProvider';
import { Button } from '../ui/Button';
import { FoldyMark } from '../ui/FoldyMark';
import { Press } from '../ui/Press';
import { StateScreen } from '../ui/StateScreen';
import { MAX_FONT_SCALE, metrics, ui } from '../ui/tokens';
import { CaptchaModal } from './CaptchaModal';
import { GoogleButton } from './GoogleButton';

type View_ = { kind: 'form' } | { kind: 'blocked'; reason: BlockReason } | { kind: 'maintenance' };

export function LoginScreen({ ended }: { ended: boolean }) {
  const { t, locale, setLocale, signIn, signInWithGoogle, googleEnabled, config, version } = useSession();
  const font = useFontStyle();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  // Google 은 두 구간이다. 계정 창을 기다리는 동안(`googleBusy`)은 사람 손에 달려 있어 길 수 있다 — Google 단추만 잠그고
  // 이메일 · 비밀번호 로그인은 막지 않는다(비밀번호 로그인을 시작하면 기다리던 Google 시도는 무효가 된다).
  // 토큰을 서버에 보내는 짧은 구간(`googleSending`)만 입력까지 잠근다.
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleSending, setGoogleSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState(ended);
  const [captcha, setCaptcha] = useState(false);
  const [view, setView] = useState<View_>({ kind: 'form' });
  const passwordRef = useRef<TextInputInstance>(null);
  const [focused, setFocused] = useState<'email' | 'password' | null>(null);

  const origin = config?.origin ?? '';

  const apply = (outcome: LoginOutcome) => {
    switch (outcome.kind) {
      case 'signed-in':
      // Google 화면을 닫았다 — 오류가 아니다. 아무 안내 없이 그대로 둔다.
      case 'cancelled':
        return;
      case 'captcha':
        setCaptcha(true);
        return;
      case 'blocked':
        setPassword('');
        setView({ kind: 'blocked', reason: outcome.reason });
        return;
      case 'maintenance':
        setView({ kind: 'maintenance' });
        return;
      case 'message':
        setError(loginMessageText(t, outcome.message));
        return;
    }
  };

  const submit = async (captchaToken: string | null) => {
    if (busy || googleSending) return;
    const address = email.trim();
    if (!address) return setError(t.errMissingEmail);
    if (!password) return setError(t.errMissingPassword);
    setError(null);
    setNotice(false);
    setBusy(true);
    const outcome = await signIn(address, password, captchaToken);
    setBusy(false);
    apply(outcome);
  };

  const google = async () => {
    if (busy || googleBusy) return;
    setError(null);
    setNotice(false);
    setGoogleBusy(true);
    const outcome = await signInWithGoogle(() => setGoogleSending(true));
    setGoogleBusy(false);
    setGoogleSending(false);
    apply(outcome);
  };

  const openWeb = (mode: 'reset' | 'signup') => {
    if (!origin) return;
    void Linking.openURL(withQuery(`${origin}/auth/login`, { view: 'email', mode, lang: locale })).catch(() => undefined);
  };

  if (view.kind === 'blocked') {
    const copy = blockCopy(t, view.reason);
    return (
      <StateScreen eyebrow={copy.eyebrow} title={copy.title} body={copy.body} note={copy.note}>
        <Button kind="quiet" label={t.altLogin} onPress={() => setView({ kind: 'form' })} />
      </StateScreen>
    );
  }

  if (view.kind === 'maintenance') {
    return (
      <StateScreen title={t.pauseLoginTitle} body={t.pauseLoginBody}>
        <Button label={t.retry} onPress={() => setView({ kind: 'form' })} />
      </StateScreen>
    );
  }

  const banner = error ?? (notice ? t.sessionEnded : null);

  return (
    <SafeAreaView style={styles.root}>
      <KeyboardAvoidingView behavior="padding" style={styles.flex}>
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.column}>
            <FoldyMark size={44} />
            <AppText accessibilityRole="header" style={styles.title}>
              {t.welcomeTitle}
            </AppText>
            <AppText style={styles.lede}>{t.loginSubtitle}</AppText>

            {banner ? (
              <View style={[styles.banner, !error && styles.bannerQuiet]} accessibilityRole="alert" accessibilityLiveRegion="polite">
                <AppText style={[styles.bannerText, !error && styles.bannerQuietText]}>{banner}</AppText>
              </View>
            ) : null}

            {googleEnabled ? (
              <>
                <View style={styles.google}>
                  <GoogleButton busy={googleBusy} disabled={busy} label={t.continueGoogle} onPress={() => void google()} />
                </View>
                <View style={styles.divider}>
                  <View style={styles.dividerLine} />
                  <AppText style={styles.dividerText}>{t.loginDivider}</AppText>
                  <View style={styles.dividerLine} />
                </View>
              </>
            ) : null}

            <AppText style={[styles.label, googleEnabled && styles.labelAfterDivider]}>{t.emailLabel}</AppText>
            <TextInput
              testID="login-email"
              accessibilityLabel={t.emailLabel}
              autoCapitalize="none"
              autoComplete="email"
              autoCorrect={false}
              editable={!busy && !googleSending}
              inputMode="email"
              keyboardType="email-address"
              maxFontSizeMultiplier={MAX_FONT_SCALE}
              onBlur={() => setFocused(null)}
              onChangeText={setEmail}
              onFocus={() => setFocused('email')}
              onSubmitEditing={() => passwordRef.current?.focus()}
              placeholder={t.emailPlaceholder}
              placeholderTextColor="#9a98a6"
              returnKeyType="next"
              style={[font, styles.input, focused === 'email' && styles.inputFocused]}
              textContentType="username"
              value={email}
            />

            <AppText style={styles.label}>{t.passwordLabel}</AppText>
            <View style={[styles.input, styles.passwordBox, focused === 'password' && styles.inputFocused]}>
              <TextInput
                ref={passwordRef}
                testID="login-password"
                accessibilityLabel={t.passwordLabel}
                autoCapitalize="none"
                autoComplete="current-password"
                autoCorrect={false}
                editable={!busy && !googleSending}
                maxFontSizeMultiplier={MAX_FONT_SCALE}
                onBlur={() => setFocused(null)}
                onChangeText={setPassword}
                onFocus={() => setFocused('password')}
                onSubmitEditing={() => void submit(null)}
                placeholder={t.passwordPlaceholder}
                placeholderTextColor="#9a98a6"
                returnKeyType="go"
                secureTextEntry={!reveal}
                style={[font, styles.passwordInput]}
                textContentType="password"
                value={password}
              />
              <Press
                accessibilityRole="button"
                accessibilityLabel={reveal ? t.hidePassword : t.showPassword}
                hitSlop={8}
                onPress={() => setReveal((v) => !v)}
                contentStyle={styles.eye}
              >
                {reveal ? <EyeOff color={ui.muted} size={20} /> : <Eye color={ui.muted} size={20} />}
              </Press>
            </View>

            <Press accessibilityRole="link" onPress={() => openWeb('reset')} style={styles.forgot} contentStyle={styles.linkBox}>
              <AppText style={styles.link}>{t.forgot}</AppText>
            </Press>

            <View style={styles.cta}>
              <Button busy={busy} disabled={googleSending} label={t.loginCta} onPress={() => void submit(null)} />
            </View>

            <View style={styles.signup}>
              <AppText style={styles.signupText}>{t.noAccount}</AppText>
              <Press accessibilityRole="link" onPress={() => openWeb('signup')} contentStyle={styles.linkBox}>
                <AppText style={styles.link}>{t.signUpEmail}</AppText>
              </Press>
            </View>

            <View style={styles.languages} accessibilityRole="radiogroup" accessibilityLabel={t.languageSelector}>
              {LOCALES.map((code) => (
                <Press
                  key={code}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: code === locale }}
                  accessibilityLabel={LANGUAGE_NAMES[code]}
                  onPress={() => setLocale(code)}
                  contentStyle={[styles.language, code === locale && styles.languageOn]}
                >
                  <AppText style={[styles.languageText, code === locale && styles.languageTextOn]}>{LANGUAGE_NAMES[code]}</AppText>
                </Press>
              ))}
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      {origin ? (
        <CaptchaModal
          open={captcha}
          origin={origin}
          version={version}
          locale={locale}
          t={t}
          onCancel={() => {
            setCaptcha(false);
            setError(t.errCaptchaRequired);
          }}
          onToken={(token) => {
            setCaptcha(false);
            void submit(token);
          }}
        />
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.background },
  flex: { flex: 1 },
  scroll: { flexGrow: 1, justifyContent: 'center', padding: 24 },
  column: { width: '100%', maxWidth: metrics.loginMaxWidth, alignSelf: 'center' },
  title: { marginTop: 24, fontSize: 26, lineHeight: 34, fontWeight: '700', color: ui.ink },
  lede: { marginTop: 8, fontSize: 15, lineHeight: 23, color: ui.muted },
  banner: { marginTop: 20, borderRadius: 12, backgroundColor: ui.dangerFill, paddingHorizontal: 14, paddingVertical: 12 },
  bannerText: { fontSize: 13, lineHeight: 19, color: ui.danger, fontWeight: '600' },
  bannerQuiet: { backgroundColor: ui.pressFill },
  bannerQuietText: { color: ui.ink },
  google: { marginTop: 24 },
  divider: { marginTop: 16, flexDirection: 'row', alignItems: 'center', gap: 12 },
  dividerLine: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: ui.line },
  dividerText: { fontSize: 13, color: ui.muted },
  labelAfterDivider: { marginTop: 16 },
  label: { marginTop: 20, marginBottom: 8, fontSize: 13, fontWeight: '600', color: ui.ink },
  input: {
    minHeight: 52,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: ui.line,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: ui.ink,
    backgroundColor: ui.background,
  },
  inputFocused: { borderColor: ui.primary },
  passwordBox: { flexDirection: 'row', alignItems: 'center', paddingVertical: 0, paddingRight: 6 },
  passwordInput: { flex: 1, minHeight: 50, fontSize: 16, color: ui.ink, paddingVertical: 12 },
  eye: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  forgot: { alignSelf: 'flex-end', marginTop: 4 },
  linkBox: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 },
  link: { fontSize: 14, fontWeight: '600', color: ui.active },
  cta: { marginTop: 8 },
  signup: { marginTop: 16, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 4 },
  signupText: { fontSize: 14, color: ui.muted },
  languages: { marginTop: 20, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 4 },
  language: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 10 },
  languageOn: { backgroundColor: ui.activeFill },
  languageText: { fontSize: 14, color: ui.muted, fontWeight: '500' },
  languageTextOn: { color: ui.active, fontWeight: '700' },
});
