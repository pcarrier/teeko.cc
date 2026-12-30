import { FunctionComponent } from "preact";
import { Text } from "preact-i18n";
import { ApiError } from "./api";
import { NICKNAME_MAX } from "./online";

/** Errors the interface explains in the reader's language. */
const KNOWN = new Set([
  "UNAVAILABLE",
  "PASSKEYS_UNSUPPORTED",
  "PASSKEY_CANCELLED",
  "PASSKEY_INVALID",
  "PASSKEY_UNKNOWN",
  "CEREMONY_EXPIRED",
  "ALREADY_REGISTERED",
  "INVALID_NAME",
  "NAME_TAKEN",
  "NOT_FOUND",
  "STARTED",
  "NOT_YOUR_TURN",
  "ILLEGAL_MOVE",
  "NOT_FINISHED",
]);

/** A failure in the reader's language, or the server's own words. */
export const ErrorText: FunctionComponent<{ error: unknown }> = ({ error }) => {
  const code = error instanceof ApiError ? error.code : "UNAVAILABLE";
  const message = error instanceof Error ? error.message : String(error);
  return KNOWN.has(code) ? (
    <Text id={`errors.${code}`} fields={{ max: NICKNAME_MAX }}>
      {message}
    </Text>
  ) : (
    <>{message}</>
  );
};
