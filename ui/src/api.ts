// Calls and watches against teeko.cc's Flower module, through the gateway.
//
// The session token lives in local storage and travels as a bearer
// credential; tabs share it and follow each other's sign-ins and sign-outs.
// A watch streams a query's value as server-sent events: Flower pushes a new
// snapshot whenever anything the query read changes.

const TOKEN_KEY = "teeko.token";
const RECONNECT_MS = 2000;

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
  /** The session is unknown or over: the browser needs a new one. */
  get signedOut() {
    return (
      this.code === "UNAUTHENTICATED" ||
      this.code === "unauthorized" ||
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

const listeners = new Set<(token: string | null) => void>();

export function getToken(): string | null {
  return read(TOKEN_KEY);
}

/** Follow sign-ins and sign-outs, from this tab or others. */
export function onToken(listener: (token: string | null) => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Storage may be disabled. Still notify listeners in this tab.
  }
  listeners.forEach((listener) => listener(token));
}

window.addEventListener("storage", (event) => {
  if (event.key === TOKEN_KEY)
    listeners.forEach((listener) => listener(event.newValue));
});

export type Account = { id: string; name: string; registered: boolean };
export type SignedIn = { account: Account; token: string };

/** The nickname this browser used before accounts, to carry over once. */
function legacyNickname(): string | undefined {
  return read("nickname")?.trim() || undefined;
}

let pending: Promise<void> | undefined;

/** Make sure this browser has a session, starting as a new guest if not. */
export function ensureSession(): Promise<void> {
  if (getToken()) return Promise.resolve();
  pending ??= (async () => {
    const signedIn = await call<SignedIn>("mutate", "guest", {}, null);
    // An earlier guest request may finish after a successful passkey sign-in.
    if (getToken()) return;
    setToken(signedIn.token);
    const nickname = legacyNickname();
    if (nickname) {
      try {
        localStorage.removeItem("nickname");
        await call("mutate", "rename", { name: nickname.slice(0, 32) });
      } catch {
        // A legacy nickname is optional for the new session.
      }
    }
  })().finally(() => (pending = undefined));
  return pending;
}

async function send(
  kind: string,
  method: string,
  args: unknown,
  token: string | null,
  init: RequestInit = {},
): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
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
  token: string | null = getToken(),
  init?: RequestInit,
): Promise<T> {
  const response = await send(kind, method, args, token, init);
  if (response.status >= 502 && response.status <= 504) throw unavailable();
  return decode<T>(await response.text());
}

/** Call a mutation with this browser's session, starting one if needed. */
export async function mutate<T = null>(
  method: string,
  args: unknown,
  init?: RequestInit,
): Promise<T> {
  await ensureSession();
  const token = getToken();
  try {
    return await call<T>("mutate", method, args, token, init);
  } catch (e) {
    if (!(e instanceof ApiError && e.signedOut) || token !== getToken())
      throw e;
    setToken(null);
    await ensureSession();
    return call<T>("mutate", method, args, getToken(), init);
  }
}

/** Call a mutation as a given session, or none. */
export function mutateAs<T>(
  method: string,
  args: unknown,
  token: string | null,
): Promise<T> {
  return call<T>("mutate", method, args, token);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Watch a query until the returned function is called, signed in when the
 * browser has a session. Dropped connections reconnect after reporting
 * `onConnection(false)`; a failure the module reports ends the watch with
 * `onError`. A session the server no longer accepts is dropped, and the
 * watch carries on anonymously.
 */
export function watch<T>(
  method: string,
  args: unknown,
  onValue: (value: T) => void,
  onError: (error: ApiError) => void = (e) => console.error(method, e),
  onConnection: (connected: boolean) => void = () => {},
): () => void {
  const controller = new AbortController();
  const { signal } = controller;

  const stream = async (): Promise<ApiError | undefined> => {
    const token = getToken();
    const response = await send("watch", method, args, token, { signal });
    if (!response.ok) {
      if (response.status >= 502 && response.status <= 504) return;
      try {
        decode(await response.text());
      } catch (e) {
        if (e instanceof ApiError && e.signedOut && token) {
          if (token === getToken()) setToken(null);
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
          const error = new ApiError(failure.code, failure.message);
          if (token && error.signedOut && token === getToken()) setToken(null);
          return error;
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
