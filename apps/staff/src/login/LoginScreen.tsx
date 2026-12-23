// 비밀번호 로그인 — 웹 로그인 화면(src/app/auth/login)과 같은 배치 · 같은 문장. 새 디자인이 아니다.
// Google 로그인은 R2-2b 에서 넣는다(여기에는 단추가 없다).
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
import { AppText } from '../ui/AppText';
import { useSession } from '../session/SessionProvider';
import { Button } from '../ui/Button';
import { FoldyMark } from '../ui/FoldyMark';
import { Press } from '../ui/Press';
import { StateScreen } from '../ui/StateScreen';
import { MAX_FONT_SCALE, metrics, ui } from '../ui/tokens';
import { CaptchaModal } from './CaptchaModal';

type View_ = { kind: 'form' } | { kind: 'blocked'; reason: BlockReason } | { kind: 'maintenance' };

export function LoginScreen({ ended }: { ended: boolean }) {
  const { t, locale, setLocale, signIn, config, version } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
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
    if (busy) return;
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

            <AppText style={styles.label}>{t.emailLabel}</AppText>
            <TextInput
              testID="login-email"
              accessibilityLabel={t.emailLabel}
              autoCapitalize="none"
              autoComplete="email"
              autoCorrect={false}
              editable={!busy}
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
              style={[styles.input, focused === 'email' && styles.inputFocused]}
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
                editable={!busy}
                maxFontSizeMultiplier={MAX_FONT_SCALE}
                onBlur={() => setFocused(null)}
                onChangeText={setPassword}
                onFocus={() => setFocused('password')}
                onSubmitEditing={() => void submit(null)}
                placeholder={t.passwordPlaceholder}
                placeholderTextColor="#9a98a6"
                returnKeyType="go"
                secureTextEntry={!reveal}
                style={styles.passwordInput}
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
              <Button busy={busy} label={t.loginCta} onPress={() => void submit(null)} />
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
