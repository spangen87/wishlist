'use client';
import { useState } from 'react';
import { EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth';
import { auth } from '@/lib/firebase/client';
import { Lock } from '@/components/galaxy';

interface ExitChildModeDialogProps {
  onCancel: () => void;
  /** Called once the parent has proven who they are. */
  onUnlocked: () => void;
}

/**
 * The way out of child mode: the parent's own password, checked against
 * Firebase by re-authenticating the signed-in account. Anything simpler (a
 * long press, a sum to solve) is something a child figures out quickly.
 */
export function ExitChildModeDialog({ onCancel, onUnlocked }: ExitChildModeDialogProps) {
  const [password, setPassword] = useState('');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const user = auth.currentUser;
    if (!user?.email || !password) return;
    setChecking(true);
    setError(null);
    try {
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
      onUnlocked();
    } catch (err) {
      const code = (err as { code?: string }).code ?? '';
      setError(
        code === 'auth/too-many-requests'
          ? 'För många försök. Vänta en stund och försök igen.'
          : code === 'auth/network-request-failed'
            ? 'Ingen anslutning. Kontrollera internet och försök igen.'
            : 'Fel lösenord.'
      );
      setPassword('');
    } finally {
      setChecking(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center px-4"
      style={{ background: 'rgba(8, 10, 28, 0.78)' }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCancel();
      }}
    >
      <form
        onSubmit={handleSubmit}
        role="dialog"
        aria-modal="true"
        aria-labelledby="exit-child-mode-title"
        className="night-card w-full max-w-sm p-5 flex flex-col gap-3"
      >
        <div className="flex items-center gap-2">
          <Lock size={16} color="var(--color-cyan)" />
          <h2 id="exit-child-mode-title" className="font-display font-bold text-[18px]">
            Lämna barnläget
          </h2>
        </div>
        <p className="text-[13px] leading-snug" style={{ color: 'var(--color-muted)' }}>
          Skriv ditt lösenord för att komma tillbaka till föräldravyn.
        </p>
        <input
          type="password"
          autoComplete="current-password"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="night-input"
          aria-label="Ditt lösenord"
          placeholder="Lösenord"
        />
        {error && (
          <p role="alert" className="text-[12px]" style={{ color: 'var(--color-pink)' }}>
            {error}
          </p>
        )}
        <div className="flex gap-3 flex-wrap mt-1">
          <button type="submit" disabled={checking || !password} className="neon-cta">
            {checking ? 'Kontrollerar…' : 'Lås upp'}
          </button>
          <button type="button" onClick={onCancel} className="neon-cta-outline">
            Avbryt
          </button>
        </div>
      </form>
    </div>
  );
}
