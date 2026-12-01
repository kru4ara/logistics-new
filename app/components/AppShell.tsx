import { getSessionContext } from '../../lib/session';
import { cookies } from 'next/headers';
import AppShellClient from './AppShellClient';

export default async function AppShell({ children }: { children: React.ReactNode }) {
  const { role } = await getSessionContext();
  const cookieStore = await cookies();

  const rawName = cookieStore.get('user_name')?.value;
  const userName = rawName ? decodeURIComponent(rawName) : '';
  // Закреплена ли боковая панель — из cookie, чтобы сервер сразу рисовал тот же вид, что браузер.
  const initialPinned = cookieStore.get('sidebar-pinned')?.value === 'true';

  return (
    <AppShellClient role={role} userName={userName} initialPinned={initialPinned}>
      {children}
    </AppShellClient>
  );
}
