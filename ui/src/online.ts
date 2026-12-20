// The online module's types, and hooks that keep them current.

import { useEffect, useRef, useState } from "preact/hooks";
import { Board } from "teeko-cc-common/src/model";
import { Account, ApiError, getToken, onToken, watch } from "./api";

export type { Account };
export type Player = { id: string; name: string };
export type Status = "Waiting" | "Playing" | "Finished";
export type Summary = {
  id: string;
  /** Blue, then Red once someone joins. */
  players: Player[];
  status: Status;
  winner: number | null;
  moves: number;
};
export type Listing = { items: Summary[]; more: boolean };
export type WireBoard = { a: number; b: number; m: number[][] };
export type GameView = {
  summary: Summary;
  board: WireBoard;
  seat: number | null;
  p: boolean;
  analyzed: boolean;
  rematch: string | null;
};
export type Peer = { id: string; name: string; voice: boolean };

/** Games per listing page; ask for more by raising the limit. */
export const PAGE_SIZE = 25;
export const NICKNAME_MAX = 32;

export function toBoard(board: WireBoard, p: boolean): Board {
  return {
    a: board.a,
    b: board.b,
    m: board.m.map((action) =>
      action.length === 1 ? action[0] : [action[0], action[1]],
    ),
    p,
  };
}

/** This browser's session token, following sign-ins in any tab. */
export function useToken(): string | null {
  const [token, setToken] = useState(getToken);
  useEffect(() => {
    const stop = onToken(setToken);
    return () => {
      stop();
    };
  }, []);
  return token;
}

export type Watched<T> = {
  value?: T;
  connected: boolean;
  error?: ApiError;
};

/**
 * Watch a query while `args` is not null, restarting when its arguments or
 * the session change.
 */
export function useWatch<T>(method: string, args: object | null): Watched<T> {
  const token = useToken();
  const [state, setState] = useState<Watched<T>>({ connected: false });
  const key = args === null ? null : JSON.stringify(args);
  const shownKey = useRef<string | null>(null);
  useEffect(() => {
    // A new query starts blank; the same one keeps its last value while it
    // reconnects under a new session, so nothing on screen flickers away.
    if (shownKey.current !== `${method} ${key}`) setState({ connected: false });
    else setState((state) => ({ ...state, connected: false }));
    shownKey.current = `${method} ${key}`;
    if (key === null) return;
    return watch<T>(
      method,
      JSON.parse(key),
      (value) => setState({ value, connected: true }),
      (error) => setState((state) => ({ ...state, error })),
      (connected) => setState((state) => ({ ...state, connected })),
    );
  }, [method, key, token]);
  return state;
}

export const names = (summary: Summary) =>
  summary.players.map((player) => player.name).join(" · ");
