import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import type { ReactNode } from 'react';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SessionProvider, useSession } from '../session/SessionProvider';
import { SplashGate } from '../splash/SplashGate';
import { FontProvider } from '../ui/AppText';

/** 화면 전체의 글꼴을 보는 언어에 맞춘다. */
function AppFont({ children }: { children: ReactNode }) {
  return <FontProvider locale={useSession().locale}>{children}</FontProvider>;
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <KeyboardProvider>
        <SessionProvider>
          <AppFont>
            <StatusBar style="dark" />
            <Stack screenOptions={{ headerShown: false, animation: 'none', contentStyle: { backgroundColor: '#ffffff' } }} />
            <SplashGate />
          </AppFont>
        </SessionProvider>
      </KeyboardProvider>
    </SafeAreaProvider>
  );
}
