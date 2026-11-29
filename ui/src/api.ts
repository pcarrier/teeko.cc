// Calls and watches against teeko.cc's Flower module, through the gateway.
//
// The session token lives in local storage and travels as a bearer
// credential. A watch streams a query's value as server-sent events: Flower
// pushes a new snapshot whenever anything the query read changes.

const TOKEN_KEY = "teeko.token";
const PLAYER_KEY = "teeko.player";
const RECONNECT_MS = 2000;

export class ApiError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
  get signedOut() {
    return (
      this.code === "UNAUTHENTICATED" ||
      this.message.includes("UNAUTHENTICATED")
    );
  }
}

const unavailable = () =>
  new ApiError("UNAVAILABLE", "teeko.cc is unreachable. Retrying…");

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function forget() {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(PLAYER_KEY);
  } catch {}
}

let pending: Promise<string> | undefined;

/** This browser's player ID, starting a session first if needed. */
export function session(): Promise<string> {
  const player = read(PLAYER_KEY);
  if (player && read(TOKEN_KEY)) return Promise.resolve(player);
  pending ??= call<{ player: string; token: string }>(
    "mutate",
    "guest",
    {},
    false
  )
    .then(({ player, token }) => {
      try {
        localStorage.setItem(TOKEN_KEY, token);
        localStorage.setItem(PLAYER_KEY, player);
      } catch {}
      return player;
    })
    .finally(() => (pending = undefined));
  return pending;
}

async function send(
  kind: string,
  method: string,
  args: unknown,
  signed: boolean,
  init: RequestInit = {}
): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  const token = signed && read(TOKEN_KEY);
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    return await fetch(`/api/${kind}/${method}`, {
      method: "POST",
      headers,
      body: JSON.stringify(args),
      ...init,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw unavailable();
  }
}

type Envelope<T> = { ok: boolean; value: T; code?: string; message?: string };

function decode<T>(text: string): T {
  let envelope: Envelope<T>;
  try {
    envelope = JSON.parse(text);
  } catch {
    throw unavailable();
  }
  if (!envelope.ok)
    throw new ApiError(envelope.code ?? "ERROR", envelope.message ?? "");
  return envelope.value;
}

async function call<T>(
  kind: string,
  method: string,
  args: unknown,
  signed = true,
  init?: RequestInit
): Promise<T> {
  const response = await send(kind, method, args, signed, init);
  if (response.status >= 502 && response.status <= 504) throw unavailable();
  return decode<T>(await response.text());
}

/** Call a mutation with this browser's session, starting one if needed. */
export async function mutate<T = null>(
  method: string,
  args: unknown,
  init?: RequestInit
): Promise<T> {
  await session();
  try {
    return await call<T>("mutate", method, args, true, init);
  } catch (e) {
    if (!(e instanceof ApiError && e.signedOut)) throw e;
    forget();
    await session();
    return call<T>("mutate", method, args, true, init);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Watch a query until the returned function is called. Dropped connections
 * reconnect after reporting `onConnection(false)`; a failure the module
 * reports ends the watch with `onError`.
 */
export function watch<T>(
  method: string,
  args: unknown,
  onValue: (value: T) => void,
  onError: (error: ApiError) => void = (e) => console.error(method, e),
  onConnection: (connected: boolean) => void = () => {}
): () => void {
  const controller = new AbortController();
  const { signal } = controller;

  const stream = async (): Promise<ApiError | undefined> => {
    await session();
    const response = await send("watch", method, args, true, { signal });
    if (!response.ok) {
      if (response.status >= 502 && response.status <= 504) return;
      try {
        decode(await response.text());
      } catch (e) {
        if (e instanceof ApiError && e.signedOut) {
          forget();
          return;
        }
        if (e instanceof ApiError && e.code !== "UNAVAILABLE") return e;
      }
      return;
    }
    const reader = response.body?.getReader();
    if (!reader) return;
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      // Server-sent events end with a blank line.
      let end: number;
      while ((end = buffer.indexOf("\n\n")) >= 0) {
        const event = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        let kind = "";
        let data = "";
        for (const line of event.split("\n")) {
          if (line.startsWith("event:")) kind = line.slice(6).trim();
          else if (line.startsWith("data:")) data += line.slice(5).trimStart();
        }
        if (kind === "snapshot") {
          onConnection(true);
          onValue((JSON.parse(data) as { value: T }).value);
        } else if (kind === "error") {
          const failure = JSON.parse(data) as { code: string; message: string };
          if (failure.code === "shutdown") return;
          return new ApiError(failure.code, failure.message);
        }
      }
    }
  };

  (async () => {
    while (!signal.aborted) {
      let failure: ApiError | undefined;
      try {
        failure = await stream();
      } catch {
        failure = undefined;
      }
      if (signal.aborted) return;
      onConnection(false);
      if (failure) return onError(failure);
      await sleep(RECONNECT_MS);
    }
  })();
  return () => controller.abort();
}
