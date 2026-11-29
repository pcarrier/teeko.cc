//! Rooms: a shared board, its two seats, and who is around.
//!
//! The first player to move as Blue or Red takes that seat until the board
//! restarts; anyone else in the room watches. Presence is a heartbeat: each
//! open page calls `here` periodically, and a row lapses unless renewed.

use alloc::format;
use alloc::string::String;
use alloc::vec::Vec;

use flower_sdk::{
    FlowerType, MutationCtx, QueryCtx, ReadCtx, Result, collection, fail, mutation, query,
};

use crate::auth::caller;
use crate::rules::Board;

pub const ROOM_MAX: usize = 256;
pub const NAME_MAX: usize = 64;
/// How long a heartbeat counts; pages renew well before.
const PRESENCE_MS: f64 = 50_000.0;
const PRESENCE_LIMIT: u32 = 64;

#[derive(FlowerType, Clone, Debug, Default, PartialEq)]
pub struct Room {
    pub board: Board,
    /// Blue's and Red's players, once they have moved.
    pub seats: Vec<Option<String>>,
    /// Whether anyone used the analysis since the last restart.
    pub analyzed: bool,
    pub updated: f64,
}

#[collection(name = "rooms", key = String, value = Room)]
pub struct Rooms;

#[derive(FlowerType, Clone, Debug, PartialEq)]
pub struct Presence {
    pub room: String,
    pub player: String,
    pub name: String,
    pub voice: bool,
    pub expires: f64,
}

/// Presence by `room \n player`.
#[collection(
    name = "presence",
    key = String,
    value = Presence,
    index(name = "by_room", fields(room), types(String)),
)]
pub struct Presences;

#[derive(FlowerType, Clone, Debug, PartialEq)]
pub struct Peer {
    pub id: String,
    pub name: String,
    pub voice: bool,
}

/// A room as one player sees it.
#[derive(FlowerType, Clone, Debug, PartialEq)]
pub struct RoomView {
    pub board: Board,
    /// Whether the viewer may make the next move.
    pub p: bool,
    pub analyzed: bool,
    /// Everyone else present.
    pub peers: Vec<Peer>,
}

pub fn room_name(room: &str) -> Result<String> {
    if room.is_empty() || room.len() > ROOM_MAX || room.chars().any(char::is_control) {
        return Err(fail("INVALID_ROOM", "Choose another board name."));
    }
    Ok(String::from(room))
}

pub fn nickname(name: &str) -> Result<String> {
    let name: String = name
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(NAME_MAX)
        .collect();
    if name.is_empty() {
        return Err(fail("INVALID_NAME", "Choose a nickname."));
    }
    Ok(name)
}

fn load(ctx: &mut impl ReadCtx, room: &String) -> Result<Room> {
    Ok(Rooms::get(ctx, room)?.unwrap_or_else(|| Room {
        seats: Vec::from([None, None]),
        ..Room::default()
    }))
}

/// Whether `player` may make the next move: the mover's seat is theirs, or
/// free and the other seat is not theirs.
fn may_move(room: &Room, player: &str) -> bool {
    if room.board.winner().is_some() {
        return false;
    }
    let turn = room.board.turn();
    match room.seats.get(turn).cloned().flatten() {
        Some(holder) => holder == player,
        None => room.seats.get(1 - turn).cloned().flatten().as_deref() != Some(player),
    }
}

/// Play a move for the caller, taking the mover's seat if free.
fn play(
    ctx: &mut MutationCtx<'_, '_>,
    room: String,
    next: impl FnOnce(&Board) -> Option<Board>,
) -> Result<()> {
    let room = room_name(&room)?;
    let player = caller(ctx)?;
    let mut state = load(ctx, &room)?;
    if !may_move(&state, &player) {
        return Err(fail("NOT_YOUR_TURN", "It is not your turn."));
    }
    let board =
        next(&state.board).ok_or_else(|| fail("ILLEGAL_MOVE", "That move is not allowed."))?;
    let turn = state.board.turn();
    state.seats.resize(2, None);
    state.seats[turn].get_or_insert(player);
    state.board = board;
    state.updated = ctx.now()?;
    Rooms::set(ctx, &room, &state)
}

#[mutation(http)]
pub fn place(ctx: &mut MutationCtx<'_, '_>, room: String, position: u8) -> Result<()> {
    play(ctx, room, |board| board.place(position))
}

#[mutation(http)]
pub fn slide(ctx: &mut MutationCtx<'_, '_>, room: String, from: u8, to: u8) -> Result<()> {
    play(ctx, room, |board| board.slide(from, to))
}

/// Take back the last move. Anyone in the room may, as at a real table.
#[mutation(http)]
pub fn undo(ctx: &mut MutationCtx<'_, '_>, room: String) -> Result<()> {
    let room = room_name(&room)?;
    caller(ctx)?;
    let mut state = load(ctx, &room)?;
    let Some(board) = state.board.undo() else {
        return Ok(());
    };
    state.board = board;
    state.updated = ctx.now()?;
    Rooms::set(ctx, &room, &state)
}

/// Clear the board and both seats.
#[mutation(http)]
pub fn restart(ctx: &mut MutationCtx<'_, '_>, room: String) -> Result<()> {
    let room = room_name(&room)?;
    caller(ctx)?;
    reset(ctx, &room)
}

pub fn reset(ctx: &mut MutationCtx<'_, '_>, room: &String) -> Result<()> {
    let state = Room {
        seats: Vec::from([None, None]),
        updated: ctx.now()?,
        ..Room::default()
    };
    Rooms::set(ctx, room, &state)
}

/// Note that someone used the analysis, which everyone in the room sees.
#[mutation(http)]
pub fn analyzed(ctx: &mut MutationCtx<'_, '_>, room: String) -> Result<()> {
    let room = room_name(&room)?;
    caller(ctx)?;
    let mut state = load(ctx, &room)?;
    if !state.analyzed {
        state.analyzed = true;
        state.updated = ctx.now()?;
        Rooms::set(ctx, &room, &state)?;
    }
    Ok(())
}

fn presence_key(room: &str, player: &str) -> String {
    format!("{room}\n{player}")
}

fn present(ctx: &mut impl ReadCtx, room: &str) -> Result<Vec<Presence>> {
    let page = Presences::BY_ROOM
        .prefix((String::from(room),))
        .page(ctx, PRESENCE_LIMIT)?;
    Ok(page.rows.into_iter().map(|row| row.value).collect())
}

/// Announce the caller in a room under a nickname, and whether they are in
/// the voice chat. Lapsed rows in the room go at the same time.
#[mutation(http)]
pub fn here(ctx: &mut MutationCtx<'_, '_>, room: String, name: String, voice: bool) -> Result<()> {
    let room = room_name(&room)?;
    let name = nickname(&name)?;
    let player = caller(ctx)?;
    let now = ctx.now()?;
    for lapsed in present(ctx, &room)?
        .into_iter()
        .filter(|row| row.expires <= now)
    {
        Presences::delete(ctx, &presence_key(&room, &lapsed.player))?;
    }
    let row = Presence {
        room: room.clone(),
        player: player.clone(),
        name,
        voice,
        expires: now + PRESENCE_MS,
    };
    Presences::set(ctx, &presence_key(&room, &player), &row)
}

#[mutation(http)]
pub fn leave(ctx: &mut MutationCtx<'_, '_>, room: String) -> Result<()> {
    let player = caller(ctx)?;
    Presences::delete(ctx, &presence_key(&room, &player))
}

#[query(http)]
pub fn room(ctx: &mut QueryCtx<'_, '_>, room: String) -> Result<RoomView> {
    let room = room_name(&room)?;
    let player = caller(ctx)?;
    let state = load(ctx, &room)?;
    let now = ctx.clock()?;
    let rows: Vec<Presence> = present(ctx, &room)?
        .into_iter()
        .filter(|row| row.expires > now)
        .collect();
    // Refresh when the first row lapses.
    let lapses = rows.iter().map(|row| row.expires).reduce(f64::min);
    ctx.changes_at(lapses)?;
    let peers = rows
        .into_iter()
        .filter(|row| row.player != player)
        .map(|row| Peer {
            id: row.player,
            name: row.name,
            voice: row.voice,
        })
        .collect();
    Ok(RoomView {
        p: may_move(&state, &player),
        analyzed: state.analyzed,
        board: state.board,
        peers,
    })
}
