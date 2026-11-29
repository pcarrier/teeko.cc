import { FunctionComponent } from "preact";
import { Text, useText } from "preact-i18n";
import { FontAwesomeIcon } from "@aduh95/preact-fontawesome";
import { faMicrophone } from "@fortawesome/free-solid-svg-icons/faMicrophone";
import { faMicrophoneSlash } from "@fortawesome/free-solid-svg-icons/faMicrophoneSlash";
import { faWalkieTalkie } from "@fortawesome/free-solid-svg-icons/faWalkieTalkie";
import { faPhone } from "@fortawesome/free-solid-svg-icons/faPhone";
import { faPhoneSlash } from "@fortawesome/free-solid-svg-icons/faPhoneSlash";
import type { VoiceChatState } from "./useVoiceChat";

export enum OnlineStatus {
  OFFLINE,
  ONLINE,
}

type VoiceChatControls = {
  state: VoiceChatState;
  isConnecting: boolean;
  isMicMuted: boolean;
  startVoiceChat: () => void;
  stopVoiceChat: () => void;
  toggleMic: () => void;
};

export const TitleBar: FunctionComponent<{
  title?: string;
  peers: string[];
  onlineStatus: OnlineStatus;
  voiceChat?: VoiceChatControls;
  voicePeers: Set<string>;
}> = ({ onlineStatus, title, peers, voiceChat, voicePeers }) => {
  const label = useText({
    start: "a11y.startVoice",
    end: "a11y.endVoice",
    mute: "a11y.mute",
    unmute: "a11y.unmute",
    connected: "a11y.connected",
    disconnected: "a11y.disconnected",
  });
  return (
    <div class="titleBar">
      {title && (
        <>
          <h1>{title}</h1>
          <div class="peers">
            {peers.length === 0 ? (
              <span class="alone">
                <Text id="titleBar.alone" />
              </span>
            ) : (
              peers.map((p) => (
                <span class="peer" key={p}>
                  {voicePeers.has(p) && (
                    <>
                      <FontAwesomeIcon icon={faWalkieTalkie} />{" "}
                    </>
                  )}
                  {p}
                </span>
              ))
            )}
          </div>
          {voiceChat && (
            <div class="voiceChat">
              {voiceChat.state === "off" ? (
                <button
                  class="icon"
                  onClick={voiceChat.startVoiceChat}
                  aria-label={label.start}
                  title={label.start}
                >
                  <FontAwesomeIcon icon={faPhone} />
                </button>
              ) : (
                <>
                  <button
                    class={`icon ${voiceChat.isMicMuted ? "muted" : ""}`}
                    onClick={voiceChat.toggleMic}
                    aria-label={
                      voiceChat.isMicMuted ? label.unmute : label.mute
                    }
                    title={voiceChat.isMicMuted ? label.unmute : label.mute}
                  >
                    <FontAwesomeIcon
                      icon={
                        voiceChat.isMicMuted ? faMicrophoneSlash : faMicrophone
                      }
                    />
                  </button>
                  <button
                    class="icon hangup"
                    onClick={voiceChat.stopVoiceChat}
                    aria-label={label.end}
                    title={label.end}
                  >
                    <FontAwesomeIcon icon={faPhoneSlash} />
                  </button>
                  {voiceChat.isConnecting && (
                    <span class="voiceStatus">
                      <Text id="voice.connecting" />
                    </span>
                  )}
                </>
              )}
            </div>
          )}
          <div
            class={`onlineStatus ${
              onlineStatus === OnlineStatus.ONLINE ? "online" : "offline"
            }`}
            title={
              onlineStatus === OnlineStatus.ONLINE
                ? label.connected
                : label.disconnected
            }
          />
        </>
      )}
    </div>
  );
};
