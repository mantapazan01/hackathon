import { Redirect } from 'expo-router';
import { useSession } from '../src/state/session';

/** Вход: сессия восстановлена — главная банка, иначе выбор демо-клиента. */
export default function Index() {
  const { session } = useSession();
  return <Redirect href={session ? '/bank' : '/client-select'} />;
}
