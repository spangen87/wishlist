'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { subscribeToItems, updateItemPosition } from '@/lib/firebase/wishlist';
import type { WishItemDoc, WishlistDoc } from '@/types/firestore';
import { WishItemCard } from '@/components/wishlist/WishItemCard';
import { AddItemForm } from '@/components/wishlist/AddItemForm';
import { EmptyState } from '@/components/wishlist/EmptyState';
import { LoadingSkeleton } from '@/components/wishlist/LoadingSkeleton';
import { MollyBuddy, milestoneMessage } from '@/components/wishlist/MollyBuddy';
import type { MollyReaction, MollyReactionKind } from '@/components/wishlist/MollyBuddy';
import {
  DndContext,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  DragOverlay,
  closestCenter,
} from '@dnd-kit/core';
import type { DragEndEvent } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy, arrayMove } from '@dnd-kit/sortable';
import { NightShell, BrandHeader, Sparkle, Heart } from '@/components/galaxy';

// Name of one of the child's lists in the switcher. The first list usually has
// no title (it was made together with the account), so it gets a default.
export function childListName(wl: WishlistDoc) {
  return wl.title?.trim() || wl.occasion?.name?.trim() || 'Min önskelista';
}

interface ChildWishlistViewProps {
  /** All of the child's lists, in switcher order. */
  lists: WishlistDoc[];
  wishlistId: string;
  onSelectList: (id: string) => void;
  /** Small caps line above the title, e.g. "ELSAS GALAX". */
  eyebrow: string;
  /** Round buttons at the right of the header (settings, log out, …). */
  headerActions: ReactNode;
  /** See WishItemCard — needed when the person at the keyboard is a parent. */
  onToggleFavorite?: (itemId: string, isFavorite: boolean) => Promise<void>;
}

/**
 * The child's own view of a wishlist: the night sky, Molly, drag-and-drop and
 * the "Önska" button. It shows only the wishes themselves — nothing from the
 * purchase side — which is what lets a parent hand over their phone in child
 * mode (/child-view) and get exactly what the child sees on their own login.
 *
 * Remount it with `key={wishlistId}` when switching lists so the previous
 * list's wishes don't flash while the new subscription warms up.
 */
export function ChildWishlistView({
  lists,
  wishlistId,
  onSelectList,
  eyebrow,
  headerActions,
  onToggleFavorite,
}: ChildWishlistViewProps) {
  const [items, setItems] = useState<WishItemDoc[]>([]);
  const [itemsLoading, setItemsLoading] = useState(true);
  const [showAddForm, setShowAddForm] = useState(false);
  const [activeItem, setActiveItem] = useState<WishItemDoc | null>(null);
  // Molly in the header reacts to what happens on the list.
  const [mollyReaction, setMollyReaction] = useState<MollyReaction | null>(null);
  const mollyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [editingIds, setEditingIds] = useState<ReadonlySet<string>>(new Set());

  const reactMolly = useCallback((kind: MollyReactionKind, bubble?: string) => {
    if (mollyTimerRef.current) clearTimeout(mollyTimerRef.current);
    setMollyReaction({ kind, id: Date.now(), bubble });
    // A milestone bubble needs time to be read; a plain reaction is over quickly.
    mollyTimerRef.current = setTimeout(() => setMollyReaction(null), bubble ? 3500 : 1500);
  }, []);

  useEffect(() => () => {
    if (mollyTimerRef.current) clearTimeout(mollyTimerRef.current);
  }, []);

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(TouchSensor, {
      activationConstraint: {
        delay: 250,
        tolerance: 8,
      },
    })
  );

  useEffect(() => {
    // What the list looked like in the previous snapshot. Comparing against it
    // is what tells Molly a wish was added, removed or hearted — whoever did
    // it, so she also cheers when a parent adds one. The first snapshot only
    // sets the baseline: opening a list is not an event.
    let previous: { wishes: number; favorites: number } | null = null;
    return subscribeToItems(
      wishlistId,
      (newItems) => {
        const current = {
          wishes: newItems.length,
          favorites: newItems.filter((i) => i.isFavorite).length,
        };
        if (previous) {
          if (current.wishes > previous.wishes) {
            reactMolly('added', milestoneMessage(current.wishes));
          } else if (current.wishes < previous.wishes) {
            reactMolly('removed');
          } else if (current.favorites > previous.favorites) {
            reactMolly('favorite');
          }
        }
        previous = current;
        setItems(newItems);
        setItemsLoading(false);
      },
      () => setItemsLoading(false)
    );
  }, [wishlistId, reactMolly]);

  function handleEditingChange(itemId: string, editing: boolean) {
    setEditingIds((prev) => {
      const next = new Set(prev);
      if (editing) next.add(itemId);
      else next.delete(itemId);
      return next;
    });
  }

  function handleDragStart(event: { active: { id: string | number } }) {
    const found = items.find((i) => i.id === event.active.id);
    setActiveItem(found ?? null);
  }

  async function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    setActiveItem(null);
    if (!over || active.id === over.id) return;

    // Hearted items live in their own section above the rest, so reordering
    // is only meaningful within the same section.
    const activeDoc = items.find((i) => i.id === active.id);
    const overDoc = items.find((i) => i.id === over.id);
    if (!activeDoc || !overDoc || !!activeDoc.isFavorite !== !!overDoc.isFavorite) return;

    const group = items.filter((i) => !!i.isFavorite === !!activeDoc.isFavorite);
    const oldIndex = group.findIndex((i) => i.id === active.id);
    const newIndex = group.findIndex((i) => i.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;

    const remaining = group.filter((i) => i.id !== active.id);
    const prevPos = remaining[newIndex - 1]?.position ?? null;
    const nextPos = remaining[newIndex]?.position ?? null;

    // Optimistic reorder so the card stays where it was dropped instead of
    // snapping back while the write is in flight; the Firestore subscription
    // remains the source of truth once the snapshot arrives. Only the
    // section's members move — they are written back into the array slots
    // they already occupy so the other section is untouched.
    const previousItems = items;
    const slots = items
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) => !!item.isFavorite === !!activeDoc.isFavorite)
      .map(({ idx }) => idx);
    const reorderedGroup = arrayMove(group, oldIndex, newIndex);
    const optimistic = [...items];
    slots.forEach((slot, k) => {
      optimistic[slot] = reorderedGroup[k];
    });
    setItems(optimistic);

    try {
      await updateItemPosition(wishlistId, active.id as string, prevPos, nextPos);
    } catch {
      setItems(previousItems);
    }
  }

  if (itemsLoading) return <LoadingSkeleton />;

  const lastPosition = items.length > 0 ? items[items.length - 1].position : null;
  // Hearted items float to the top in their own section — same grouping the
  // parents/relatives see, so both sides read the list in the same order.
  const favoriteItems = items.filter((i) => i.isFavorite);
  const otherItems = items.filter((i) => !i.isFavorite);
  const totalFavorites = favoriteItems.length;
  const totalPhotos = items.filter((i) => !!i.photoData).length;
  const isEmpty = items.length === 0 && !showAddForm;
  const showSwitcher = lists.length > 1;
  // A card removed while its edit form was open never reports closing it.
  const mollyThinking = showAddForm || items.some((i) => editingIds.has(i.id));

  const favoriteHandler = (item: WishItemDoc) =>
    onToggleFavorite ? (favorite: boolean) => onToggleFavorite(item.id, favorite) : undefined;

  return (
    <NightShell twinkleCount={28} auroraColor={isEmpty ? '#B28BFF' : '#FF7AB8'}>
      <div className="app-page app-top pb-3">
        <BrandHeader
          eyebrow={eyebrow.toUpperCase()}
          title="Önskestjärnor"
          // On an empty list the big sleeping Molly below is the only one —
          // she "wakes up" into the header once the first wish is on its way.
          showMolly={!isEmpty}
          mollySlot={<MollyBuddy reaction={mollyReaction} thinking={mollyThinking} />}
          rightSlot={headerActions}
        />
        {showSwitcher && (
          <nav aria-label="Mina önskelistor" className="mt-4 -mx-1 px-1 flex gap-2 overflow-x-auto">
            {lists.map((wl) => {
              const active = wl.id === wishlistId;
              return (
                <button
                  key={wl.id}
                  type="button"
                  onClick={() => onSelectList(wl.id)}
                  aria-current={active ? 'page' : undefined}
                  className="shrink-0 rounded-full px-3.5 py-1.5 text-[13px] font-bold"
                  style={
                    active
                      ? { background: 'linear-gradient(135deg, #FF7AB8, #B28BFF)', color: '#fff' }
                      : {
                          background: 'var(--color-card)',
                          border: '1px solid var(--color-card-light)',
                          color: 'var(--color-muted)',
                        }
                  }
                >
                  {childListName(wl)}
                </button>
              );
            })}
          </nav>
        )}
      </div>

      <div className="flex-1 app-page-x-tight app-bottom-fab pt-2 mx-auto w-full max-w-2xl no-overscroll">
        {isEmpty ? (
          <EmptyState onAdd={() => setShowAddForm(true)} />
        ) : (
          <>
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
            >
              {favoriteItems.length > 0 && (
                <section className="mb-5">
                  <h2
                    className="flex items-center gap-1.5 text-[10px] font-bold tracking-caps mb-3 px-1"
                    style={{ color: 'var(--color-pink)' }}
                  >
                    <Heart size={11} color="var(--color-pink)" /> Favoriter
                  </h2>
                  <SortableContext
                    items={favoriteItems.map((i) => i.id)}
                    strategy={verticalListSortingStrategy}
                  >
                    <ul role="list" className="flex flex-col gap-2.5">
                      {favoriteItems.map((item, idx) => (
                        <WishItemCard
                          key={item.id}
                          item={item}
                          wishlistId={wishlistId}
                          totalFavorites={totalFavorites}
                          totalPhotos={totalPhotos}
                          index={idx}
                          onEditingChange={(editing) => handleEditingChange(item.id, editing)}
                          onToggleFavorite={favoriteHandler(item)}
                        />
                      ))}
                    </ul>
                  </SortableContext>
                </section>
              )}
              {otherItems.length > 0 && (
                <section>
                  {favoriteItems.length > 0 && (
                    <h2
                      className="text-[10px] font-bold tracking-caps mb-3 px-1"
                      style={{ color: 'var(--color-muted)' }}
                    >
                      Övriga önskemål
                    </h2>
                  )}
                  <SortableContext
                    items={otherItems.map((i) => i.id)}
                    strategy={verticalListSortingStrategy}
                  >
                    <ul role="list" className="flex flex-col gap-2.5">
                      {otherItems.map((item, idx) => (
                        <WishItemCard
                          key={item.id}
                          item={item}
                          wishlistId={wishlistId}
                          totalFavorites={totalFavorites}
                          totalPhotos={totalPhotos}
                          index={favoriteItems.length + idx}
                          onEditingChange={(editing) => handleEditingChange(item.id, editing)}
                          onToggleFavorite={favoriteHandler(item)}
                        />
                      ))}
                    </ul>
                  </SortableContext>
                </section>
              )}
              <DragOverlay>
                {activeItem ? (
                  <div className="opacity-90 rotate-1 shadow-xl">
                    <WishItemCard
                      item={activeItem}
                      wishlistId={wishlistId}
                      totalFavorites={totalFavorites}
                      totalPhotos={totalPhotos}
                      index={0}
                    />
                  </div>
                ) : null}
              </DragOverlay>
            </DndContext>

            {showAddForm && (
              <div className="mt-4">
                <AddItemForm
                  wishlistId={wishlistId}
                  lastPosition={lastPosition}
                  photoCount={totalPhotos}
                  onClose={() => setShowAddForm(false)}
                />
              </div>
            )}
          </>
        )}
      </div>

      {/* FAB — fixed but offset using the dvh-svh delta to clear the iOS
          browser toolbar. When the URL/tab bar is visible 100svh < 100dvh,
          and that delta equals the toolbar height (env(safe-area-inset-bottom)
          returns 0 in that state in both Safari and Chrome iOS, so we can't
          use it). When the toolbar is collapsed the delta is 0, so we floor
          to a fixed safe-area offset. */}
      {!showAddForm && !isEmpty && (
        <button
          type="button"
          onClick={() => setShowAddForm(true)}
          aria-label="Lägg till önskemål"
          className="anim-fab tap-feedback fixed z-20 flex items-center gap-2 font-display font-bold text-[14px]"
          style={{
            right: 'max(18px, env(safe-area-inset-right))',
            bottom:
              'max(20px, calc(100dvh - 100svh + 20px), calc(env(safe-area-inset-bottom, 0px) + 20px))',
            padding: '14px 22px',
            minHeight: 52,
            borderRadius: 9999,
            color: '#fff',
            background: 'linear-gradient(135deg, #FF7AB8, #B28BFF)',
            border: 'none',
          }}
        >
          <span className="anim-sparkle inline-flex">
            <Sparkle size={14} color="#fff" />
          </span>
          Önska
        </button>
      )}
    </NightShell>
  );
}
