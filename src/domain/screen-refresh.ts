export function createScreenRefresh() {
  const readers = new Set<() => Promise<unknown>>();
  let pending: Promise<unknown> | undefined;
  return {
    subscribe(reader: () => Promise<unknown>) {
      readers.add(reader);
      return () => { readers.delete(reader); };
    },
    run() {
      pending ??= Promise.allSettled([...readers].map(reader => Promise.resolve().then(reader)))
        .finally(() => { pending = undefined; });
      return pending;
    },
  };
}

// Foreground polling and a manual swipe can share the same read.
export function coalesceRead(read: () => Promise<void>) {
  let pending: Promise<void> | undefined;
  return () => pending ??= read().finally(() => { pending = undefined; });
}
