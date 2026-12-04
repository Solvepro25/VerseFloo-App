/** Command ordering and idempotency for a live session (pure, in memory). */

/** Runs tasks one at a time, in the order they were added. A failed task does not block later ones. */
export class SerialQueue {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.tail.then(task);
    this.tail = result.catch(() => undefined);
    return result;
  }
}

/**
 * Remembers recent command results by client and command ID, so a command that is sent again
 * (for example after a reconnect) returns its first result and does not run twice.
 */
export class CommandLog<T> {
  private results = new Map<string, Promise<T>>();

  constructor(private limit: number) {}

  once(clientId: string, commandId: string, run: () => Promise<T>): Promise<T> {
    const key = JSON.stringify([clientId, commandId]);
    const known = this.results.get(key);
    if (known) return known;
    const result = run();
    this.results.set(key, result);
    if (this.results.size > this.limit) this.results.delete(this.results.keys().next().value!);
    return result;
  }
}
