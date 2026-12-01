'use client';

import { useEffect, useState } from 'react';
import Sidebar from './Sidebar';
import Navbar from './Navbar';

const STORAGE_KEY = 'sidebar-pinned';

export default function AppShellClient({
  role,
  userName,
  initialPinned = false,
  children,
}: {
  role: string | null;
  userName: string;
  initialPinned?: boolean;
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  // Значение приходит с сервера из cookie: раньше оно читалось из localStorage прямо при
  // первой отрисовке, сервер видел «не закреплена», браузер — «закреплена» → React #418.
  const [isPinned, setIsPinned] = useState<boolean>(initialPinned);

  // Сохраняем pin в cookie (год), старое значение из localStorage больше не нужно.
  useEffect(() => {
    document.cookie = `${STORAGE_KEY}=${isPinned}; path=/; max-age=31536000; samesite=lax`;
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // localStorage может быть недоступен
    }
  }, [isPinned]);

  function togglePin() {
    setIsPinned((v) => !v);
  }

  // Сдвиг контента — только когда панель закреплена
  const contentPadding = isPinned ? 'md:pl-60' : 'md:pl-16';

  return (
    <div className="min-h-screen bg-slate-50">
      <Sidebar
        role={role}
        userName={userName}
        mobileOpen={mobileOpen}
        onMobileClose={() => setMobileOpen(false)}
        isPinned={isPinned}
        onTogglePin={togglePin}
      />

      <Navbar
        role={role}
        userName={userName}
        onMenuClick={() => setMobileOpen(true)}
      />

      <div className={`${contentPadding} transition-[padding] duration-200 ease-smooth`}>
        {children}
      </div>
    </div>
  );
}
