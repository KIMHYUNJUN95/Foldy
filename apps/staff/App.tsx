import { StatusBar } from 'expo-status-bar';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ChatScreen } from './src/pilot/ui/ChatScreen';

/** 시험판: 손님 메시지 대화 화면 하나(가짜 데이터). 목적 · 통과 기준은 README.md. */
export default function App() {
  return (
    <SafeAreaProvider>
      <KeyboardProvider>
        <ChatScreen />
        <StatusBar style="dark" />
      </KeyboardProvider>
    </SafeAreaProvider>
  );
}
