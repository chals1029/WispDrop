export class AsyncQueue<T> implements AsyncIterableIterator<T> {
  private items: { value: T; size: number }[] = [];
  private size = 0;
  private ended = false;
  private failure?: Error;
  private waiting?: { resolve: (result: IteratorResult<T>) => void; reject: (error: Error) => void };

  constructor(private readonly capacity: number) {}

  get bufferedSize(): number { return this.size; }
  get bufferedCount(): number { return this.items.length; }

  push(value: T, size = 1): boolean {
    if (this.ended) return false;
    if (this.waiting) {
      const { resolve } = this.waiting;
      this.waiting = undefined;
      resolve({ value, done: false });
      return true;
    }
    if (this.size + size > this.capacity) return false;
    this.items.push({ value, size });
    this.size += size;
    return true;
  }

  end(error?: Error): void {
    if (this.ended) return;
    this.ended = true;
    this.failure = error;
    if (error) {
      this.items = [];
      this.size = 0;
    }
    const waiting = this.waiting;
    this.waiting = undefined;
    if (error) waiting?.reject(error);
    else waiting?.resolve({ value: undefined, done: true });
  }

  async next(): Promise<IteratorResult<T>> {
    const item = this.items.shift();
    if (item) {
      this.size -= item.size;
      return { value: item.value, done: false };
    }
    if (this.failure) throw this.failure;
    if (this.ended) return { value: undefined, done: true };
    if (this.waiting) throw new Error("Queue already has a reader");
    return new Promise((resolve, reject) => { this.waiting = { resolve, reject }; });
  }

  async return(): Promise<IteratorResult<T>> {
    this.end();
    return { value: undefined, done: true };
  }

  [Symbol.asyncIterator](): AsyncIterableIterator<T> { return this; }
}
