// The online lobby: find a player, invite a friend, your games, public
// games to join or watch, and finished games to replay.

import { FunctionComponent } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Text } from "preact-i18n";
import { FontAwesomeIcon } from "@aduh95/preact-fontawesome";
import { faSearch } from "@fortawesome/free-solid-svg-icons/faSearch";
import { faUserPlus } from "@fortawesome/free-solid-svg-icons/faUserPlus";
import { faEye } from "@fortawesome/free-solid-svg-icons/faEye";
import { faPlay } from "@fortawesome/free-solid-svg-icons/faPlay";
import { faRightToBracket } from "@fortawesome/free-solid-svg-icons/faRightToBracket";
import { faRotate } from "@fortawesome/free-solid-svg-icons/faRotate";
import { Account, ensureSession, mutate } from "./api";
import {
  Listing,
  names,
  PAGE_SIZE,
  Summary,
  useToken,
  useWatch,
} from "./online";

type Link = (path: string) => {
  href: string;
  onClick: (e: MouseEvent) => void;
};

const rowIcons = {
  "lobby.join": faRightToBracket,
  "lobby.resume": faPlay,
  "lobby.watch": faEye,
};

const GameRow: FunctionComponent<{
  entry: Summary;
  action: keyof typeof rowIcons;
  link: Link;
}> = ({ entry, action, link }) => (
  <li>
    <div>
      <strong>
        {entry.status === "Waiting" ? (
          <Text id="lobby.open" fields={{ name: entry.players[0]?.name }} />
        ) : (
          names(entry)
        )}
      </strong>
      <small>
        {entry.status === "Waiting" ? (
          <Text id="lobby.waitingForOpponent" />
        ) : (
          <Text id="lobby.moves" fields={{ moves: entry.moves }} />
        )}
      </small>
    </div>
    <a class="quiet" {...link(`/games/${entry.id}`)}>
      <FontAwesomeIcon icon={rowIcons[action]} /> <Text id={action} />
    </a>
  </li>
);

export const Lobby: FunctionComponent<{
  account?: Account;
  link: Link;
  navigate: (path: string) => void;
  onError: (error: unknown) => void;
}> = ({ account, link, navigate, onError }) => {
  const token = useToken();
  const [openLimit, setOpenLimit] = useState(PAGE_SIZE);
  const [historyLimit, setHistoryLimit] = useState(PAGE_SIZE);
  const [busy, setBusy] = useState(false);
  const open = useWatch<Listing>("lobby", { limit: openLimit });
  const finished = useWatch<Listing>("history", { limit: historyLimit });
  const mine = useWatch<Summary[]>("my_games", token ? {} : null);

  useEffect(() => {
    ensureSession().catch(onError);
  }, []);

  const start = (method: "quick" | "offer") => async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await mutate<string | { id: string }>(method, {});
      navigate(`/games/${typeof result === "string" ? result : result.id}`);
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };

  const others = (open.value?.items ?? []).filter(
    (entry) => !entry.players.some((player) => player.id === account?.id)
  );

  return (
    <>
      <div class="mode-heading">
        <h1>
          <Text id="lobby.title" />
        </h1>
        <p>
          <Text id="lobby.text" />
        </p>
      </div>
      <div class="lobby-actions">
        <button class="primary" disabled={busy} onClick={start("quick")}>
          <FontAwesomeIcon icon={faSearch} /> <Text id="menu.findPlayer" />
        </button>
        <button class="quiet" disabled={busy} onClick={start("offer")}>
          <FontAwesomeIcon icon={faUserPlus} />{" "}
          <Text id="menu.playWithFriends" />
        </button>
      </div>
      <div class="lobby-grid">
        <section class="panel">
          <h2>
            <Text id="lobby.yours" />
          </h2>
          {mine.value === undefined ? (
            <p class="empty" role="status">
              <Text id="lobby.loading" />
            </p>
          ) : mine.value.length === 0 ? (
            <p class="empty">
              <Text id="lobby.noneYours" />
            </p>
          ) : (
            <ul class="room-list">
              {mine.value.map((entry) => (
                <GameRow
                  key={entry.id}
                  entry={entry}
                  action="lobby.resume"
                  link={link}
                />
              ))}
            </ul>
          )}
        </section>
        <section class="panel">
          <h2>
            <Text id="lobby.public" />
          </h2>
          {others.length === 0 ? (
            <p class="empty">
              <Text id="lobby.noOthers" />
            </p>
          ) : (
            <ul class="room-list">
              {others.map((entry) => (
                <GameRow
                  key={entry.id}
                  entry={entry}
                  action={
                    entry.status === "Waiting" ? "lobby.join" : "lobby.watch"
                  }
                  link={link}
                />
              ))}
            </ul>
          )}
          {open.value?.more && (
            <button
              class="quiet more"
              onClick={() => setOpenLimit(openLimit + PAGE_SIZE)}
            >
              <Text id="lobby.more" />
            </button>
          )}
        </section>
        <section class="panel archive">
          <h2>
            <Text id="lobby.history" />
          </h2>
          {!finished.value?.items.length ? (
            <p class="empty">
              <Text id="lobby.noHistory" />
            </p>
          ) : (
            <ul class="room-list">
              {finished.value.items.map((entry) => (
                <li key={entry.id}>
                  <div>
                    <strong>
                      {entry.winner === null ? (
                        <Text id="lobby.finished" />
                      ) : (
                        <Text
                          id="lobby.won"
                          fields={{
                            name: entry.players[entry.winner]?.name,
                            moves: entry.moves,
                          }}
                        />
                      )}
                    </strong>
                    <small>{names(entry)}</small>
                  </div>
                  <a class="quiet" {...link(`/games/${entry.id}`)}>
                    <FontAwesomeIcon icon={faRotate} />{" "}
                    <Text id="lobby.replay" />
                  </a>
                </li>
              ))}
            </ul>
          )}
          {finished.value?.more && (
            <button
              class="quiet more"
              onClick={() => setHistoryLimit(historyLimit + PAGE_SIZE)}
            >
              <Text id="lobby.older" />
            </button>
          )}
        </section>
      </div>
    </>
  );
};
