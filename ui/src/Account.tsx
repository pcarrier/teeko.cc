// The account panel, as in Overpip: nickname, passkey creation, passkey
// sign-in, sign-out.

import { FunctionComponent } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Text, useText } from "preact-i18n";
import {
  Account,
  ensureSession,
  getToken,
  mutate,
  mutateAs,
  setToken,
  SignedIn,
} from "./api";
import { NICKNAME_MAX } from "./online";
import { Ceremony, createPasskey, usePasskey } from "./passkey";

export const AccountPanel: FunctionComponent<{
  account: Account;
  onClose: () => void;
  onError: (error: unknown) => void;
}> = ({ account, onClose, onError }) => {
  const label = useText({ account: "a11y.account" });
  const [draft, setDraft] = useState(account.name);
  const [busy, setBusy] = useState(false);
  // Follow renames made elsewhere, without undoing what is being typed.
  const shownName = useRef(account.name);
  useEffect(() => {
    if (shownName.current === account.name) return;
    shownName.current = account.name;
    setDraft(account.name);
  }, [account.name]);
  const trimmed = draft.trim();

  const act = (task: () => Promise<unknown>) => async () => {
    if (busy) return;
    onError(null);
    setBusy(true);
    try {
      await task();
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };

  const save = act(() => mutate("rename", { name: trimmed }));

  const register = act(async () => {
    const ceremony = await mutate<Ceremony>("register_start", {
      name: trimmed,
    });
    const credential = await createPasskey(ceremony.options);
    const signedIn = await mutate<SignedIn>("register_finish", {
      flow: ceremony.flow,
      name: trimmed,
      response: credential.json,
    });
    setToken(signedIn.token);
    onClose();
  });

  const signIn = act(async () => {
    const token = getToken();
    const ceremony = await mutateAs<Ceremony>("login_start", {}, null);
    const credential = await usePasskey(ceremony.options);
    const args = {
      flow: ceremony.flow,
      credential: credential.id,
      response: credential.json,
    };
    // Signing in from a guest session moves the guest's games over.
    let signedIn: SignedIn;
    try {
      signedIn = await mutateAs<SignedIn>("login_finish", args, token);
    } catch (e) {
      if (!(e as { signedOut?: boolean }).signedOut) throw e;
      signedIn = await mutateAs<SignedIn>("login_finish", args, null);
    }
    setToken(signedIn.token);
    onClose();
  });

  const signOut = act(async () => {
    await mutate("sign_out", {});
    setToken(null);
    await ensureSession();
    onClose();
  });

  return (
    <section class="account panel" aria-label={label.account}>
      <h2 aria-live="polite">{account.name}</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label>
          <Text id="account.nickname" />
          <input
            required
            maxLength={NICKNAME_MAX}
            value={draft}
            onInput={(e) => setDraft((e.target as HTMLInputElement).value)}
          />
        </label>
        <button
          class="primary"
          disabled={busy || !trimmed || trimmed === account.name}
        >
          <Text id="account.save" />
        </button>
      </form>
      <div class="account-actions">
        {account.registered ? (
          <>
            <p>
              <Text id="account.reservedText" />
            </p>
            <button class="quiet" disabled={busy} onClick={signOut}>
              <Text id="account.signOut" />
            </button>
          </>
        ) : (
          <>
            <p>
              <Text id="account.passkeyText" />
            </p>
            <button
              class="quiet"
              disabled={busy || !trimmed}
              onClick={register}
            >
              <Text id="account.createPasskey" />
            </button>
            <button class="quiet" disabled={busy} onClick={signIn}>
              <Text id="account.signIn" />
            </button>
          </>
        )}
      </div>
    </section>
  );
};
