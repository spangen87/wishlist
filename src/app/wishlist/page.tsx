'use client';
import { use, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/components/AuthProvider';
import { signOut } from 'firebase/auth';
import { auth } from '@/lib/firebase/client';
import { getOrCreateWishlist, subscribeToChildWishlists } from '@/lib/firebase/wishlist';
import type { WishlistDoc } from '@/types/firestore';
import { LoadingSkeleton } from '@/components/wishlist/LoadingSkeleton';
import { ChildWishlistView } from '@/components/wishlist/ChildWishlistView';
import { Cog, LogOut } from '@/components/galaxy';

export default function WishlistPage({
  searchParams,
}: {
  searchParams: Promise<{ list?: string }>;
}) {
  // ?list= picks which of the child's lists to open — settings links back here with it.
  const { list: requestedListId } = use(searchParams);
  const router = useRouter();
  const { user, role, loading } = useAuth();
  const [lists, setLists] = useState<WishlistDoc[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(requestedListId ?? null);

  const displayName = (() => {
    if (!user) return 'Min galax';
    const name = user.displayName || (user.email ? user.email.split('@')[0] : '');
    return name ? `${name}s galax` : 'Min galax';
  })();

  useEffect(() => {
    if (!loading && !user) {
      router.push('/login');
    }
  }, [loading, user, router]);

  useEffect(() => {
    if (!loading && user && role === 'viewer') {
      router.push('/dashboard');
    }
  }, [loading, user, role, router]);

  // The child's lists: the one made with the account (ID = their UID) first,
  // then the ones their parents added, oldest first.
  useEffect(() => {
    if (loading || !user) return;
    let creating = false;
    const unsubscribe = subscribeToChildWishlists(
      user.uid,
      (found) => {
        if (found.length === 0) {
          // First login: no list yet. The snapshot fires again once it exists.
          if (!creating) {
            creating = true;
            getOrCreateWishlist(user.uid).catch(() => setLists([]));
          }
          return;
        }
        const createdMs = (wl: WishlistDoc) => wl.createdAt?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
        setLists(
          [...found].sort((a, b) => {
            if (a.id === user.uid) return -1;
            if (b.id === user.uid) return 1;
            return createdMs(a) - createdMs(b);
          })
        );
      },
      () => {
        // The query was refused — fall back to the one list we know the ID of.
        getOrCreateWishlist(user.uid)
          .then((id) => setLists([{ id, childUid: user.uid } as WishlistDoc]))
          .catch(() => setLists([]));
      }
    );
    return unsubscribe;
  }, [loading, user]);

  // The requested list if it still exists, otherwise the first one.
  const wishlistId =
    lists?.find((wl) => wl.id === selectedId)?.id ?? lists?.[0]?.id ?? null;

  function selectList(id: string) {
    setSelectedId(id);
    // Keep the choice in the URL so a reload or the way back from settings
    // lands on the same list, without a round-trip through the router.
    window.history.replaceState(null, '', `/wishlist?list=${encodeURIComponent(id)}`);
  }

  if (loading || lists === null) return <LoadingSkeleton />;
  if (!user || !wishlistId) return null;

  const roundButton = {
    width: 36,
    height: 36,
    background: 'var(--color-card)',
    border: '1px solid var(--color-card-light)',
    color: 'var(--color-muted)',
  };

  return (
    <ChildWishlistView
      key={wishlistId}
      lists={lists}
      wishlistId={wishlistId}
      onSelectList={selectList}
      eyebrow={displayName}
      headerActions={
        <>
          <a
            href={`/wishlist/${wishlistId}/settings`}
            aria-label="Inställningar för önskelistan"
            className="flex items-center justify-center rounded-full"
            style={roundButton}
          >
            <Cog size={14} />
          </a>
          <button
            type="button"
            onClick={async () => {
              await signOut(auth);
              router.push('/login');
            }}
            aria-label="Logga ut"
            className="flex items-center justify-center rounded-full"
            style={roundButton}
          >
            <LogOut size={14} />
          </button>
        </>
      }
    />
  );
}
