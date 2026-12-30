//! teeko.cc's Flower module: the authority for online play.
//!
//! Browsers call its HTTP methods through the gateway with their session
//! token as a bearer credential, and watch `me`, `lobby`, `my_games`,
//! `history`, `game`, `presence` and `inbox` to stay current: Flower
//! re-evaluates a watched query whenever anything it read changes. Accounts,
//! sessions and passkeys work exactly as in Overpip. Local games and bots
//! never reach the module.

extern crate alloc;

mod accounts;
mod auth;
mod games;
mod presence;
pub mod rules;
mod voice;
mod wire;

use flower_sdk::{App, MutationCtx, QueryCtx, Result, crypto::hex_encode, export, query};

pub static APP: App = App::new(&[
    &auth::AUTHORIZATION,
    &auth::Sessions,
    &accounts::Accounts,
    &accounts::Nicknames,
    &accounts::Passkeys,
    &accounts::Ceremonies,
    &accounts::GUEST,
    &accounts::ME,
    &accounts::RENAME,
    &accounts::REGISTER_START,
    &accounts::REGISTER_FINISH,
    &accounts::LOGIN_START,
    &accounts::LOGIN_FINISH,
    &accounts::SIGN_OUT,
    &accounts::DROP_PASSKEY,
    &games::Games,
    &games::Lobby,
    &games::History,
    &games::OFFER,
    &games::JOIN,
    &games::QUICK,
    &games::CANCEL,
    &games::PLACE,
    &games::SLIDE,
    &games::REMATCH,
    &games::ANALYZED,
    &games::LOBBY,
    &games::HISTORY,
    &games::MY_GAMES,
    &games::GAME,
    &presence::Presences,
    &presence::HERE,
    &presence::LEAVE,
    &presence::PRESENCE,
    &voice::Signals,
    &voice::SIGNAL,
    &voice::INBOX,
    &voice::ACK,
    &PING,
]);
export!(APP);

/// A fresh random identifier or secret, as hex.
fn random_hex(ctx: &mut MutationCtx<'_, '_>, bytes: u32) -> Result<alloc::string::String> {
    Ok(hex_encode(&ctx.crypto().random_bytes(bytes)?))
}

/// Whether the module is deployed and serving; deploys check it.
#[query(http, access = public)]
#[allow(unused_variables)]
pub fn ping(ctx: &mut QueryCtx<'_, '_>) -> Result<bool> {
    Ok(true)
}
