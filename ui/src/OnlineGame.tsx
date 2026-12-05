// An online game: waiting for an opponent, playing, or finished and open to
// replay and rematch. Presence and voice chat cover everyone on the page.

import { FunctionComponent } from "preact";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "preact/hooks";
import { Text } from "preact-i18n";
import { FontAwesomeIcon } from "@aduh95/preact-fontawesome";
import { faUserPlus } from "@fortawesome/free-solid-svg-icons/faUserPlus";
import { faClipboardCheck } from "@fortawesome/free-solid-svg-icons/faClipboardCheck";
import { faRotate } from "@fortawesome/free-solid-svg-icons/faRotate";
import { faEye } from "@fortawesome/free-solid-svg-icons/faEye";
import { faRightToBracket } from "@fortawesome/free-solid-svg-icons/faRightToBracket";
import { faXmark } from "@fortawesome/free-solid-svg-icons/faXmark";
import { Board, emptyBoard, RTCSignal } from "teeko-cc-common/src/model";
import { Account, ensureSession, mutate, watch } from "./api";
import { Game } from "./Game";
import { OnlineStatus, TitleBar } from "./TitleBar";
import { GameView, Peer, toBoard, useToken, useWatch } from "./online";
import { Signaling, useVoiceChat } from "./useVoiceChat";

const HEARTBEAT_MS = 20_000;

type Received = {
  id: string;
  from: string;
  room: string;
  kind: RTCSignal["type"];
  payload: unknown;
};

export const OnlineGame: FunctionComponent<{
  id: string;
  account?: Account;
  link: (path: string) => { href: string; onClick: (e: MouseEvent) => void };
  navigate: (path: string) => void;
  onError: (error: unknown) => void;
}> = ({ id, account, link, navigate, onError }) => {
  const token = useToken();
  const audio = useMemo(() => new Audio("/bell.opus"), []);
  const game = useWatch<GameView>("game", { id });
  const presence = useWatch<Peer[]>("presence", { id });
  const view = game.value;
  const status = view?.summary.status;
  const seat = view?.seat ?? null;

  // The board as the server last sent it, and as shown with a pending move.
  const serverBoard = useMemo(
    () => (view ? toBoard(view.board, view.p) : emptyBoard()),
    [view]
  );
  const [shown, setShown] = useState<Board>(serverBoard);
  useEffect(() => setShown(serverBoard), [serverBoard]);
  const shownRef = useRef(shown);
  shownRef.current = shown;

  // Ring when an opponent arrives in a game this browser is waiting on.
  const previousStatus = useRef(status);
  useEffect(() => {
    if (previousStatus.current === "Waiting" && status === "Playing")
      audio.play().catch(() => {});
    previousStatus.current = status;
  }, [status]);

  // Presence: a heartbeat while the page is open, including the voice flag.
  const voiceRef = useRef(false);
  const heartbeatRef = useRef<() => void>(() => {});
  useEffect(() => {
    let stopped = false;
    const heartbeat = () => {
      if (!stopped)
        mutate("here", { id, voice: voiceRef.current }).catch(() => {});
    };
    heartbeatRef.current = heartbeat;
    ensureSession().then(heartbeat).catch(onError);
    const interval = setInterval(heartbeat, HEARTBEAT_MS);
    const leave = () =>
      mutate("leave", { id }, { keepalive: true }).catch(() => {});
    window.addEventListener("pagehide", leave);
    return () => {
      stopped = true;
      clearInterval(interval);
      window.removeEventListener("pagehide", leave);
      heartbeatRef.current = () => {};
      leave();
    };
  }, [id, token]);

  // Voice chat: signals wait in this account's inbox until acknowledged.
  const rtcSignalHandlerRef = useRef<((signal: RTCSignal) => void) | null>(
    null
  );
  const onRTCSignal = useCallback((handler: (signal: RTCSignal) => void) => {
    rtcSignalHandlerRef.current = handler;
  }, []);
  useEffect(() => {
    if (!token) return;
    const handled = new Set<string>();
    return watch<Received[]>("inbox", {}, (signals) => {
      const fresh = signals.filter((signal) => !handled.has(signal.id));
      if (fresh.length === 0) return;
      for (const signal of fresh) {
        handled.add(signal.id);
        if (signal.room === id)
          rtcSignalHandlerRef.current?.({
            type: signal.kind,
            from: signal.from,
            to: "",
            payload: signal.payload,
          });
      }
      mutate("ack", { ids: fresh.map((signal) => signal.id) }).catch(
        console.error
      );
    });
  }, [id, token]);
  const signaling = useMemo<Signaling>(
    () => ({
      send: ({ to, type, payload }) => {
        mutate("signal", {
          room: id,
          to,
          kind: type,
          payload: payload ?? null,
        }).catch((e) => console.error("signal", e));
      },
      setVoice: (enabled) => {
        voiceRef.current = enabled;
        heartbeatRef.current();
      },
    }),
    [id]
  );
  const others = (presence.value ?? []).filter(
    (peer) => peer.id !== account?.id
  );
  const voiceChat = useVoiceChat(
    signaling,
    presence.connected,
    account?.id ?? "",
    useMemo(
      () => others.filter((peer) => peer.voice).map((peer) => peer.id),
      [presence.value, account?.id]
    ),
    onRTCSignal
  );
  useEffect(() => () => voiceChat.stopVoiceChat(), [id]);

  const act = async (task: () => Promise<unknown>) => {
    try {
      await task();
    } catch (e) {
      onError(e);
    }
  };

  /** Send a move made on the board; show it until the server confirms. */
  const moveToBoard = (next: Board) => {
    const before = shownRef.current;
    const last = next.m[next.m.length - 1];
    if (next.m.length !== before.m.length + 1 || last === undefined) return;
    setShown(next);
    const call =
      typeof last === "number"
        ? mutate("place", { id, position: last })
        : mutate("slide", { id, from: last[0], to: last[1] });
    call.catch((e) => {
      setShown(serverBoard);
      onError(e);
    });
  };

  const [copied, setCopied] = useState(false);
  const share = () => {
    const url = `${location.origin}/games/${id}`;
    if (navigator.share) {
      navigator
        .share({ title: "teeko.cc", text: "Teeko?", url })
        .catch(() => {});
    } else {
      navigator.clipboard.writeText(`Teeko? ${url}`).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      });
    }
  };

  const players = view?.summary.players ?? [];
  const title = players
    .map((player, index) => `${player.name} (${index === 0 ? "🔵" : "🔴"})`)
    .join(" · ");

  if (!view)
    return (
      <section class="match">
        <a class="back" {...link("/online")}>
          <Text id="game.back" />
        </a>
        <p role="status">
          <Text id={game.error ? "game.unavailable" : "game.loading"} />
        </p>
      </section>
    );

  if (status === "Waiting")
    return (
      <section class="match">
        <a class="back" {...link("/online")}>
          <Text id="game.back" />
        </a>
        <div class="waiting panel">
          <h1>
            <Text id="game.waitingTitle" />
          </h1>
          <p>
            <Text id="lobby.open" fields={{ name: players[0]?.name }} />
          </p>
          {seat === 0 ? (
            <>
              <p role="status">
                <Text id="game.waiting" />
              </p>
              <div class="waiting-actions">
                <button class="primary" onClick={share}>
                  <FontAwesomeIcon
                    icon={copied ? faClipboardCheck : faUserPlus}
                  />{" "}
                  <Text id={copied ? "titleBar.copied" : "titleBar.invite"} />
                </button>
                <button
                  class="quiet"
                  onClick={() =>
                    act(async () => {
                      await mutate("cancel", { id });
                      navigate("/online");
                    })
                  }
                >
                  <FontAwesomeIcon icon={faXmark} />{" "}
                  <Text id="titleBar.cancel" />
                </button>
              </div>
            </>
          ) : (
            <button
              class="primary"
              onClick={() => act(() => mutate("join", { id }))}
            >
              <FontAwesomeIcon icon={faRightToBracket} />{" "}
              <Text id="game.join" />
            </button>
          )}
        </div>
      </section>
    );

  const finished = status === "Finished";
  return (
    <Game
      board={shown}
      online
      moveToBoard={moveToBoard}
      disabled={seat === null || finished}
      analysisUsed={view.analyzed}
      onAnalysisUsed={() => {
        if (!view.analyzed) mutate("analyzed", { id }).catch(() => {});
      }}
      header={
        <TitleBar
          title={title}
          peers={others.map((peer) => peer.name)}
          onlineStatus={
            game.connected ? OnlineStatus.ONLINE : OnlineStatus.OFFLINE
          }
          voiceChat={voiceChat}
          voicePeers={
            new Set(others.filter((peer) => peer.voice).map((p) => p.name))
          }
        />
      }
    >
      <div class="game-actions">
        {finished && seat !== null && (
          <button
            class="primary"
            onClick={() =>
              act(async () => {
                const next = await mutate<string>("rematch", { id });
                navigate(`/games/${next}`);
              })
            }
          >
            <FontAwesomeIcon icon={faRotate} />{" "}
            <Text id={view.rematch ? "game.toRematch" : "game.rematch"} />
          </button>
        )}
        {finished && seat === null && view.rematch && (
          <a class="quiet" {...link(`/games/${view.rematch}`)}>
            <FontAwesomeIcon icon={faEye} /> <Text id="game.watchRematch" />
          </a>
        )}
        {seat === null && !finished && (
          <p class="spectating">
            <Text id="game.spectating" />
          </p>
        )}
      </div>
    </Game>
  );
};
