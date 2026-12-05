import { Accessor, Setter, createSignal } from 'solid-js';
import { SessionManager } from '../auth/session-manager';
import { SessionMode } from '../types/domain';
import { AuthError } from '../utils/helpers';

export interface AuthSliceDeps {
  session: SessionManager;
  onResetSyncState: () => void;
  onClearSyncBanner: () => void;
  onSyncErrorBanner: (text: string) => void;
  onGoogleAuthenticated?: () => void;
}

export interface ReconnectOptions {
  suppressBanner?: boolean;
  throwOnError?: boolean;
}

export interface AuthSlice {
  mode: Accessor<SessionMode | null>;
  hasGoogleToken: Accessor<boolean>;
  googleEmail: Accessor<string | null>;
  isSigningIn: Accessor<boolean>;
  authError: Accessor<string | null>;
  accountModalOpen: Accessor<boolean>;
  setAccountModalOpen: Setter<boolean>;
  start: () => void;
  dispose: () => void;
  preloadGisScript: () => void;
  selectGuest: () => void;
  selectGoogle: () => Promise<void>;
  reconnectGoogle: (options?: ReconnectOptions) => Promise<boolean>;
  switchToEntry: () => Promise<void>;
  ensureGoogleToken: () => Promise<boolean>;
  handleAuthError: (err: unknown) => boolean;
}

export function createAuthSlice(deps: AuthSliceDeps): AuthSlice {
  const [mode, setMode] = createSignal<SessionMode | null>(deps.session.getRememberedMode());
  const [hasGoogleToken, setHasGoogleToken] = createSignal(deps.session.hasAccessToken());
  const [googleEmail, setGoogleEmail] = createSignal<string | null>(deps.session.getAccountEmail());
  const [isSigningIn, setIsSigningIn] = createSignal(false);
  const [authError, setAuthError] = createSignal<string | null>(null);
  const [accountModalOpen, setAccountModalOpen] = createSignal(false);

  let unsubscribeAuth: (() => void) | null = null;
  let tokenExpiryTimer: number | null = null;
  let onlineListenerAttached = false;
  let visibilityListenerAttached = false;

  const clearTokenExpiryTimer = (): void => {
    if (tokenExpiryTimer !== null) {
      window.clearTimeout(tokenExpiryTimer);
      tokenExpiryTimer = null;
    }
  };

  const scheduleTokenExpiryTimer = (): void => {
    clearTokenExpiryTimer();
    const expiresAt = deps.session.getTokenExpiresAt();
    if (!expiresAt) return;
    const delayMs = Math.max(0, expiresAt - Date.now());
    tokenExpiryTimer = window.setTimeout(() => {
      tokenExpiryTimer = null;
      setHasGoogleToken(deps.session.hasAccessToken());
    }, delayMs + 50);
  };

  const syncTokenFreshness = (): void => {
    const hasToken = deps.session.hasAccessToken();
    setHasGoogleToken(hasToken);
    if (hasToken) {
      scheduleTokenExpiryTimer();
    } else {
      clearTokenExpiryTimer();
    }
  };

  const preloadGisScript = (): void => {
    void deps.session.preloadGisScript?.();
  };

  const handleOnline = (): void => {
    if (mode() === 'google') {
      syncTokenFreshness();
      preloadGisScript();
    }
  };

  const handleVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      if (mode() === 'google') {
        syncTokenFreshness();
      }
    }
  };

  const start = (): void => {
    unsubscribeAuth = deps.session.subscribeAuthChanges((state) => {
      setHasGoogleToken(state.hasToken);
      setGoogleEmail(state.email);
      if (state.hasToken) {
        scheduleTokenExpiryTimer();
      } else {
        clearTokenExpiryTimer();
      }
    });

    if (mode() === 'google') {
      preloadGisScript();
    }

    if (
      typeof window !== 'undefined' &&
      typeof window.addEventListener === 'function' &&
      !onlineListenerAttached
    ) {
      window.addEventListener('online', handleOnline);
      onlineListenerAttached = true;
    }

    if (
      typeof document !== 'undefined' &&
      typeof document.addEventListener === 'function' &&
      !visibilityListenerAttached
    ) {
      document.addEventListener('visibilitychange', handleVisibilityChange);
      visibilityListenerAttached = true;
    }
  };

  const dispose = (): void => {
    if (unsubscribeAuth) {
      unsubscribeAuth();
      unsubscribeAuth = null;
    }
    if (
      onlineListenerAttached &&
      typeof window !== 'undefined' &&
      typeof window.removeEventListener === 'function'
    ) {
      window.removeEventListener('online', handleOnline);
      onlineListenerAttached = false;
    }
    if (
      visibilityListenerAttached &&
      typeof document !== 'undefined' &&
      typeof document.removeEventListener === 'function'
    ) {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      visibilityListenerAttached = false;
    }
    clearTokenExpiryTimer();
  };

  const selectGuest = (): void => {
    clearTokenExpiryTimer();
    deps.session.chooseGuest();
    deps.onResetSyncState();
    setAuthError(null);
    setHasGoogleToken(false);
    setGoogleEmail(null);
    deps.onClearSyncBanner();
    setMode('guest');
  };

  const selectGoogle = async (): Promise<void> => {
    setIsSigningIn(true);
    setAuthError(null);
    try {
      await deps.session.signInWithGoogle({
        interactiveAccountPicker: !deps.session.getAccountEmail(),
      });
      setHasGoogleToken(deps.session.hasAccessToken());
      setGoogleEmail(deps.session.getAccountEmail());
      scheduleTokenExpiryTimer();
      setMode('google');
      deps.onClearSyncBanner();
      deps.onGoogleAuthenticated?.();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.');
    } finally {
      setIsSigningIn(false);
    }
  };

  const reconnectGoogle = async (options: ReconnectOptions = {}): Promise<boolean> => {
    deps.onClearSyncBanner();
    try {
      await deps.session.signInWithGoogle({ interactiveAccountPicker: false });
      setHasGoogleToken(deps.session.hasAccessToken());
      setGoogleEmail(deps.session.getAccountEmail());
      scheduleTokenExpiryTimer();
      deps.onGoogleAuthenticated?.();
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not reconnect Google account.';
      if (!options.suppressBanner) {
        deps.onSyncErrorBanner(message);
      }
      if (options.throwOnError) {
        throw err instanceof Error ? err : new Error(message);
      }
      return false;
    }
  };

  const switchToEntry = async (): Promise<void> => {
    clearTokenExpiryTimer();
    await deps.session.clearSessionAndReturnToEntry();
    deps.onResetSyncState();
    setHasGoogleToken(false);
    setGoogleEmail(null);
    deps.onClearSyncBanner();
    setMode(null);
  };

  const ensureGoogleToken = async (): Promise<boolean> => {
    if (deps.session.hasAccessToken()) return true;
    await reconnectGoogle();
    return deps.session.hasAccessToken();
  };

  const handleAuthError = (err: unknown): boolean => {
    if (err instanceof AuthError) {
      deps.session.clearAccessTokenOnly();
      setHasGoogleToken(false);
      return true;
    }
    return false;
  };

  return {
    mode,
    hasGoogleToken,
    googleEmail,
    isSigningIn,
    authError,
    accountModalOpen,
    setAccountModalOpen,
    start,
    dispose,
    preloadGisScript,
    selectGuest,
    selectGoogle,
    reconnectGoogle,
    switchToEntry,
    ensureGoogleToken,
    handleAuthError,
  };
}
