/** Long work as a generator that stops after every small step, so that a page can go on in between */
export type Steps<T> = Generator<void, T, void>;

/** All steps at once */
export function finish<T>(steps: Steps<T>): T {
  for (;;) {
    const { done, value } = steps.next();
    if (done) {
      return value;
    }
  }
}

/** Lets the page paint and take input. A timer would wait 4 ms every time. */
const pause = (): Promise<void> =>
  new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });

/** Steps for at most `sliceMs` at a time. Undefined when `isOver` said before the end that nobody waits for it any more. */
export async function inSlices<T>(steps: Steps<T>, isOver: () => boolean, sliceMs = 8): Promise<T | undefined> {
  for (;;) {
    const until = performance.now() + sliceMs;
    do {
      const { done, value } = steps.next();
      if (done) {
        return value;
      }
    } while (performance.now() < until);
    await pause();
    if (isOver()) {
      return undefined;
    }
  }
}
