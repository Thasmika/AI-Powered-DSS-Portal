export const NOTICES_CHANGED = 'dss:notices-changed';

/** Tells the bell to count again now, for example after notices were marked read. */
export function noticesChanged(): void {
  window.dispatchEvent(new Event(NOTICES_CHANGED));
}
