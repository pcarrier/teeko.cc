// Passkey ceremonies through the WebAuthn JSON helpers, as in Overpip:
// `PublicKeyCredential.parse…OptionsFromJSON`, `navigator.credentials` and
// `PublicKeyCredential.toJSON()`.

import { ApiError } from "./api";

/** What a module's `*_start` method answers. */
export type Ceremony = { flow: string; options: unknown };

/** The credential a ceremony produced: its ID and its `toJSON()` text. */
export type Credential = { id: string; json: string };

type JsonCredentialClass = {
  parseCreationOptionsFromJSON?: (
    json: unknown
  ) => PublicKeyCredentialCreationOptions;
  parseRequestOptionsFromJSON?: (
    json: unknown
  ) => PublicKeyCredentialRequestOptions;
};

const unsupported = () =>
  new ApiError(
    "PASSKEYS_UNSUPPORTED",
    "This browser does not support passkeys."
  );

async function ceremony(
  action: "create" | "get",
  options: unknown
): Promise<Credential> {
  const helpers = window.PublicKeyCredential as unknown as
    | JsonCredentialClass
    | undefined;
  const parse =
    action === "create"
      ? helpers?.parseCreationOptionsFromJSON
      : helpers?.parseRequestOptionsFromJSON;
  if (!parse || !navigator.credentials) throw unsupported();
  const publicKey = parse.call(helpers, options);
  let credential: Credential | null;
  try {
    const result = (await navigator.credentials[action]({
      publicKey,
    } as CredentialCreationOptions & CredentialRequestOptions)) as
      | (PublicKeyCredential & { toJSON(): unknown })
      | null;
    credential = result && {
      id: result.id,
      json: JSON.stringify(result.toJSON()),
    };
  } catch {
    credential = null;
  }
  if (!credential)
    throw new ApiError(
      "PASSKEY_CANCELLED",
      "The passkey request was cancelled."
    );
  return credential;
}

export const createPasskey = (options: unknown) => ceremony("create", options);
export const usePasskey = (options: unknown) => ceremony("get", options);
