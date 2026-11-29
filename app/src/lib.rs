//! teeko.cc's Flower module: the authority for online play.
//!
//! Browsers call its HTTP methods through the gateway with their session
//! token as a bearer credential, and watch `room`, `paired` and `inbox` to
//! stay current. Local games and bots never reach it.

extern crate alloc;

mod auth;
mod lobby;
mod rooms;
pub mod rules;
mod voice;

use flower_sdk::{App, MutationCtx, QueryCtx, Result, crypto::hex_encode, export, query};

pub static APP: App = App::new(&[
    &auth::AUTHORIZATION,
    &auth::Sessions,
    &auth::GUEST,
    &rooms::Rooms,
    &rooms::Presences,
    &rooms::PLACE,
    &rooms::SLIDE,
    &rooms::UNDO,
    &rooms::RESTART,
    &rooms::ANALYZED,
    &rooms::HERE,
    &rooms::LEAVE,
    &rooms::ROOM,
    &lobby::Waiting,
    &lobby::Pairings,
    &lobby::SEEK,
    &lobby::UNSEEK,
    &lobby::PAIRED,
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
