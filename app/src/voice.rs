//! WebRTC signaling for voice chat: offers, answers and ICE candidates wait
//! in their recipient's inbox until acknowledged.

use alloc::string::String;
use alloc::vec::Vec;

use flower_sdk::{
    FlowerType, MutationCtx, QueryCtx, ReadCtx, Result, Value, collection, fail, mutation, query,
};

use crate::auth::caller;
use crate::random_hex;
use crate::rooms::room_name;

const SIGNAL_MS: f64 = 60_000.0;
const INBOX_LIMIT: u32 = 100;
const KINDS: [&str; 3] = ["offer", "answer", "ice-candidate"];

#[derive(FlowerType, Clone, Debug, PartialEq)]
pub struct Signal {
    pub to: String,
    pub from: String,
    pub room: String,
    pub kind: String,
    pub payload: Value,
    pub expires: f64,
}

#[collection(
    name = "signals",
    key = String,
    value = Signal,
    index(name = "by_to", fields(to), types(String)),
)]
pub struct Signals;

#[derive(FlowerType, Clone, Debug, PartialEq)]
pub struct Received {
    pub id: String,
    pub from: String,
    pub room: String,
    pub kind: String,
    pub payload: Value,
}

fn inbox_rows(ctx: &mut impl ReadCtx, player: &str) -> Result<Vec<(String, Signal)>> {
    let page = Signals::BY_TO
        .prefix((String::from(player),))
        .page(ctx, INBOX_LIMIT)?;
    Ok(page
        .rows
        .into_iter()
        .map(|row| (row.key, row.value))
        .collect())
}

#[mutation(http)]
pub fn signal(
    ctx: &mut MutationCtx<'_, '_>,
    room: String,
    to: String,
    kind: String,
    payload: Value,
) -> Result<()> {
    let room = room_name(&room)?;
    if !KINDS.contains(&kind.as_str()) {
        return Err(fail("INVALID_SIGNAL", "Unknown signal."));
    }
    let from = caller(ctx)?;
    let now = ctx.now()?;
    let pending = inbox_rows(ctx, &to)?;
    if pending.len() >= INBOX_LIMIT as usize {
        for (id, _) in pending.iter().filter(|(_, signal)| signal.expires <= now) {
            Signals::delete(ctx, id)?;
        }
    }
    let id = random_hex(ctx, 12)?;
    let signal = Signal {
        to,
        from,
        room,
        kind,
        payload,
        expires: now + SIGNAL_MS,
    };
    Signals::set(ctx, &id, &signal)
}

#[query(http)]
pub fn inbox(ctx: &mut QueryCtx<'_, '_>) -> Result<Vec<Received>> {
    let player = caller(ctx)?;
    let now = ctx.clock()?;
    Ok(inbox_rows(ctx, &player)?
        .into_iter()
        .filter(|(_, signal)| signal.expires > now)
        .map(|(id, signal)| Received {
            id,
            from: signal.from,
            room: signal.room,
            kind: signal.kind,
            payload: signal.payload,
        })
        .collect())
}

/// Drop handled signals from the caller's inbox.
#[mutation(http)]
pub fn ack(ctx: &mut MutationCtx<'_, '_>, ids: Vec<String>) -> Result<()> {
    let player = caller(ctx)?;
    for id in ids.iter().take(INBOX_LIMIT as usize) {
        if Signals::get(ctx, id)?.is_some_and(|signal| signal.to == player) {
            Signals::delete(ctx, id)?;
        }
    }
    Ok(())
}
