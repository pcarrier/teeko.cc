import { FunctionComponent } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { IntlProvider, Text, translate, useText } from "preact-i18n";
import { FontAwesomeIcon } from "./FontAwesomeIcon";
import { faDiscord } from "@fortawesome/free-brands-svg-icons/faDiscord";
import { faGithub } from "@fortawesome/free-brands-svg-icons/faGithub";
import { faWikipediaW } from "@fortawesome/free-brands-svg-icons/faWikipediaW";
import { faBookOpen } from "@fortawesome/free-solid-svg-icons/faBookOpen";
import { faDownload } from "@fortawesome/free-solid-svg-icons/faDownload";
import { faHouse } from "@fortawesome/free-solid-svg-icons/faHouse";
import { faSearch } from "@fortawesome/free-solid-svg-icons/faSearch";
import { faUsers } from "@fortawesome/free-solid-svg-icons/faUsers";
import { useEvent } from "./useEvent.js";
import { Help } from "./Help.jsx";
import { RuleDemo, winDemo } from "./RuleDemo";
import { LocalPlay } from "./LocalPlay";
import { Lobby } from "./Lobby";
import { OnlineGame } from "./OnlineGame";
import { AccountPanel } from "./Account";
import { ErrorText } from "./ErrorText";
import { Account, ensureSession, mutate } from "./api";
import { useToken, useWatch } from "./online";
import translations, { htmlLang } from "./translations";

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

type Route =
  | { type: "menu" }
  | { type: "rules" }
  | { type: "play" }
  | { type: "online" }
  | { type: "game"; id: string };

function parseRoute(pathname: string): Route {
  const path = pathname.substring(1);
  if (path === "rules") return { type: "rules" };
  if (path === "play") return { type: "play" };
  if (path === "online") return { type: "online" };
  const game = path.match(/^games\/([0-9a-f]+)$/);
  if (game) return { type: "game", id: game[1] };
  return { type: "menu" };
}

const FooterLinks: FunctionComponent<{ onInstall?: () => void }> = ({
  children,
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
    {children}
    <a
      href="https://github.com/pcarrier/teeko.cc"
      target="_blank"
      rel="noopener"
    >
      <FontAwesomeIcon icon={faGithub} /> <Text id="buttons.code" />
    </a>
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
  const startLang = useMemo(() => {
    const saved = localStorage.getItem("lang");
    if (saved && saved in translations) return saved;
    const preferred = navigator.languages.map((l) => l.split("-")[0]);
    return preferred.find((l) => l in translations) || "en";
  }, []);
  const [lang, setLang] = useState(startLang);
  useEffect(() => {
    document.documentElement.lang = htmlLang[lang] ?? lang;
  }, [lang]);

  const [isOffline, setIsOffline] = useState(() => {
    window.addEventListener("online", () => setIsOffline(false));
    window.addEventListener("offline", () => setIsOffline(true));
    return !navigator.onLine;
  });
  const [installPrompt, setInstallPrompt] = useState<InstallPrompt | null>(
    null,
  );
  const isStandalone = window.matchMedia("(display-mode: standalone)").matches;
  useEffect(() => {
    if (isStandalone) return;
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as InstallPrompt);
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

  const [route, setRoute] = useState<Route>(() =>
    parseRoute(window.location.pathname),
  );
  const [error, setError] = useState<unknown>(null);
  const [panel, setPanel] = useState(false);
  const token = useToken();
  const account = useWatch<Account>("me", token ? {} : null).value;

  const navigate = (path: string) => {
    const next = parseRoute(path);
    if (next.type === "play" || next.type === "game")
      localStorage.setItem("analysisOn", "false");
    history.pushState({}, "", path);
    setRoute(next);
    setError(null);
    setPanel(false);
    window.scrollTo(0, 0);
  };

  useEvent("popstate", () => setRoute(parseRoute(window.location.pathname)));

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

  const quickMatch = async () => {
    try {
      const { id } = await mutate<{ id: string }>("quick", {});
      navigate(`/games/${id}`);
    } catch (e) {
      setError(e);
    }
  };

  const online = route.type === "online" || route.type === "game";

  // Online pages start once this browser has a session, as in Overpip, so
  // their watches never restart for the guest a first visit creates.
  useEffect(() => {
    if (online && !token) ensureSession().catch(setError);
  }, [online, token]);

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
          <nav aria-label={translate("a11y.mainNav", "", translations[lang])}>
            <a {...link("/play")}>
              <Text id="menu.playLocally" />
            </a>
            <a {...link("/online")}>
              <Text id="menu.playOnline" />
            </a>
            {online && (
              <button
                class="quiet account-button"
                disabled={!account}
                onClick={() => setPanel(!panel)}
              >
                {account?.registered ? (
                  account.name
                ) : (
                  <Text id="a11y.account" />
                )}
              </button>
            )}
            <select
              class="quiet"
              aria-label={translate("a11y.language", "", translations[lang])}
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
          </nav>
        </header>

        {online && panel && account && (
          <AccountPanel
            account={account}
            onClose={() => setPanel(false)}
            onError={setError}
          />
        )}

        {error !== null && (
          <p class="error" role="alert">
            <ErrorText error={error} />{" "}
            <button class="text-button" onClick={() => setError(null)}>
              <Text id="buttons.dismiss" />
            </button>
          </p>
        )}

        {route.type === "menu" && (
          <>
            <section class="intro">
              <h1>
                <Text id="menu.tagline" />
              </h1>
              <p>
                <Text id="menu.pitch" />
              </p>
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
                  <Text id="menu.playOnline" />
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
                    <div class="online-buttons">
                      <button class="primary" onClick={quickMatch}>
                        <FontAwesomeIcon icon={faSearch} />{" "}
                        <Text id="menu.findPlayer" />
                      </button>
                      <a class="quiet" {...link("/online")}>
                        <FontAwesomeIcon icon={faUsers} />{" "}
                        <Text id="menu.openLobby" />
                      </a>
                    </div>
                  </>
                )}
              </section>
            </div>
          </>
        )}

        {route.type === "rules" && <Help onPlay={() => navigate("/play")} />}

        <div class="page-content">
          {route.type === "play" && <LocalPlay />}

          {online && !token && (
            <p class="empty" role="status">
              <Text id="lobby.loading" />
            </p>
          )}

          {route.type === "online" && token && (
            <Lobby
              account={account}
              link={link}
              navigate={navigate}
              onError={setError}
            />
          )}

          {route.type === "game" && token && (
            <OnlineGame
              key={route.id}
              id={route.id}
              account={account}
              link={link}
              navigate={navigate}
              onError={setError}
            />
          )}

          <footer class="site-footer">
            <FooterLinks
              onInstall={
                installPrompt && !isStandalone ? handleInstall : undefined
              }
            >
              {route.type !== "rules" && (
                <a {...link("/rules")}>
                  <FontAwesomeIcon icon={faBookOpen} />{" "}
                  <Text id="menu.howToPlay" />
                </a>
              )}
            </FooterLinks>
          </footer>
        </div>
      </main>
    </IntlProvider>
  );
};
