//! Accounts: guests, nicknames, and passkeys for signing in elsewhere.

use alloc::collections::BTreeMap;
use alloc::format;
use alloc::string::String;
use alloc::vec;
use alloc::vec::Vec;

use crate::wire::{Account, NICKNAME_MAX, SignedIn};
use flower_sdk::crypto::webauthn::{
    AuthenticationInit, AuthenticationOptions, RegistrationInit, RegistrationOptions,
    RegistrationUser, RelyingParty, StoredCredential, UserVerification,
};
use flower_sdk::{
    FlowerType, MutationCtx, QueryCtx, ReadCtx, Result, Value, collection, fail, mutation, query,
};

use crate::auth::{Sessions, caller, open_session, viewer};
use crate::games::reconnect_guest_games;
use crate::random_hex;

/// The origin browsers reach the gateway at, fixed when the module is built.
const ORIGIN: &str = match option_env!("TEEKO_ORIGIN") {
    Some(origin) => origin,
    None => "http://localhost:4280",
};
const CEREMONY_MS: f64 = 5.0 * 60.0 * 1000.0;

#[derive(FlowerType, Clone, Debug, PartialEq)]
pub struct Passkey {
    pub account: String,
    pub public_key: String,
    pub sign_count: u32,
}

/// A passkey ceremony in progress, between its start and finish calls.
#[derive(FlowerType, Clone, Debug, PartialEq)]
pub struct CeremonyRecord {
    pub challenge: String,
    /// The account registering a passkey, under `name`; both `None` for sign-in.
    pub account: Option<String>,
    pub name: Option<String>,
    pub expires: f64,
}

/// What the browser passes to `navigator.credentials`, and the flow to finish with.
#[derive(FlowerType, Clone, Debug, PartialEq)]
pub struct Ceremony {
    pub flow: String,
    pub options: Value,
}

#[collection(
    name = "accounts",
    key = String,
    value = Account,
    index(name = "by_registered", fields(registered), types(bool)),
)]
pub struct Accounts;

/// Lowercase nickname to registered account ID. The empty key marks the
/// completed upgrade, since valid nicknames are never empty.
#[collection(name = "nicknames", key = String, value = String)]
pub struct Nicknames;

/// Passkeys by credential ID.
#[collection(
    name = "passkeys",
    key = String,
    value = Passkey,
    index(name = "by_account", fields(account), types(String)),
)]
pub struct Passkeys;

#[collection(name = "ceremonies", key = String, value = CeremonyRecord)]
pub struct Ceremonies;

/// The relying party ID: the origin's host name.
fn rp_id() -> String {
    let host = ORIGIN.split_once("://").map_or(ORIGIN, |(_, rest)| rest);
    String::from(host.split([':', '/']).next().unwrap_or(host))
}

fn nickname(name: &str) -> Result<String> {
    let name = name.trim();
    let length = name.chars().count();
    if length == 0 || length > NICKNAME_MAX || name.chars().any(char::is_control) {
        return Err(fail(
            "INVALID_NAME",
            format!("Choose a nickname of 1–{NICKNAME_MAX} characters."),
        ));
    }
    Ok(String::from(name))
}

fn generated_name(id: &str, mut taken: impl FnMut(&String) -> Result<bool>) -> Result<String> {
    let base = format!("Player {}", id[..6].to_uppercase());
    let mut name = base.clone();
    let mut suffix = 1;
    while taken(&name.to_lowercase())? {
        suffix += 1;
        name = format!("{base}-{suffix}");
    }
    Ok(name)
}

/// Existing passkeys predate exclusive names. Keep the lowest account ID for
/// each spelling, then assign alternatives without displacing another owner.
#[derive(Default)]
struct Legacy {
    owners: BTreeMap<String, String>,
    renamed: Vec<Account>,
}

impl Legacy {
    fn add(&mut self, account: Account) {
        let key = account.name.to_lowercase();
        if self.owners.entry(key).or_insert_with(|| account.id.clone()) != &account.id {
            self.renamed.push(account);
        }
    }

    fn resolve(&mut self) -> Result<()> {
        for account in &mut self.renamed {
            account.name = generated_name(&account.id, |key| Ok(self.owners.contains_key(key)))?;
            self.owners
                .insert(account.name.to_lowercase(), account.id.clone());
        }
        Ok(())
    }
}

fn legacy(ctx: &mut impl ReadCtx) -> Result<Option<Legacy>> {
    if Nicknames::get(ctx, &String::new())?.is_some() {
        return Ok(None);
    }
    let mut plan = Legacy::default();
    let mut range = Accounts::BY_REGISTERED.prefix((true,));
    loop {
        let page = range.page(ctx, 100)?;
        for row in page.rows {
            plan.add(row.value);
        }
        let Some(cursor) = page.cursor else { break };
        range = Accounts::BY_REGISTERED.prefix((true,)).after(&cursor);
    }
    plan.resolve()?;
    Ok(Some(plan))
}

/// The first account mutation commits all earlier claims atomically.
fn backfill(ctx: &mut MutationCtx<'_, '_>) -> Result<()> {
    if let Some(plan) = legacy(ctx)? {
        for (name, id) in plan.owners {
            Nicknames::set(ctx, &name, &id)?;
        }
        for account in plan.renamed {
            Accounts::set(ctx, &account.id, &account)?;
        }
        Nicknames::set(ctx, &String::new(), &String::new())?;
    }
    Ok(())
}

fn guest_name(ctx: &mut impl ReadCtx, id: &str) -> Result<String> {
    generated_name(id, |key| Ok(Nicknames::get(ctx, key)?.is_some()))
}

/// Watches read the reservation too. A guest already using a newly claimed
/// name immediately appears under an available generated name everywhere.
pub fn account_if_present(ctx: &mut impl ReadCtx, id: &String) -> Result<Option<Account>> {
    let Some(mut account) = Accounts::get(ctx, id)? else {
        return Ok(None);
    };
    let key = account.name.to_lowercase();
    if let Some(plan) = legacy(ctx)? {
        if let Some(renamed) = plan.renamed.into_iter().find(|a| &a.id == id) {
            account = renamed;
        } else if !account.registered && plan.owners.contains_key(&key) {
            account.name = generated_name(id, |key| Ok(plan.owners.contains_key(key)))?;
        }
    } else if !account.registered && Nicknames::get(ctx, &key)?.is_some() {
        account.name = guest_name(ctx, id)?;
    }
    Ok(Some(account))
}

pub fn account(ctx: &mut impl ReadCtx, id: &str) -> Result<Account> {
    account_if_present(ctx, &String::from(id))?
        .ok_or_else(|| fail("NOT_FOUND", "Account not found."))
}

fn check_name(ctx: &mut impl ReadCtx, id: &str, name: &str) -> Result<()> {
    if Nicknames::get(ctx, &name.to_lowercase())?.is_some_and(|owner| owner != id) {
        return Err(fail(
            "NAME_TAKEN",
            "This nickname is reserved. Choose another or sign in.",
        ));
    }
    Ok(())
}

/// Start playing right away as a new guest.
#[mutation(http, access = public)]
pub fn guest(ctx: &mut MutationCtx<'_, '_>) -> Result<SignedIn> {
    backfill(ctx)?;
    let id = random_hex(ctx, 16)?;
    let account = Account {
        name: guest_name(ctx, &id)?,
        id,
        registered: false,
    };
    Accounts::set(ctx, &account.id, &account)?;
    let token = open_session(ctx, &account.id, false)?;
    Ok(SignedIn { account, token })
}

#[query(http)]
pub fn me(ctx: &mut QueryCtx<'_, '_>) -> Result<Account> {
    let caller = caller(ctx)?;
    account(ctx, &caller.account)
}

#[mutation(http)]
pub fn rename(ctx: &mut MutationCtx<'_, '_>, name: String) -> Result<Account> {
    let caller = caller(ctx)?;
    let name = nickname(&name)?;
    backfill(ctx)?;
    let mut account = account(ctx, &caller.account)?;
    check_name(ctx, &account.id, &name)?;
    if account.registered && account.name.to_lowercase() != name.to_lowercase() {
        Nicknames::set(ctx, &name.to_lowercase(), &account.id)?;
        Nicknames::delete(ctx, &account.name.to_lowercase())?;
    }
    account.name = name;
    Accounts::set(ctx, &account.id, &account)?;
    Ok(account)
}

fn begin(
    ctx: &mut MutationCtx<'_, '_>,
    record: CeremonyRecord,
    options: Value,
) -> Result<Ceremony> {
    let flow = random_hex(ctx, 32)?;
    Ceremonies::set(ctx, &flow, &record)?;
    Ok(Ceremony { flow, options })
}

/// Consume a ceremony, which must be unexpired and match what the caller started.
fn finish(
    ctx: &mut MutationCtx<'_, '_>,
    flow: &String,
    account: Option<&str>,
    name: Option<&str>,
) -> Result<String> {
    let record = Ceremonies::get(ctx, flow)?;
    Ceremonies::delete(ctx, flow)?;
    let now = ctx.now()?;
    match record {
        Some(record)
            if record.expires > now
                && record.account.as_deref() == account
                && record.name.as_deref() == name =>
        {
            Ok(record.challenge)
        }
        _ => Err(fail(
            "CEREMONY_EXPIRED",
            "Passkey request expired. Start again.",
        )),
    }
}

/// Registration has two calls. Check again at completion in case another
/// player claimed the name while the browser showed its passkey prompt.
fn registration_name(ctx: &mut MutationCtx<'_, '_>, id: &str, name: &str) -> Result<String> {
    backfill(ctx)?;
    if account(ctx, id)?.registered {
        return Err(fail(
            "ALREADY_REGISTERED",
            "This account already has a passkey.",
        ));
    }
    let name = nickname(name)?;
    check_name(ctx, id, &name)?;
    Ok(name)
}

/// Start creating a passkey for the caller's account, under a nickname.
#[mutation(http)]
pub fn register_start(ctx: &mut MutationCtx<'_, '_>, name: String) -> Result<Ceremony> {
    let caller = caller(ctx)?;
    let name = registration_name(ctx, &caller.account, &name)?;
    let options = ctx
        .crypto()
        .webauthn()
        .registration_options(&RegistrationInit {
            rp: RelyingParty {
                id: rp_id(),
                name: String::from("teeko.cc"),
            },
            // Account IDs are hex, which is valid base64url.
            user: RegistrationUser {
                id: caller.account.clone(),
                name: name.clone(),
                display_name: None,
            },
            ..RegistrationInit::default()
        })?;
    let record = CeremonyRecord {
        challenge: options.challenge.clone(),
        account: Some(caller.account),
        name: Some(name),
        expires: ctx.now()? + CEREMONY_MS,
    };
    begin(ctx, record, options.to_value())
}

/// Finish creating a passkey; the guest session becomes an expiring passkey session.
#[mutation(http)]
pub fn register_finish(
    ctx: &mut MutationCtx<'_, '_>,
    flow: String,
    name: String,
    response: String,
) -> Result<SignedIn> {
    let caller = caller(ctx)?;
    let name = registration_name(ctx, &caller.account, &name)?;
    let challenge = finish(ctx, &flow, Some(&caller.account), Some(&name))?;
    let registration = ctx
        .crypto()
        .webauthn()
        .verify_registration(
            &response,
            &RegistrationOptions::new(&challenge, ORIGIN, &rp_id()),
        )
        .map_err(|_| fail("PASSKEY_INVALID", "The passkey could not be verified."))?;
    let credential = registration.credential;
    if Passkeys::get(ctx, &credential.id)?.is_some() {
        return Err(fail(
            "PASSKEY_INVALID",
            "This passkey is already registered.",
        ));
    }
    let passkey = Passkey {
        account: caller.account.clone(),
        public_key: credential.public_key,
        sign_count: credential.sign_count,
    };
    Passkeys::set(ctx, &credential.id, &passkey)?;
    Nicknames::set(ctx, &name.to_lowercase(), &caller.account)?;
    let account = Account {
        name,
        registered: true,
        ..account(ctx, &caller.account)?
    };
    Accounts::set(ctx, &account.id, &account)?;
    Sessions::delete(ctx, &caller.session)?;
    let token = open_session(ctx, &account.id, true)?;
    Ok(SignedIn { account, token })
}

/// Start signing in with a passkey saved on this device.
#[mutation(http, access = public)]
pub fn login_start(ctx: &mut MutationCtx<'_, '_>) -> Result<Ceremony> {
    let options = ctx
        .crypto()
        .webauthn()
        .authentication_options(&AuthenticationInit {
            rp_id: rp_id(),
            ..AuthenticationInit::default()
        })?;
    let record = CeremonyRecord {
        challenge: options.challenge.clone(),
        account: None,
        name: None,
        expires: ctx.now()? + CEREMONY_MS,
    };
    begin(ctx, record, options.to_value())
}

/// Finish signing in. `credential` is the passkey's ID; the signature in
/// `response` only verifies against that passkey's stored public key.
#[mutation(http, access = public)]
pub fn login_finish(
    ctx: &mut MutationCtx<'_, '_>,
    flow: String,
    credential: String,
    response: String,
) -> Result<SignedIn> {
    let challenge = finish(ctx, &flow, None, None)?;
    let passkey = Passkeys::get(ctx, &credential)?
        .ok_or_else(|| fail("PASSKEY_UNKNOWN", "Passkey not recognized."))?;
    let options = AuthenticationOptions {
        challenge,
        origins: vec![String::from(ORIGIN)],
        rp_id: rp_id(),
        user_verification: UserVerification::Required,
        credential: StoredCredential {
            id: credential.clone(),
            public_key: passkey.public_key.clone(),
            sign_count: passkey.sign_count,
            user_handle: Some(passkey.account.clone()),
        },
    };
    let verified = ctx
        .crypto()
        .webauthn()
        .verify_authentication(&response, &options)
        .map_err(|_| fail("PASSKEY_INVALID", "The passkey could not be verified."))?;
    backfill(ctx)?;
    let account = account(ctx, &passkey.account)?;
    if let Some(guest) = viewer(ctx)?
        && guest != account.id
        && !Accounts::get(ctx, &guest)?.is_some_and(|source| source.registered)
    {
        reconnect_guest_games(ctx, &guest, &account)?;
        let session = caller(ctx)?.session;
        Sessions::delete(ctx, &session)?;
    }
    Passkeys::set(
        ctx,
        &credential,
        &Passkey {
            sign_count: verified.sign_count,
            ..passkey
        },
    )?;
    let token = open_session(ctx, &account.id, true)?;
    Ok(SignedIn { account, token })
}

#[mutation(http)]
pub fn sign_out(ctx: &mut MutationCtx<'_, '_>) -> Result<()> {
    let caller = caller(ctx)?;
    Sessions::delete(ctx, &caller.session)
}

/// Revoke access on every device. Keep games attached to the original account
/// ID even if someone else registers the released nickname.
#[mutation(http, access = crate::auth::admin)]
pub fn drop_passkey(ctx: &mut MutationCtx<'_, '_>, name: String) -> Result<String> {
    let key = nickname(&name)?.to_lowercase();
    backfill(ctx)?;
    let id = Nicknames::get(ctx, &key)?
        .ok_or_else(|| fail("NOT_FOUND", "No passkey reserves this nickname."))?;
    let mut player = account(ctx, &id)?;
    if !player.registered || player.name.to_lowercase() != key {
        return Err(fail("CONFLICT", "The nickname owner has changed."));
    }

    // Each deletion removes the credential or session from the next page.
    loop {
        let page = Passkeys::BY_ACCOUNT.prefix((id.clone(),)).page(ctx, 128)?;
        for row in page.rows {
            Passkeys::delete(ctx, &row.key)?;
        }
        if page.cursor.is_none() {
            break;
        }
    }
    loop {
        let page = Sessions::BY_ACCOUNT.prefix((id.clone(),)).page(ctx, 128)?;
        for row in page.rows {
            Sessions::delete(ctx, &row.key)?;
        }
        if page.cursor.is_none() {
            break;
        }
    }
    player.name = guest_name(ctx, &id)?;
    player.registered = false;
    Accounts::set(ctx, &id, &player)?;
    Nicknames::delete(ctx, &key)?;
    Ok(player.name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_duplicates_get_unclaimed_names_without_displacing_later_owners() {
        let mut plan = Legacy::default();
        for (id, name) in [
            ("111111", "Élise"),
            ("22222200", "ÉLISE"),
            ("22222201", "élise"),
            ("333333", "Player 222222"),
            ("444444", "PLAYER 222222-2"),
        ] {
            plan.add(Account {
                id: id.into(),
                name: name.into(),
                registered: true,
            });
        }
        plan.resolve().unwrap();
        assert_eq!(plan.owners.len(), 5);
        assert_eq!(plan.owners["élise"], "111111");
        assert_eq!(plan.owners["player 222222"], "333333");
        assert_eq!(plan.owners["player 222222-2"], "444444");
        assert_eq!(plan.renamed[0].name, "Player 222222-3");
        assert_eq!(plan.renamed[1].name, "Player 222222-4");
    }

    #[test]
    fn generated_names_skip_reserved_spellings() {
        let reserved = nickname("  Player abcDEF  ").unwrap();
        let name = generated_name("abcdef0123", |key| Ok(key == &reserved.to_lowercase())).unwrap();
        assert_eq!(name, "Player ABCDEF-2");
    }
}
