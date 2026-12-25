import type { RichInstall } from './session';
import type { Prepared } from './rich-transport';

// Only the sealed Blob and its binding survive dismissal. No open form,
// capability, console hook or persistent recovery marker is retained.
interface Held {
  prepared: Prepared;
  principal: AbortSignal;
  revision: number;
  expires: number;
  discard(): void;
}

const waiting = new WeakMap<RichInstall, Held>();

export function park(
  install: RichInstall,
  principal: AbortSignal,
  revision: number,
  expires: number,
  prepared: Prepared
) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const timer = setTimeout(discard, expires - Date.now());
  function discard() {
    clearTimeout(timer);
    lifetime.abort();
    waiting.delete(install);
  }
  principal.addEventListener('abort', discard, { signal });
  window.addEventListener('pagehide', discard, { signal });
  document.addEventListener('visibilitychange', discard, { signal });
  waiting.set(install, { prepared, principal, revision, expires, discard });
  return signal;
}

export function takeHeld(install: RichInstall) {
  const entry = waiting.get(install);
  entry?.discard();
  return entry;
}
