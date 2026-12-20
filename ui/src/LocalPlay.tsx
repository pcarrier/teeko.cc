// A game on this device: two people sharing the screen, or against bots.

import { FunctionComponent } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import {
  Board,
  computeMove,
  computePlace,
  computeReset,
  emptyBoard,
} from "teeko-cc-common/src/model.js";
import { BotControls } from "./BotControls";
import { Difficulty, getBotMove, isGameOver, onDbProgress } from "./bot";
import { Game } from "./Game";
import {
  boolDeserialize,
  intDeserialize,
  usePersistentState,
} from "./usePersistentState";

const STORAGE_KEY = "localBoard";

function loadBoard(): Board {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored);
      if (parsed.m) return parsed;
    }
  } catch {
    // Start fresh if saved state is missing or unreadable.
  }
  return emptyBoard();
}

export const LocalPlay: FunctionComponent = () => {
  const [board, setBoard] = useState<Board>(loadBoard);
  const [botAEnabled, setBotAEnabled] = usePersistentState(
    "botAEnabled",
    false,
    boolDeserialize,
  );
  const [botBEnabled, setBotBEnabled] = usePersistentState(
    "botBEnabled",
    false,
    boolDeserialize,
  );
  const [botADifficulty, setBotADifficulty] = usePersistentState<Difficulty>(
    "botADifficulty",
    "beginner",
  );
  const [botBDifficulty, setBotBDifficulty] = usePersistentState<Difficulty>(
    "botBDifficulty",
    "beginner",
  );
  const [botDelay, setBotDelay] = usePersistentState(
    "botDelay",
    0,
    intDeserialize(0),
  );
  const [autoRestart, setAutoRestart] = usePersistentState(
    "autoRestart",
    false,
    boolDeserialize,
  );
  const botDelayRef = useRef(botDelay);
  botDelayRef.current = botDelay;
  const [botSelection, setBotSelection] = useState<number | undefined>();
  const [dbProgress, setDbProgress] = useState<number | undefined>();
  const [analysisUsed, setAnalysisUsed] = useState(false);

  // Subscribe to database progress (for bots and analysis) once, synchronously.
  const dbProgressSubscribed = useRef(false);
  if (!dbProgressSubscribed.current) {
    dbProgressSubscribed.current = true;
    onDbProgress(setDbProgress);
  }

  const currentPlayer = board.m.length % 2 === 0 ? "a" : "b";
  const isBotTurn =
    !isGameOver(board) &&
    ((currentPlayer === "a" && botAEnabled) ||
      (currentPlayer === "b" && botBEnabled));
  const currentBotDifficulty =
    currentPlayer === "a" ? botADifficulty : botBDifficulty;

  const boardRef = useRef(board);
  boardRef.current = board;

  const moveToBoard = (next: Board) => {
    setBoard(next);
    if (next.a === 0) setAnalysisUsed(false);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  };

  useEffect(() => {
    if (!isBotTurn) {
      setBotSelection(undefined);
      return;
    }
    let cancelled = false;
    let timeout1: ReturnType<typeof setTimeout>;
    let timeout2: ReturnType<typeof setTimeout>;
    let timeout3: ReturnType<typeof setTimeout>;

    const run = () => {
      const currentBoard = boardRef.current;
      getBotMove(currentBoard, currentBotDifficulty).then((move) => {
        if (cancelled || !move) return;
        const isPlacement = currentBoard.m.length < 8;
        const delay = botDelayRef.current;
        const execute = () => {
          if (cancelled) return;
          setBotSelection(undefined);
          const next = isPlacement
            ? computePlace(currentBoard, move.to)
            : move.from !== undefined
              ? computeMove(currentBoard, move.from, move.to)
              : undefined;
          if (next) moveToBoard(next);
        };
        if (delay > 0) {
          if (!isPlacement && move.from !== undefined) {
            timeout1 = setTimeout(() => {
              if (cancelled) return;
              setBotSelection(move.from);
              timeout2 = setTimeout(() => !cancelled && execute(), delay);
            }, delay);
          } else {
            timeout3 = setTimeout(execute, delay);
          }
        } else {
          execute();
        }
      });
    };

    // Defer to the next frame to keep the interface responsive.
    const frameId = requestAnimationFrame(run);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frameId);
      clearTimeout(timeout1);
      clearTimeout(timeout2);
      clearTimeout(timeout3);
      setBotSelection(undefined);
    };
  }, [isBotTurn, board.m.length, currentBotDifficulty, dbProgress === 1]);

  // Restart by itself when a game between bots ends, if asked to.
  useEffect(() => {
    if (!autoRestart || (!botAEnabled && !botBEnabled)) return;
    if (!isGameOver(board)) return;
    const timeout = setTimeout(
      () => moveToBoard(computeReset(board)),
      botDelayRef.current,
    );
    return () => clearTimeout(timeout);
  }, [autoRestart, botAEnabled, botBEnabled, board.a, board.b]);

  return (
    <Game
      board={board.p ? board : { ...board, p: true }}
      moveToBoard={moveToBoard}
      disabled={isBotTurn}
      singleBotMode={botAEnabled !== botBEnabled}
      bothBotsEnabled={botAEnabled && botBEnabled}
      botSelection={botSelection}
      analysisUsed={analysisUsed}
      onAnalysisUsed={() => setAnalysisUsed(true)}
      onDisableBot={(player) =>
        player === "a" ? setBotAEnabled(false) : setBotBEnabled(false)
      }
      dbProgress={dbProgress}
    >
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
    </Game>
  );
};
