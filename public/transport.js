// Relative to this module, so the same UI works at / and /games/kotori-klick/.
export const appBase = new URL('./', import.meta.url);
export const appUrl = path => new URL(path.replace(/^\/+/, ''), appBase).href;

// Short requests also work on shared PHP hosting without holding a worker open.
export function watchState(onState, onError) {
  let stopped = false;
  let controller;
  let timer;
  async function poll() {
    controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    let delay = 500;
    try {
      const response = await fetch(appUrl('api/state'), { cache: 'no-store', signal: controller.signal });
      if (!response.ok) throw new Error('Verbindung fehlgeschlagen.');
      const state = await response.json();
      if (!stopped) onState(state);
    } catch (error) {
      delay = 1000;
      if (!stopped) onError(error);
    } finally {
      clearTimeout(timeout);
      if (!stopped) timer = setTimeout(poll, delay);
    }
  }
  poll();
  return () => { stopped = true; clearTimeout(timer); controller?.abort(); };
}
