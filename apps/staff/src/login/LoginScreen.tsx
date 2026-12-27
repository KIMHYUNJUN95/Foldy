// 로그인 — 웹 로그인 화면(src/app/auth/login)의 모바일 모양과 같은 배치 · 문장 · 움직임. 새 디자인이 아니다.
// 두 단계: 이메일(Google 먼저) → 이메일 + 비밀번호. 둘째 단계에 두 칸이 함께 있어 자동 채우기 · 저장이 한 번에 된다.
// Google 단추는 빌드에 클라이언트 id 가 있을 때만 그린다(`googleEnabled`). 없으면 「또는」도 없다.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { BackHandler, Keyboard, Platform, StyleSheet, View, type TextInputInstance } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import type { BlockReason, LoginOutcome } from '../core/login';
import { chooseGreeting, emailProblem, loginBack, loginLinks, tokyoHour, type LoginStep } from '../core/loginForm';
import { blockCopy, loginMessageText } from '../i18n/messages';
import { webCopy } from '../i18n/webCopy.generated';
import { useOpenOutside } from '../native/openOutside';
import { useSession } from '../session/SessionProvider';
import { haptic } from '../shell/haptic';
import { useScreenScrollsToTop } from '../shell/scrollTopLayers';
import { AppText } from '../ui/AppText';
import { Button } from '../ui/Button';
import { FoldyMark } from '../ui/FoldyMark';
import { Press } from '../ui/Press';
import { StateScreen } from '../ui/StateScreen';
import { metrics, ui } from '../ui/tokens';
import { CaptchaModal } from './CaptchaModal';
import { Field } from './Field';
import { GoogleButton } from './GoogleButton';
import { BackIcon, EyeIcon, EyeOffIcon, WarnIcon } from './icons';
import { LanguageButton, LanguageSheet } from './LanguageSheet';
import { Greeting, Rise } from './Rise';
import { SubmitButton } from './SubmitButton';

type View_ = { kind: 'form' } | { kind: 'blocked'; reason: BlockReason } | { kind: 'maintenance' };
type BadField = 'email' | 'password' | null;

/** 직전에 보인 인사말 — 로그아웃 뒤 다시 와도 같은 글이 이어지지 않게. 앱을 끄면 잊는다. */
let lastGreeting: string | null = null;

const newGreetingSeed = () => ({ hour: tokyoHour(Date.now()), roll: Math.random(), last: lastGreeting });

export function LoginScreen({ ended }: { ended: boolean }) {
  const { t, locale, setLocale, signIn, signInWithGoogle, googleEnabled, config, version } = useSession();
  const openOutside = useOpenOutside();
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<LoginStep>('entry');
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
  const [bad, setBad] = useState<BadField>(null);
  const [failures, setFailures] = useState(0);
  /** 언어 시트 — 다 내려간 뒤에 치운다. */
  const scrollsToTop = useScreenScrollsToTop();
  const [sheet, setSheet] = useState<{ open: boolean } | null>(null);
  const [seed] = useState(newGreetingSeed);
  const greeting = chooseGreeting(webCopy[locale].greetings, seed.hour, seed.last, seed.roll);
  useEffect(() => {
    lastGreeting = greeting;
  }, [greeting]);

  const origin = config?.origin ?? '';
  const links = loginLinks(origin, locale);
  const locked = busy || googleSending;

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
        haptic('error');
        setFailures((n) => n + 1);
        setError(loginMessageText(t, outcome.message));
        return;
    }
  };

  const fail = (field: BadField, message: string) => {
    setBad(field);
    setError(message);
  };

  const goTo = useCallback((next: LoginStep) => {
    Keyboard.dismiss();
    setBad(null);
    setError(null);
    setNotice(false);
    setPassword('');
    setReveal(false);
    setFailures(0);
    setStep(next);
  }, []);

  /** 이메일 단계 — 형식만 본다. 서버를 부르지 않으므로 계정이 있는지도 말하지 않는다. */
  const next = () => {
    if (locked) return;
    if (emailProblem(email, false)) return fail('email', t.errInvalidEmail);
    goTo('password');
  };

  const submit = async (captchaToken: string | null) => {
    if (locked) return;
    const address = email.trim();
    const problem = emailProblem(address, true);
    if (problem) return fail('email', problem === 'missing' ? t.errMissingEmail : t.errInvalidEmail);
    if (!password) return fail('password', t.errMissingPassword);
    setBad(null);
    setError(null);
    setNotice(false);
    setBusy(true);
    const outcome = await signIn(address, password, captchaToken);
    setBusy(false);
    apply(outcome);
  };

  const google = async () => {
    if (busy || googleBusy) return;
    setBad(null);
    setError(null);
    setNotice(false);
    setGoogleBusy(true);
    const outcome = await signInWithGoogle(() => setGoogleSending(true));
    setGoogleBusy(false);
    setGoogleSending(false);
    apply(outcome);
  };

  /** 약관 · 개인정보 · 도움말 — 앱 안 브라우저. */
  const openWeb = (url: string) => {
    if (origin) openOutside(url, 'web');
  };
  /**
   * 가입 · 비밀번호 찾기는 기기 브라우저로 — 확인 메일의 링크는 가입을 시작한 브라우저에서만 이어진다(PKCE 쿠키). iOS 앱 안 브라우저의 쿠키는
   * Safari 와 따로다. 비밀번호 찾기도 같은 웹 화면이라 거기서 가입 탭으로 넘어갈 수 있다.
   */
  const openOnDevice = (url: string) => {
    if (origin) openOutside(url, 'device');
  };

  const sheetOpen = !!sheet?.open;
  const noticeOpen = view.kind !== 'form';
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      const action = loginBack({ locked, sheet: sheetOpen, notice: noticeOpen, step });
      if (action === 'close-sheet') setSheet({ open: false });
      else if (action === 'form') setView({ kind: 'form' });
      else if (action === 'entry') goTo('entry');
      return action !== 'exit';
    });
    return () => subscription.remove();
  }, [goTo, locked, noticeOpen, sheetOpen, step]);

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

  const text = error ?? (notice ? t.sessionEnded : null);
  const banner = text ? (
    <Rise key={text} duration={220} style={[styles.banner, !error && styles.bannerInfo]}>
      <View accessible accessibilityRole="alert" accessibilityLiveRegion="polite" accessibilityLabel={text} style={styles.bannerRow}>
        <WarnIcon size={18} color={error ? ui.danger : ui.primary} />
        <AppText style={[styles.bannerText, !error && styles.bannerInfoText]}>{text}</AppText>
      </View>
    </Rise>
  ) : null;

  const emailField = (
    <Field
      testID="login-email"
      label={t.emailLabel}
      bad={bad === 'email'}
      autoComplete="email"
      editable={!locked}
      inputMode="email"
      keyboardType="email-address"
      onChangeText={(value) => {
        setEmail(value);
        if (bad === 'email') setBad(null);
      }}
      onSubmitEditing={() => (step === 'entry' ? next() : passwordRef.current?.focus())}
      placeholder={t.emailPlaceholder}
      returnKeyType={step === 'entry' ? 'go' : 'next'}
      submitBehavior={step === 'entry' ? 'blurAndSubmit' : 'submit'}
      textContentType="username"
      value={email}
    />
  );

  const forgot = (
    <View style={styles.under}>
      <TextLink label={t.forgot} onPress={() => openOnDevice(links.reset)} />
    </View>
  );

  const entry = (
    <>
      <Rise style={styles.hero}>
        <FoldyMark size={56} />
        <Greeting centred text={greeting} style={[styles.title, locale !== 'en' && styles.titleTight]} />
        <AppText style={[styles.lede, styles.centredText]}>{t.welcomeLede}</AppText>
      </Rise>
      {banner}
      <Rise order={1} style={styles.stack}>
        {googleEnabled ? (
          <>
            <GoogleButton busy={googleBusy} disabled={busy} label={t.continueGoogle} onPress={() => void google()} />
            <View style={styles.divider}>
              <View style={styles.dividerLine} />
              <AppText style={styles.dividerText}>{t.loginDivider}</AppText>
              <View style={styles.dividerLine} />
            </View>
          </>
        ) : null}
        <View style={styles.entryForm}>
          {emailField}
          {forgot}
          <View style={styles.entryCta}>
            <SubmitButton testID="login-continue" disabled={googleSending} label={t.continueEmail} onPress={next} />
          </View>
        </View>
      </Rise>
      <Rise order={2} style={styles.help}>
        <AppText style={styles.helpText}>{t.noAccount}</AppText>
        <TextLink strong label={t.signUpEmail} onPress={() => openOnDevice(links.signup)} />
      </Rise>
      <Rise order={3}>
        <AppText style={styles.note}>{t.inviteNote}</AppText>
      </Rise>
    </>
  );

  const passwordStep = (
    <>
      <Rise style={styles.tabs}>
        <View accessible accessibilityRole="tab" accessibilityState={{ selected: true }} accessibilityLabel={t.tabLogin} style={[styles.tab, styles.tabOn]}>
          <AppText style={[styles.tabText, styles.tabTextOn]}>{t.tabLogin}</AppText>
        </View>
        <Press accessibilityRole="link" accessibilityLabel={t.tabSignup} onPress={() => openOnDevice(links.signup)} contentStyle={styles.tab}>
          <AppText style={styles.tabText}>{t.tabSignup}</AppText>
        </Press>
      </Rise>
      <Rise order={1} style={styles.head}>
        <Greeting text={greeting} style={[styles.title, locale !== 'en' && styles.titleTight]} />
        <AppText style={styles.lede}>{t.loginSubtitle}</AppText>
      </Rise>
      {banner ? <View style={styles.bannerGap}>{banner}</View> : null}
      <Rise order={2} style={styles.form}>
        {emailField}
        <View style={styles.nextField}>
          <Field
            ref={passwordRef}
            testID="login-password"
            label={t.passwordLabel}
            bad={bad === 'password'}
            autoComplete="current-password"
            editable={!locked}
            onChangeText={(value) => {
              setPassword(value);
              if (bad === 'password') setBad(null);
            }}
            onSubmitEditing={() => void submit(null)}
            placeholder={t.passwordPlaceholder}
            returnKeyType="go"
            secureTextEntry={!reveal}
            textContentType="password"
            trailing={
              <Press
                accessibilityRole="button"
                accessibilityLabel={reveal ? t.hidePassword : t.showPassword}
                onPress={() => setReveal((v) => !v)}
                contentStyle={styles.icon}
              >
                {reveal ? <EyeOffIcon color={ui.muted} size={19} /> : <EyeIcon color={ui.muted} size={19} />}
              </Press>
            }
            value={password}
          />
        </View>
        {forgot}
        <View style={styles.cta}>
          <SubmitButton testID="login-submit" busy={busy} disabled={googleSending} failures={failures} label={t.loginCta} onPress={() => void submit(null)} />
        </View>
      </Rise>
    </>
  );

  return (
    <View style={styles.root}>
      <SafeAreaView
        accessibilityElementsHidden={sheetOpen}
        importantForAccessibility={sheetOpen ? 'no-hide-descendants' : 'auto'}
        style={styles.flex}
      >
        <KeyboardAwareScrollView
          key={step}
          scrollsToTop={scrollsToTop}
          bottomOffset={120}
          contentContainerStyle={[styles.scroll, { paddingTop: Math.max(0, 12 - insets.top), paddingBottom: Math.max(0, 12 - insets.bottom) }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.top}>
            {step === 'password' ? (
              <Press
                testID="login-back"
                accessibilityRole="button"
                accessibilityLabel={t.back}
                accessibilityState={{ disabled: locked }}
                disabled={locked}
                onPress={() => goTo('entry')}
                contentStyle={styles.icon}
              >
                <BackIcon size={22} color="#3a3746" />
              </Press>
            ) : (
              <View />
            )}
            <LanguageButton
              locale={locale}
              expanded={sheetOpen}
              onPress={() => {
                Keyboard.dismiss();
                haptic('light');
                setSheet({ open: true });
              }}
            />
          </View>

          <View style={[styles.column, step === 'entry' && styles.columnCentred]}>{step === 'entry' ? entry : passwordStep}</View>

          <View style={styles.foot}>
            <FootLink label={t.termsLink} onPress={() => openWeb(links.terms)} />
            <FootLink label={t.privacyLink} onPress={() => openWeb(links.privacy)} />
            <FootLink last label={t.helpLink} onPress={() => openWeb(links.support)} />
          </View>
        </KeyboardAwareScrollView>
      </SafeAreaView>

      {sheet ? (
        <LanguageSheet
          open={sheet.open}
          locale={locale}
          onSelect={(code) => {
            // 안내 문장은 만들어진 언어로 굳어 있다 — 언어가 바뀌면 지운다.
            if (code !== locale) {
              setError(null);
              setBad(null);
              setLocale(code);
            }
            setSheet({ open: false });
          }}
          onClose={() => setSheet({ open: false })}
          onClosed={() => setSheet(null)}
        />
      ) : null}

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
    </View>
  );
}

function TextLink({ label, onPress, strong }: { label: string; onPress: () => void; strong?: boolean }) {
  return (
    <Press accessibilityRole="link" accessibilityLabel={label} hitSlop={{ top: 8, bottom: 8 }} onPress={onPress} contentStyle={styles.linkBox}>
      <AppText style={[styles.link, strong && styles.linkStrong]}>{label}</AppText>
    </Press>
  );
}

/** 링크 사이 간격(16)을 반씩 나눠 누르는 자리로 쓴다. 맨 끝은 오른쪽이 비어 있어 더 넓힌다 — 짧은 「Help」 도 44 이상. */
function FootLink({ label, onPress, last }: { label: string; onPress: () => void; last?: boolean }): ReactNode {
  return (
    <Press accessibilityRole="link" accessibilityLabel={label} hitSlop={{ left: 8, right: last ? 16 : 8 }} onPress={onPress} contentStyle={styles.footLink}>
      <AppText style={styles.footText}>{label}</AppText>
    </Press>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.background },
  flex: { flex: 1 },
  /** 위아래 여백은 안전 영역에 더하지 않고 둘 중 큰 쪽(웹 `max(12px, safe-area)`) — 안전 영역은 SafeAreaView 가 이미 비웠다. */
  scroll: { flexGrow: 1, paddingHorizontal: 24 },
  top: { minHeight: 52, marginHorizontal: -10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  icon: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  column: { flexGrow: 1, width: '100%', maxWidth: metrics.loginMaxWidth, alignSelf: 'center', paddingTop: 16, paddingBottom: 24 },
  /** 첫 단계 — 세로 가운데, 덩어리 사이 20. */
  columnCentred: { justifyContent: 'center', gap: 20 },
  hero: { alignItems: 'center', gap: 14 },
  title: { fontSize: 26, lineHeight: 34, fontWeight: '700', letterSpacing: -0.78, color: ui.ink },
  titleTight: { letterSpacing: -1.04 },
  lede: { fontSize: 15, lineHeight: 24, color: ui.muted },
  centredText: { textAlign: 'center' },
  stack: { gap: 10, paddingTop: 8 },
  divider: { marginVertical: 4, flexDirection: 'row', alignItems: 'center', gap: 12 },
  dividerLine: { flex: 1, height: 0.5, backgroundColor: ui.separator },
  dividerText: { fontSize: 13, color: '#76737f' },
  entryForm: { marginTop: 6 },
  entryCta: { marginTop: 10 },
  under: { alignItems: 'flex-end', marginTop: 8 },
  linkBox: { paddingVertical: 4 },
  link: { fontSize: 14, lineHeight: 20, fontWeight: '500', color: ui.primary },
  linkStrong: { fontWeight: '600' },
  help: { marginTop: 4, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', columnGap: 6 },
  helpText: { fontSize: 14, lineHeight: 20, color: ui.muted },
  note: { paddingHorizontal: 8, fontSize: 13, lineHeight: 20, color: '#6f6c7c', textAlign: 'center' },
  banner: { borderRadius: 12, backgroundColor: ui.dangerFill, paddingHorizontal: 14, paddingVertical: 12 },
  bannerInfo: { backgroundColor: '#f4f1fd' },
  bannerRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  bannerText: { flex: 1, fontSize: 13, lineHeight: 19.5, fontWeight: '600', color: ui.danger },
  bannerInfoText: { fontWeight: '400', color: '#3a3746' },
  bannerGap: { marginTop: 18 },
  tabs: { flexDirection: 'row', gap: 24, borderBottomWidth: 0.5, borderBottomColor: ui.separator },
  tab: { minHeight: 44, justifyContent: 'center', borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabOn: { borderBottomColor: ui.ink },
  tabText: { fontSize: 15, color: '#6f6c7c' },
  tabTextOn: { fontWeight: '600', color: ui.ink },
  head: { marginTop: 28, gap: 8 },
  form: { marginTop: 28 },
  nextField: { marginTop: 18 },
  cta: { marginTop: 24 },
  foot: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 16 },
  footLink: { minHeight: 44, justifyContent: 'center' },
  footText: { fontSize: 12, color: '#6f6c7c' },
});
