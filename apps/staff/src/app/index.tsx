import { Redirect } from 'expo-router';

import { useSession } from '../session/SessionProvider';
import { LoadingScreen } from '../ui/StateScreen';

export default function Index() {
  const { phase, t } = useSession();
  if (phase.kind === 'booting') return <LoadingScreen label={t.loading} />;
  return <Redirect href={phase.kind === 'signed-out' ? '/login' : '/main'} />;
}
