'use client';
import { useEffect, useSyncExternalStore } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/components/AuthProvider';
import {
  CHILD_VIEW_PREFIX,
  childViewPath,
  readChildModeLock,
  subscribeToChildModeLock,
} from '@/lib/child-mode';

/**
 * While child mode is on for the signed-in parent, nothing but /child-view is
 * rendered: the dashboard, the parent's list view, the activity log and the
 * settings are swapped for a redirect back to the child's list. Covers the
 * back button, reloads, typed URLs and reopening the installed app.
 */
export function ChildModeGuard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user } = useAuth();
  // No lock on the server — the pages render their loading skeleton there and
  // only show data after auth has resolved on the client, by which time the
  // real lock has been read.
  const lock = useSyncExternalStore(subscribeToChildModeLock, readChildModeLock, () => null);

  const blocked =
    !!lock && !!user && user.uid === lock.uid && !pathname.startsWith(CHILD_VIEW_PREFIX);

  useEffect(() => {
    if (blocked && lock) router.replace(childViewPath(lock.wishlistId));
  }, [blocked, lock, router]);

  if (blocked) return null;
  return <>{children}</>;
}
