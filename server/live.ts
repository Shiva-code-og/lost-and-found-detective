import type { User } from '../shared/types.ts';
import { sessionUser } from './auth.ts';
import { one } from './db.ts';

const encode = new TextEncoder();
type Listener = { request: Request; user: User; stream: ReadableStreamDefaultController<Uint8Array>; revision: number; engine: string; checkedAt: number };
const listeners = new Set<Listener>();
let timer: ReturnType<typeof setInterval> | undefined;

function send(listener: Listener, event: string, value: string) {
  listener.stream.enqueue(encode.encode(`event: ${event}\ndata: ${value}\n\n`));
}

function remove(listener: Listener) {
  listeners.delete(listener);
  if (!listeners.size && timer) { clearInterval(timer); timer = undefined; }
}

function pump() {
  const time = Date.now();
  const versions = new Map<string, number>();
  const engine = one<{ value: string }>(`SELECT value FROM settings WHERE key='engine_mode'`)?.value || 'starting';
  for (const listener of listeners) {
    try {
      if (time - listener.checkedAt >= 12_000) {
        if (sessionUser(listener.request.headers)?.id !== listener.user.id) {
          listener.stream.close(); remove(listener); continue;
        }
        send(listener, 'heartbeat', '1');
        listener.checkedAt = time;
      }
      let revision = versions.get(listener.user.id);
      if (revision === undefined) {
        revision = one<{ version: number }>('SELECT version FROM live_revisions WHERE user_id=?', listener.user.id)?.version || 0;
        versions.set(listener.user.id, revision);
      }
      if (revision !== listener.revision || engine !== listener.engine) {
        listener.revision = revision; listener.engine = engine;
        send(listener, 'revision', JSON.stringify({ revision, engine }));
      }
    } catch { remove(listener); }
  }
}

export function liveResponse(request: Request, user: User) {
  let listener: Listener;
  const body = new ReadableStream<Uint8Array>({
    start(stream) {
      listener = { request, user, stream, revision: -1, engine: '', checkedAt: Date.now() };
      listeners.add(listener);
      request.signal.addEventListener('abort', () => remove(listener), { once: true });
      if (!timer) { timer = setInterval(pump, 350); timer.unref(); }
      pump();
    },
    cancel() { if (listener) remove(listener); },
  });
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'private, no-store, no-transform', 'X-Accel-Buffering': 'no' } });
}
