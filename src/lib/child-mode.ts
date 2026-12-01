/**
 * Child mode — a parent hands their phone to a child who has no phone of
 * their own, so the child can add wishes without seeing who is buying what.
 *
 * The lock lives in localStorage on this device only: while it is set for the
 * signed-in parent, ChildModeGuard keeps every page except /child-view out of
 * reach (back button, reload, typed URL, reopening the app). Only the parent's
 * password lifts it — see ExitChildModeDialog.
 *
 * This is a guard against peeking on a shared device, not a security
 * boundary: the parent is still signed in, and the rules still let them read
 * the purchase side. It keeps a curious child from stumbling into it.
 */
export interface ChildModeLock {
  /** The parent who turned child mode on — other accounts on the device are unaffected. */
  uid: string;
  /** The list the child is on; reopening the app lands there. */
  wishlistId: string;
}

const STORAGE_KEY = 'onskestjarnan.childMode';
const CHANGE_EVENT = 'onskestjarnan:child-mode';

export const CHILD_VIEW_PREFIX = '/child-view/';

export function childViewPath(wishlistId: string) {
  return `${CHILD_VIEW_PREFIX}${encodeURIComponent(wishlistId)}`;
}

// Cached raw value → parsed lock, so useSyncExternalStore gets the same object
// back until the stored value actually changes.
let cachedRaw: string | null = null;
let cachedLock: ChildModeLock | null = null;

export function readChildModeLock(): ChildModeLock | null {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
  if (raw === cachedRaw) return cachedLock;
  cachedRaw = raw;
  cachedLock = null;
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (typeof parsed?.uid === 'string' && typeof parsed?.wishlistId === 'string') {
        cachedLock = { uid: parsed.uid, wishlistId: parsed.wishlistId };
      }
    } catch {
      // A malformed value counts as no lock.
    }
  }
  return cachedLock;
}

export function setChildModeLock(lock: ChildModeLock) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(lock));
  } catch {
    // Storage blocked (private mode): child mode still works for this visit,
    // it just won't survive a reload.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function clearChildModeLock() {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing stored, nothing to clear.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** For useSyncExternalStore: fires on changes in this tab and in other tabs. */
export function subscribeToChildModeLock(onChange: () => void) {
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}
