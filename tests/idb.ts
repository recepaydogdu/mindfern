/** Tarayıcının IndexedDB'sinin sınamalara yeten taklidi: aynı `disk` iki sekmede kullanılabilir. */
export type Disk = Map<string, Map<string, unknown>>;
type Asked = { result?: unknown; onsuccess?: () => void; onerror?: () => void; onupgradeneeded?: () => void };

export const fakeIdb = (disk: Disk) => ({
  open(name: string) {
    const stores = (store: string) => disk.get(`${name}/${store}`)!;
    const base = {
      close: () => {},
      createObjectStore: (store: string) => disk.set(`${name}/${store}`, new Map()),
      transaction: () => {
        const now: { oncomplete?: () => void; objectStore: (store: string) => object } = {

          objectStore: (store) => ({
            put: (value: { id: string }) => void stores(store).set(value.id, structuredClone(value)),
            delete: (id: string) => void stores(store).delete(id),
            clear: () => stores(store).clear(),
            count: () => {
              const asked: Asked = { result: stores(store).size };
              queueMicrotask(() => asked.onsuccess?.());
              return asked;
            },
            getAll: () => ({ result: [...stores(store).values()].map((each) => structuredClone(each)) }),
          }),
        };
        setTimeout(() => now.oncomplete?.());
        return now;
      },
    };
    const asked: Asked = { result: base };
    setTimeout(() => {
      if (![...disk.keys()].some((key) => key.startsWith(`${name}/`))) asked.onupgradeneeded?.();
      asked.onsuccess?.();
    });
    return asked;
  },
});
