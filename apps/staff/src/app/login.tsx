import { Redirect } from 'expo-router';

import { LoginScreen } from '../login/LoginScreen';
import { useSession } from '../session/SessionProvider';
import { LoadingScreen } from '../ui/StateScreen';

export default function Login() {
  const { phase, t } = useSession();
  if (phase.kind === 'booting') return <LoadingScreen label={t.loading} />;
  if (phase.kind !== 'signed-out') return <Redirect href="/main" />;
  return <LoginScreen ended={phase.ended} />;
}
