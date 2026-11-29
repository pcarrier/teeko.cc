import { FunctionComponent } from "preact";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "preact/hooks";
import { IntlProvider, Localizer, Text, useText } from "preact-i18n";
import { useEvent } from "./useEvent.js";
import {
  Board,
  emptyBoard,
  RTCSignal,
  computePlace,
  computeMove,
  computeReset,
} from "teeko-cc-common/src/model.js";
import { Game } from "./Game";
import { Help } from "./Help.jsx";
import { RuleDemo, winDemo } from "./RuleDemo";
import { TitleBar } from "./TitleBar";
import { BotControls } from "./BotControls";
import { mutate, session, watch } from "./api";
import { randomID } from "./random";
import translations, { htmlLang } from "./translations";
import { FontAwesomeIcon } from "@aduh95/preact-fontawesome";
import { faUserPlus } from "@fortawesome/free-solid-svg-icons/faUserPlus";
import { faClipboardCheck } from "@fortawesome/free-solid-svg-icons/faClipboardCheck";
import { faDiscord } from "@fortawesome/free-brands-svg-icons/faDiscord";
import { faWikipediaW } from "@fortawesome/free-brands-svg-icons/faWikipediaW";
import { faDownload } from "@fortawesome/free-solid-svg-icons/faDownload";
import { faHouse } from "@fortawesome/free-solid-svg-icons/faHouse";
import { faSearch } from "@fortawesome/free-solid-svg-icons/faSearch";
import { faUsers } from "@fortawesome/free-solid-svg-icons/faUsers";
import { spinner } from "./Spinner";
import {
  getBotMove,
  isGameOver,
  Difficulty,
  onDbProgress,
  startDbLoad,
} from "./bot";
import { Signaling, useVoiceChat } from "./useVoiceChat";
import {
  usePersistentState,
  boolDeserialize,
  intDeserialize,
} from "./usePersistentState";

export enum OnlineStatus {
  OFFLINE,
  ONLINE,
}

type Route =
  | { type: "menu" }
  | { type: "rules" }
  | { type: "play" }
  | { type: "friends" }
  | { type: "room"; id: string };

function parseRoute(pathname: string): Route {
  const path = pathname.substring(1);
  if (path === "rules") return { type: "rules" };
  if (path === "play") return { type: "play" };
  if (path === "friends") return { type: "friends" };
  if (path.startsWith("room/")) {
    const id = path.substring(5);
    try {
      return { type: "room", id: decodeURIComponent(id) };
    } catch {
      return { type: "room", id };
    }
  }
  return { type: "menu" };
}

type Peer = { id: string; name: string; voice: boolean };

/** A room as the Flower module shows it to this player. */
type RoomView = {
  board: { a: number; b: number; m: number[][] };
  p: boolean;
  analyzed: boolean;
  peers: Peer[];
};

type Received = {
  id: string;
  from: string;
  room: string;
  kind: RTCSignal["type"];
  payload: unknown;
};

const HEARTBEAT_MS = 20_000;
const SEEK_MS = 10_000;

function fromView(view: RoomView): Board {
  const { a, b, m } = view.board;
  return {
    a,
    b,
    m: m.map((action) =>
      action.length === 1 ? action[0] : [action[0], action[1]]
    ),
    p: view.p,
  };
}

function loadBoard(key: string): Board {
  try {
    const stored = localStorage.getItem(key);
    if (stored) {
      const parsed = JSON.parse(stored);
      if (parsed.m) return parsed;
    }
  } catch {}
  return emptyBoard();
}

const FooterLinks: FunctionComponent<{ onInstall?: () => void }> = ({
  onInstall,
}) => (
  <nav class="footerLinks" aria-label={useText({ links: "a11y.links" }).links}>
    {onInstall && (
      <a
        href="#"
        onClick={(e) => {
          e.preventDefault();
          onInstall();
        }}
      >
        <FontAwesomeIcon icon={faDownload} /> <Text id="menu.install" />
      </a>
    )}
    <a href="https://discord.gg/KEj9brTRS6" target="_blank" rel="noopener">
      <FontAwesomeIcon icon={faDiscord} /> <Text id="buttons.discord" />
    </a>
    <a
      href="https://en.wikipedia.org/wiki/Teeko"
      target="_blank"
      rel="noopener"
    >
      <FontAwesomeIcon icon={faWikipediaW} /> <Text id="buttons.wikipedia" />
    </a>
  </nav>
);

export const App: FunctionComponent = () => {
  const audio = useMemo(() => new Audio("/bell.opus"), []);
  const startLang = useMemo(() => {
    const saved = localStorage.getItem("lang");
    if (saved) return saved;
    const preferred = navigator.languages.map((l) => l.split("-")[0]);
    return preferred.find((l) => l in translations) || "en";
  }, []);
  const [isOffline, setIsOffline] = useState(() => {
    window.addEventListener("online", () => setIsOffline(false));
    window.addEventListener("offline", () => setIsOffline(true));
    return !navigator.onLine;
  });
  const [installPrompt, setInstallPrompt] = useState<any>(null);
  const isStandalone = window.matchMedia("(display-mode: standalone)").matches;

  useEffect(() => {
    if (isStandalone) return;
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    window.addEventListener("beforeinstallprompt", handler);
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, [isStandalone]);

  const handleInstall = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === "accepted") setInstallPrompt(null);
  };

  const [lang, setLang] = useState(startLang);
  useEffect(() => {
    document.documentElement.lang = htmlLang[lang] ?? lang;
  }, [lang]);
  const [nickname, setNickname] = usePersistentState("nickname", "");
  const [route, setRoute] = useState<Route>(() =>
    parseRoute(window.location.pathname)
  );
  const [hasCopied, setHasCopied] = useState(false);
  const [nextRoom, setNextRoom] = useState("");
  const [onlineStatus, setOnlineStatus] = useState(OnlineStatus.OFFLINE);
  const [board, setBoard] = useState<Board>(() => loadBoard("localBoard"));
  const [botAEnabled, setBotAEnabled] = usePersistentState(
    "botAEnabled",
    false,
    boolDeserialize
  );
  const [botBEnabled, setBotBEnabled] = usePersistentState(
    "botBEnabled",
    false,
    boolDeserialize
  );
  const [botADifficulty, setBotADifficulty] = usePersistentState<Difficulty>(
    "botADifficulty",
    "beginner"
  );
  const [botBDifficulty, setBotBDifficulty] = usePersistentState<Difficulty>(
    "botBDifficulty",
    "beginner"
  );
  const [botDelay, setBotDelay] = usePersistentState(
    "botDelay",
    0,
    intDeserialize(0)
  );
  const botDelayRef = useRef(botDelay);
  botDelayRef.current = botDelay;
  const [botSelection, setBotSelection] = useState<number | undefined>(
    undefined
  );
  const [dbProgress, setDbProgress] = useState<number | undefined>(undefined);
  const [autoRestart, setAutoRestart] = usePersistentState(
    "autoRestart",
    false,
    boolDeserialize
  );
  const [isMatching, setMatching] = useState(false);
  const [peers, setPeers] = useState<Peer[]>([]);
  const [player, setPlayer] = useState<string>();
  const [analysisUsed, setAnalysisUsed] = useState(false);

  const roomPath = route.type === "room" ? route.id : undefined;
  const roomRef = useRef(roomPath);
  roomRef.current = roomPath;
  const voiceRef = useRef(false);
  const heartbeatRef = useRef<() => void>(() => {});

  const rtcSignalHandlerRef = useRef<((signal: RTCSignal) => void) | null>(
    null
  );
  const onRTCSignal = useCallback((handler: (signal: RTCSignal) => void) => {
    rtcSignalHandlerRef.current = handler;
  }, []);

  const signaling = useMemo<Signaling | undefined>(
    () =>
      roomPath
        ? {
            send: ({ to, type, payload }) => {
              mutate("signal", {
                room: roomPath,
                to,
                kind: type,
                payload: payload ?? null,
              }).catch((e) => console.error("signal", e));
            },
            setVoice: (enabled) => {
              voiceRef.current = enabled;
              heartbeatRef.current();
            },
          }
        : undefined,
    [roomPath]
  );

  const isConnected = onlineStatus === OnlineStatus.ONLINE;
  const voiceChat = useVoiceChat(
    signaling,
    isConnected,
    player ?? "",
    useMemo(
      () => peers.filter((peer) => peer.voice).map((peer) => peer.id),
      [peers]
    ),
    onRTCSignal
  );

  const isLocalGame = route.type === "play";
  const showGame = isLocalGame || (roomPath && nickname);
  const currentPlayer = board.m.length % 2 === 0 ? "a" : "b";
  const isBotTurn =
    isLocalGame &&
    !isGameOver(board) &&
    ((currentPlayer === "a" && botAEnabled) ||
      (currentPlayer === "b" && botBEnabled));
  const currentBotDifficulty =
    currentPlayer === "a" ? botADifficulty : botBDifficulty;

  const navigate = (path: string) => {
    const newRoute = parseRoute(path);
    if (newRoute.type === "play" || newRoute.type === "room") {
      localStorage.setItem("analysisOn", "false");
    }
    history.pushState({}, "", path);
    setRoute(newRoute);
  };

  const joinRoom = (roomId: string) =>
    navigate(`/room/${encodeURIComponent(roomId)}`);

  useEvent("popstate", () => setRoute(parseRoute(window.location.pathname)));

  useEffect(() => {
    if (isLocalGame) setBoard(loadBoard("localBoard"));
  }, [isLocalGame]);

  // Subscribe to DB progress (for bots and analysis)
  // Use useRef to ensure we only subscribe once, synchronously
  const dbProgressSubscribed = useRef(false);
  if (!dbProgressSubscribed.current) {
    dbProgressSubscribed.current = true;
    onDbProgress(setDbProgress);
  }

  const analysisUsedRef = useRef(analysisUsed);
  analysisUsedRef.current = analysisUsed;

  // The last board the server sent, to fall back on when a move is refused.
  const serverBoardRef = useRef<Board>(emptyBoard());

  /** Tell the room about a move, undo or restart made on the local board. */
  const sendAction = (room: string, before: Board, after: Board) => {
    const last = after.m[after.m.length - 1];
    const call =
      after.m.length === 0
        ? mutate("restart", { room })
        : after.m.length === before.m.length + 1
        ? typeof last === "number"
          ? mutate("place", { room, position: last })
          : mutate("slide", { room, from: last[0], to: last[1] })
        : after.m.length === before.m.length - 1
        ? mutate("undo", { room })
        : undefined;
    if (!call) return false;
    call.catch((e) => {
      console.error("move refused", e);
      if (roomRef.current === room) setBoard(serverBoardRef.current);
    });
    return true;
  };

  const moveToBoard = (newBoard: Board) => {
    if (roomPath && !sendAction(roomPath, boardRef.current, newBoard)) return;
    setBoard(newBoard);
    if (newBoard.a === 0) setAnalysisUsed(false);
    if (route.type === "play")
      localStorage.setItem("localBoard", JSON.stringify(newBoard));
  };

  const handleAnalysisUsed = useCallback(() => {
    if (analysisUsedRef.current) return;
    setAnalysisUsed(true);
    const room = roomRef.current;
    if (room) mutate("analyzed", { room }).catch(console.error);
  }, []);

  const boardRef = useRef(board);
  boardRef.current = board;

  useEffect(() => {
    if (!isBotTurn) {
      setBotSelection(undefined);
      return;
    }
    let cancelled = false;
    let timeout1: ReturnType<typeof setTimeout>;
    let timeout2: ReturnType<typeof setTimeout>;
    let timeout3: ReturnType<typeof setTimeout>;
    let frameId: number;

    const run = () => {
      const currentBoard = boardRef.current;
      getBotMove(currentBoard, currentBotDifficulty).then((move) => {
        if (cancelled || !move) return;
        const isPlacement = currentBoard.m.length < 8;
        const delay = botDelayRef.current;
        const execute = () => {
          if (cancelled) return;
          setBotSelection(undefined);
          const newBoard = isPlacement
            ? computePlace(currentBoard, move.to)
            : move.from !== undefined
            ? computeMove(currentBoard, move.from, move.to)
            : undefined;
          if (newBoard) moveToBoard(newBoard);
        };
        if (delay > 0) {
          if (!isPlacement && move.from !== undefined) {
            timeout1 = setTimeout(() => {
              if (cancelled) return;
              setBotSelection(move.from);
              timeout2 = setTimeout(() => {
                if (cancelled) return;
                execute();
              }, delay);
            }, delay);
          } else {
            timeout3 = setTimeout(execute, delay);
          }
        } else {
          execute();
        }
      });
    };

    // Defer to next frame to avoid blocking UI
    frameId = requestAnimationFrame(run);

    return () => {
      cancelled = true;
      cancelAnimationFrame(frameId);
      clearTimeout(timeout1);
      clearTimeout(timeout2);
      clearTimeout(timeout3);
      setBotSelection(undefined);
    };
  }, [isBotTurn, board.m.length, currentBotDifficulty, dbProgress === 1]);

  // Auto-restart when game ends with bots playing
  useEffect(() => {
    if (!autoRestart || !isLocalGame) return;
    if (!botAEnabled && !botBEnabled) return;
    if (!isGameOver(board)) return;

    const timeout = setTimeout(() => {
      moveToBoard(computeReset(board));
    }, botDelayRef.current);
    return () => clearTimeout(timeout);
  }, [autoRestart, isLocalGame, botAEnabled, botBEnabled, board.a, board.b]);

  const displayBoard = !board.p && !roomPath ? { ...board, p: true } : board;

  useEffect(() => {
    if (!isMatching || !nickname) return;
    let done = false;
    const join = (room: string | null) => {
      if (!room || done) return;
      done = true;
      setMatching(false);
      audio.play();
      // Acknowledge the pairing so a later search starts afresh.
      mutate("unseek", {}).catch(console.error);
      joinRoom(room);
    };
    const seek = () =>
      mutate<{ room: string | null }>("seek", { name: nickname })
        .then(({ room }) => join(room))
        .catch(console.error);
    seek();
    const interval = setInterval(seek, SEEK_MS);
    const stop = watch<string | null>("paired", {}, join);
    return () => {
      clearInterval(interval);
      stop();
      if (!done) mutate("unseek", {}).catch(console.error);
      setMatching(false);
    };
  }, [isMatching]);

  useEffect(() => {
    if (!roomPath || !nickname) return;
    const room = roomPath;
    setBoard({ ...emptyBoard(), p: false });
    setAnalysisUsed(false);
    session().then(setPlayer).catch(console.error);

    const heartbeat = () =>
      mutate("here", { room, name: nickname, voice: voiceRef.current }).catch(
        console.error
      );
    heartbeatRef.current = heartbeat;
    heartbeat();
    const interval = setInterval(heartbeat, HEARTBEAT_MS);
    const leave = () =>
      mutate("leave", { room }, { keepalive: true }).catch(() => {});
    window.addEventListener("pagehide", leave);

    const stopRoom = watch<RoomView>(
      "room",
      { room },
      (view) => {
        const next = fromView(view);
        serverBoardRef.current = next;
        setBoard(next);
        setAnalysisUsed(view.analyzed);
        setPeers(view.peers);
      },
      (e) => console.error("room", e),
      (connected) => {
        setOnlineStatus(connected ? OnlineStatus.ONLINE : OnlineStatus.OFFLINE);
        if (!connected) setPeers([]);
      }
    );

    const handled = new Set<string>();
    const stopInbox = watch<Received[]>("inbox", {}, (signals) => {
      const fresh = signals.filter((signal) => !handled.has(signal.id));
      if (fresh.length === 0) return;
      for (const signal of fresh) {
        handled.add(signal.id);
        if (signal.room === room)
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

    return () => {
      clearInterval(interval);
      window.removeEventListener("pagehide", leave);
      heartbeatRef.current = () => {};
      stopRoom();
      stopInbox();
      leave();
      setOnlineStatus(OnlineStatus.OFFLINE);
      setPeers([]);
      voiceChat.stopVoiceChat();
    };
  }, [roomPath, nickname]);

  useEffect(() => {
    if (hasCopied) setTimeout(() => setHasCopied(false), 1000);
  }, [hasCopied]);

  const share = () => {
    const url = `${location.origin}/room/${encodeURIComponent(roomPath ?? "")}`;
    if (navigator.share) {
      navigator.share({ title: `teeko.cc (${roomPath})`, text: "Teeko?", url });
    } else {
      navigator.clipboard
        .writeText(`Teeko? ${url}`)
        .then(() => setHasCopied(true));
    }
  };

  const link = (path: string) => ({
    href: path,
    onClick: (e: MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
      e.preventDefault();
      navigate(path);
    },
    "aria-current":
      route.type === parseRoute(path).type ? ("page" as const) : undefined,
  });

  return (
    <IntlProvider definition={translations[lang]}>
      <main class={`route-${route.type}`}>
        <header>
          <a class="brand" {...link("/")}>
            <span class="brand-mark" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </span>
            Teeko
          </a>
          <Localizer>
            <nav aria-label={<Text id="a11y.mainNav" />}>
              <a {...link("/rules")}>
                <Text id="menu.rules" />
              </a>
              <a {...link("/play")}>
                <Text id="titleBar.local" />
              </a>
              {route.type === "room" && (
                <button class="quiet" onClick={share}>
                  <FontAwesomeIcon
                    icon={hasCopied ? faClipboardCheck : faUserPlus}
                  />{" "}
                  <Text
                    id={hasCopied ? "titleBar.copied" : "titleBar.invite"}
                  />
                </button>
              )}
              <Localizer>
                <select
                  class="quiet"
                  aria-label={<Text id="a11y.language" />}
                  onChange={(e) => {
                    const v = (e.target as HTMLSelectElement).value;
                    localStorage.setItem("lang", v);
                    setLang(v);
                  }}
                >
                  {Object.keys(translations).map((l) => (
                    <option value={l} selected={l === lang}>
                      {l.toUpperCase()}
                    </option>
                  ))}
                </select>
              </Localizer>
            </nav>
          </Localizer>
        </header>

        {route.type === "menu" && (
          <>
            <section class="intro">
              <div>
                <h1>
                  <Text id="menu.tagline" />
                </h1>
                <p>
                  <Text id="menu.pitch" />
                </p>
              </div>
              <div class="intro-demo" aria-hidden="true">
                <RuleDemo frames={winDemo} />
              </div>
            </section>
            <div class="play-modes">
              <section class="panel play-mode local-mode">
                <h2>
                  <Text id="menu.playLocally" />
                </h2>
                <p>
                  <Text id="menu.localDesc" />
                </p>
                <a class="primary" {...link("/play")}>
                  <FontAwesomeIcon icon={faHouse} />{" "}
                  <Text id="menu.playLocally" />
                </a>
              </section>
              <section class="panel play-mode online-mode">
                <h2>
                  <Text id="titleBar.online" />
                </h2>
                {isOffline ? (
                  <p class="offlineNotice">
                    <Text id="menu.offline" />
                  </p>
                ) : (
                  <>
                    <p>
                      <Text id="menu.onlineDesc" />
                    </p>
                    <div class="online-actions">
                      <Localizer>
                        <input
                          type="text"
                          value={nickname}
                          aria-label={<Text id="a11y.nickname" />}
                          placeholder={
                            <Text id="titleBar.nicknamePlaceholder" />
                          }
                          maxLength={256}
                          onInput={(e: Event) =>
                            setNickname((e.target as HTMLInputElement).value)
                          }
                        />
                      </Localizer>
                      <div class="online-buttons">
                        <button
                          class="primary"
                          disabled={!nickname.trim() || isMatching}
                          onClick={() => setMatching(true)}
                        >
                          <FontAwesomeIcon icon={faSearch} />{" "}
                          <Text id="menu.findPlayer" />
                        </button>
                        <button
                          class="quiet"
                          disabled={!nickname.trim()}
                          onClick={() => navigate("/friends")}
                        >
                          <FontAwesomeIcon icon={faUsers} />{" "}
                          <Text id="menu.playWithFriends" />
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </section>
            </div>
          </>
        )}

        {route.type === "friends" && (
          <section class="friends">
            <div class="mode-heading">
              <h1>
                <Text id="titleBar.friends" />
              </h1>
            </div>
            <form
              class="panel joinForm"
              onSubmit={(e) => {
                e.preventDefault();
                if (nickname.trim()) joinRoom(nextRoom || randomID());
              }}
            >
              <Localizer>
                <input
                  type="text"
                  value={nextRoom}
                  aria-label={<Text id="a11y.boardName" />}
                  placeholder={<Text id="titleBar.boardNameInput" />}
                  maxLength={256}
                  onInput={(e: Event) =>
                    setNextRoom((e.target as HTMLInputElement).value)
                  }
                />
              </Localizer>
              <button type="submit" class="primary" disabled={!nickname.trim()}>
                <Text id="titleBar.join" />
              </button>
            </form>
          </section>
        )}

        {route.type === "rules" && <Help onPlay={() => navigate("/play")} />}

        {roomPath && !nickname && (
          <section class="gameSection">
            <form
              class="panel nicknamePrompt"
              onSubmit={(e) => {
                e.preventDefault();
                const input = (e.target as HTMLFormElement).elements.namedItem(
                  "nickname"
                ) as HTMLInputElement;
                if (input.value.trim()) {
                  localStorage.setItem("analysisOn", "false");
                  setNickname(input.value.trim());
                }
              }}
            >
              <Localizer>
                <input
                  type="text"
                  name="nickname"
                  placeholder={<Text id="titleBar.nicknamePlaceholder" />}
                  maxLength={256}
                  autoFocus
                />
              </Localizer>
              <button type="submit" class="primary">
                <Text id="titleBar.join" />
              </button>
            </form>
          </section>
        )}

        {showGame && (
          <Game
            board={displayBoard}
            roomPath={roomPath}
            moveToBoard={moveToBoard}
            disabled={isBotTurn}
            singleBotMode={isLocalGame && botAEnabled !== botBEnabled}
            bothBotsEnabled={isLocalGame && botAEnabled && botBEnabled}
            botSelection={botSelection}
            analysisUsed={analysisUsed}
            onAnalysisUsed={handleAnalysisUsed}
            onDisableBot={(player) =>
              player === "a" ? setBotAEnabled(false) : setBotBEnabled(false)
            }
            dbProgress={dbProgress}
            header={
              roomPath && (
                <TitleBar
                  roomPath={roomPath}
                  onlineStatus={onlineStatus}
                  voiceChat={voiceChat}
                  peers={peers.map((peer) => peer.name)}
                  voicePeers={
                    new Set(
                      peers
                        .filter((peer) => peer.voice)
                        .map((peer) => peer.name)
                    )
                  }
                />
              )
            }
          >
            {isLocalGame && (
              <BotControls
                bot={{
                  botAEnabled,
                  botBEnabled,
                  botADifficulty,
                  botBDifficulty,
                  botDelay,
                  botSelection,
                  dbProgress,
                  isBotTurn,
                  singleBotMode: botAEnabled !== botBEnabled,
                  autoRestart,
                  setBotAEnabled,
                  setBotBEnabled,
                  setBotADifficulty,
                  setBotBDifficulty,
                  setBotDelay,
                  setAutoRestart,
                }}
              />
            )}
          </Game>
        )}

        {isMatching && (
          <aside class="matchingOverlay" role="status">
            <p>
              {spinner} <Text id="titleBar.matching" />
            </p>
            <button class="quiet" onClick={() => setMatching(false)}>
              <Text id="titleBar.cancel" />
            </button>
          </aside>
        )}

        <footer class="site-footer">
          <FooterLinks
            onInstall={
              installPrompt && !isStandalone ? handleInstall : undefined
            }
          />
        </footer>
      </main>
    </IntlProvider>
  );
};
