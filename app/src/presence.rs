//! Who is on a game's page. Each open page calls `here` periodically, and a
//! row lapses unless renewed; `presence` refreshes when the first one lapses.

use alloc::format;
use alloc::string::String;
use alloc::vec::Vec;

use flower_sdk::{FlowerType, MutationCtx, QueryCtx, ReadCtx, Result, collection, mutation, query};

use crate::accounts::account_if_present;
use crate::auth::caller;
use crate::wire::Peer;

/// How long a heartbeat counts; pages renew well before.
const PRESENCE_MS: f64 = 50_000.0;
const PRESENCE_LIMIT: u32 = 64;

#[derive(FlowerType, Clone, Debug, PartialEq)]
pub struct Presence {
    pub game: String,
    pub account: String,
    pub voice: bool,
    pub expires: f64,
}

/// Presence by `game \n account`.
#[collection(
    name = "presence",
    key = String,
    value = Presence,
    index(name = "by_game", fields(game), types(String)),
)]
pub struct Presences;

fn key(game: &str, account: &str) -> String {
    format!("{game}\n{account}")
}

fn rows(ctx: &mut impl ReadCtx, game: &str) -> Result<Vec<Presence>> {
    let page = Presences::BY_GAME
        .prefix((String::from(game),))
        .page(ctx, PRESENCE_LIMIT)?;
    Ok(page.rows.into_iter().map(|row| row.value).collect())
}

/// Announce the caller on a game's page, and whether they are in its voice
/// chat. Lapsed rows of the game go at the same time.
#[mutation(http)]
pub fn here(ctx: &mut MutationCtx<'_, '_>, id: String, voice: bool) -> Result<()> {
    let account = caller(ctx)?.account;
    let now = ctx.now()?;
    for lapsed in rows(ctx, &id)?.into_iter().filter(|row| row.expires <= now) {
        Presences::delete(ctx, &key(&id, &lapsed.account))?;
    }
    let row = Presence {
        game: id.clone(),
        account: account.clone(),
        voice,
        expires: now + PRESENCE_MS,
    };
    Presences::set(ctx, &key(&id, &account), &row)
}

#[mutation(http)]
pub fn leave(ctx: &mut MutationCtx<'_, '_>, id: String) -> Result<()> {
    let account = caller(ctx)?.account;
    Presences::delete(ctx, &key(&id, &account))
}

/// Everyone on a game's page, under their current nicknames.
#[query(http, access = public)]
pub fn presence(ctx: &mut QueryCtx<'_, '_>, id: String) -> Result<Vec<Peer>> {
    let now = ctx.clock()?;
    let rows: Vec<Presence> = rows(ctx, &id)?
        .into_iter()
        .filter(|row| row.expires > now)
        .collect();
    let lapses = rows.iter().map(|row| row.expires).reduce(f64::min);
    ctx.changes_at(lapses)?;
    rows.into_iter()
        .map(|row| {
            let name = account_if_present(ctx, &row.account)?
                .map_or_else(String::new, |account| account.name);
            Ok(Peer {
                id: row.account,
                name,
                voice: row.voice,
            })
        })
        .collect()
}
