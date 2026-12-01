'use client';
import { use, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '@/lib/firebase/client';
import { useAuth } from '@/components/AuthProvider';
import { subscribeToParentWishlists } from '@/lib/firebase/viewer';
import { ChildWishlistView, childListName } from '@/components/wishlist/ChildWishlistView';
import { ExitChildModeDialog } from '@/components/wishlist/ExitChildModeDialog';
import { LoadingSkeleton } from '@/components/wishlist/LoadingSkeleton';
import { clearChildModeLock, childViewPath, setChildModeLock } from '@/lib/child-mode';
import { Lock } from '@/components/galaxy';
import type { WishlistDoc } from '@/types/firestore';

/**
 * Child mode: a parent's phone showing exactly what the child sees on their
 * own login — the wishes and nothing from the purchase side. Opening this page
 * turns the lock on (see src/lib/child-mode.ts); the lock button in the header
 * asks for the parent's password before leaving.
 */
export default function ChildViewPage({
  params,
}: {
  params: Promise<{ wishlistId: string }>;
}) {
  const { wishlistId: requestedId } = use(params);
  const router = useRouter();
  const { user, role, loading } = useAuth();
  const [parentLists, setParentLists] = useState<WishlistDoc[] | null>(null);
  const [selectedId, setSelectedId] = useState(requestedId);
  const [childName, setChildName] = useState('');
  const [showExit, setShowExit] = useState(false);
  // Set once the password is accepted, so a snapshot arriving before the
  // navigation away can't turn the lock straight back on.
  const unlockedRef = useRef(false);

  useEffect(() => {
    if (!loading && !user) router.replace('/login');
    if (!loading && user && role === 'child') router.replace('/wishlist');
  }, [loading, user, role, router]);

  useEffect(() => {
    if (loading || !user) return;
    return subscribeToParentWishlists(
      user.uid,
      (lists) => setParentLists(lists),
      () => setParentLists([])
    );
  }, [loading, user]);

  const current = parentLists?.find((wl) => wl.id === selectedId) ?? null;
  const childUid = current?.childUid ?? '';

  // The child's lists that this parent manages, in the order the child sees
  // them: the one made with the account first, then the rest oldest first. An
  // account-free list has no child behind it, so it stands alone.
  const createdMs = (wl: WishlistDoc) => wl.createdAt?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
  const lists = !current
    ? []
    : !childUid
      ? [current]
      : parentLists!
          .filter((wl) => wl.childUid === childUid)
          .sort((a, b) => {
            if (a.id === childUid) return -1;
            if (b.id === childUid) return 1;
            return createdMs(a) - createdMs(b);
          });

  // Keep the lock pointing at the list on screen, so a reload — or a child
  // trying another page — lands back here.
  useEffect(() => {
    if (user && current && !unlockedRef.current) setChildModeLock({ uid: user.uid, wishlistId: current.id });
  }, [user, current]);

  // Not (or no longer) a parent of this list — removed from it, or the list was
  // deleted. Child mode has nothing to show, so it ends.
  useEffect(() => {
    if (parentLists !== null && !current) {
      clearChildModeLock();
      router.replace('/dashboard');
    }
  }, [parentLists, current, router]);

  useEffect(() => {
    if (!childUid) return;
    let cancelled = false;
    getDoc(doc(db, 'users', childUid))
      .then((snap) => {
        if (cancelled || !snap.exists()) return;
        const data = snap.data();
        setChildName((data.displayName ?? data.username ?? '').trim());
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [childUid]);

  function selectList(id: string) {
    setSelectedId(id);
    window.history.replaceState(null, '', childViewPath(id));
  }

  // Parents may not write isFavorite directly (firestore.rules) — the API
  // checks parentUids and enforces the same cap the child's own hearts have.
  async function handleToggleFavorite(itemId: string, isFavorite: boolean) {
    const idToken = await auth.currentUser?.getIdToken();
    if (!idToken || !current) throw new Error('Not authenticated');
    const res = await fetch('/api/wishlist/set-favorite', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken, wishlistId: current.id, itemId, isFavorite }),
    });
    if (!res.ok) throw new Error('set-favorite failed');
  }

  function handleUnlocked() {
    const backTo = current?.id ?? requestedId;
    unlockedRef.current = true;
    clearChildModeLock();
    router.replace(`/viewer/${encodeURIComponent(backTo)}`);
  }

  if (loading || !user || !current) return <LoadingSkeleton />;

  const eyebrow = childUid
    ? childName
      ? `${childName}s galax`
      : 'Min galax'
    : childListName(current);

  return (
    <>
      <ChildWishlistView
        key={current.id}
        lists={lists}
        wishlistId={current.id}
        onSelectList={selectList}
        eyebrow={eyebrow}
        onToggleFavorite={handleToggleFavorite}
        headerActions={
          <button
            type="button"
            onClick={() => setShowExit(true)}
            aria-label="Lämna barnläget"
            className="flex items-center justify-center rounded-full"
            style={{
              width: 36,
              height: 36,
              background: 'var(--color-card)',
              border: '1px solid var(--color-card-light)',
              color: 'var(--color-muted)',
            }}
          >
            <Lock size={14} />
          </button>
        }
      />
      {showExit && (
        <ExitChildModeDialog onCancel={() => setShowExit(false)} onUnlocked={handleUnlocked} />
      )}
    </>
  );
}
