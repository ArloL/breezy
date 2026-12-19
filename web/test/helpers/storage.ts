/** Storage in memory, as web/sync/idb.ts keeps it; `failing` makes saves reject, and `silent` holds every answer until
 * it resolves, as IndexedDB does whose open never answers (#419). */
export class MemoryStorage {
  data: Map<string, unknown>;
  failing: boolean;
  silent: Promise<unknown> | null;

  constructor(entries: Record<string, unknown> = {}) {
    this.data = new Map(Object.entries(structuredClone(entries)));
    this.failing = false;
    this.silent = null;
  }

  async loadAll() {
    await this.silent;
    return structuredClone(Object.fromEntries(this.data));
  }

  async save(key: string, value: unknown) {
    await this.silent;
    if (this.failing) throw new Error("full");
    this.data.set(key, structuredClone(value));
  }

  async remove(key: string) {
    await this.silent;
    this.data.delete(key);
  }
}
