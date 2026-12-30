//! Games: offering, joining, quick match, moves, rematches, and the lobby and
//! history listings. Blue (seat 0) opens; the board checks every move.

use alloc::format;
use alloc::string::String;
use alloc::vec::Vec;

use flower_sdk::{
    FlowerType, MutationCtx, QueryCtx, ReadCtx, Result, collection, fail, mutation, query,
};

use crate::accounts::{account, account_if_present};
use crate::auth::{caller, viewer};
use crate::random_hex;
use crate::rules::Board;
use crate::wire::{Account, GameView, Listing, PAGE_SIZE, Player, Quick, Status, Summary};

#[derive(FlowerType, Clone, Debug, PartialEq)]
pub struct Game {
    pub id: String,
    /// Seats in order, Blue first, with the nickname each had when seated.
    pub players: Vec<Player>,
    pub status: Status,
    pub board: Board,
    /// Opened by quick match, so quick match may fill it.
    pub matchable: bool,
    pub analyzed: bool,
    pub rematch: Option<String>,
    pub created_at: f64,
    pub finished_at: Option<f64>,
}

#[collection(name = "games", key = String, value = Game)]
pub struct Games;

/// Waiting and running games, oldest first: game IDs keyed by creation time.
#[collection(name = "lobby", key = String, value = String)]
pub struct Lobby;

/// Finished games, newest first: game IDs keyed by inverted finishing time.
#[collection(name = "history", key = String, value = String)]
pub struct History;

const MAX_LIMIT: u32 = 4 * PAGE_SIZE;

fn lobby_key(game: &Game) -> String {
    format!("{:015}:{}", game.created_at as u64, game.id)
}

fn history_key(game: &Game, finished_at: f64) -> String {
    format!(
        "{:015}:{}",
        999_999_999_999_999 - finished_at as u64,
        game.id
    )
}

fn load(ctx: &mut impl ReadCtx, id: &String) -> Result<Game> {
    Games::get(ctx, id)?.ok_or_else(|| fail("NOT_FOUND", "Game not found."))
}

/// Store a game and keep the lobby and history listings in step with it.
fn save(ctx: &mut MutationCtx<'_, '_>, game: &Game) -> Result<()> {
    Games::set(ctx, &game.id, game)?;
    match game.finished_at {
        None => Lobby::set(ctx, &lobby_key(game), &game.id),
        Some(finished_at) => {
            Lobby::delete(ctx, &lobby_key(game))?;
            History::set(ctx, &history_key(game, finished_at), &game.id)
        }
    }
}

/// Every waiting or running game, oldest first.
fn active(ctx: &mut impl ReadCtx) -> Result<Vec<Game>> {
    let mut games = Vec::new();
    let mut cursor = None;
    loop {
        let page = Lobby::page(ctx, MAX_LIMIT, cursor.as_deref())?;
        for row in page.rows {
            games.push(load(ctx, &row.value)?);
        }
        cursor = page.cursor;
        if cursor.is_none() {
            return Ok(games);
        }
    }
}

fn seated(game: &Game, account: &str) -> Option<usize> {
    game.players.iter().position(|seat| seat.id == account)
}

/// Reassign guest seats in place when a guest signs into an account.
pub fn reconnect_guest_games(
    ctx: &mut MutationCtx<'_, '_>,
    guest: &str,
    account: &Account,
) -> Result<()> {
    for mut game in active(ctx)? {
        if seated(&game, &account.id).is_some() {
            continue;
        }
        if let Some(seat) = game.players.iter_mut().find(|seat| seat.id == guest) {
            seat.id.clone_from(&account.id);
            seat.name.clone_from(&account.name);
            Games::set(ctx, &game.id, &game)?;
        }
    }
    Ok(())
}

fn new_game(ctx: &mut MutationCtx<'_, '_>, players: Vec<Player>, matchable: bool) -> Result<Game> {
    let status = if players.len() == 2 {
        Status::Playing
    } else {
        Status::Waiting
    };
    let game = Game {
        id: random_hex(ctx, 16)?,
        players,
        status,
        board: Board::default(),
        matchable,
        analyzed: false,
        rematch: None,
        created_at: ctx.now()?,
        finished_at: None,
    };
    save(ctx, &game)?;
    Ok(game)
}

fn me(ctx: &mut MutationCtx<'_, '_>) -> Result<Player> {
    let id = caller(ctx)?.account;
    let account = account(ctx, &id)?;
    Ok(Player {
        id: account.id,
        name: account.name,
    })
}

/// Open a game to share with someone; the caller plays Blue.
#[mutation(http)]
pub fn offer(ctx: &mut MutationCtx<'_, '_>) -> Result<String> {
    let host = me(ctx)?;
    Ok(new_game(ctx, Vec::from([host]), false)?.id)
}

/// Take the free seat; the game starts at once.
#[mutation(http)]
pub fn join(ctx: &mut MutationCtx<'_, '_>, id: String) -> Result<()> {
    let player = me(ctx)?;
    let mut game = load(ctx, &id)?;
    if seated(&game, &player.id).is_some() {
        return Ok(());
    }
    if game.status != Status::Waiting {
        return Err(fail("STARTED", "This game has already started."));
    }
    game.players.push(player);
    game.status = Status::Playing;
    save(ctx, &game)
}

/// Join the oldest game waiting for an opponent, or open one and wait.
#[mutation(http)]
pub fn quick(ctx: &mut MutationCtx<'_, '_>) -> Result<Quick> {
    let player = me(ctx)?;
    let waiting: Vec<Game> = active(ctx)?
        .into_iter()
        .filter(|game| game.status == Status::Waiting && game.matchable)
        .collect();
    if let Some(mine) = waiting
        .iter()
        .find(|game| seated(game, &player.id).is_some())
    {
        return Ok(Quick {
            id: mine.id.clone(),
            notify: None,
        });
    }
    if let Some(mut game) = waiting.into_iter().next() {
        let host = account(ctx, &game.players[0].id)?;
        let notify = format!("`{}` and `{}` matched!", player.name, host.name);
        game.players.push(player);
        game.status = Status::Playing;
        save(ctx, &game)?;
        return Ok(Quick {
            id: game.id,
            notify: Some(notify),
        });
    }
    let notify = format!("`{}` waiting for a match.", player.name);
    let game = new_game(ctx, Vec::from([player]), true)?;
    Ok(Quick {
        id: game.id,
        notify: Some(notify),
    })
}

/// Withdraw a game nobody has joined yet.
#[mutation(http)]
pub fn cancel(ctx: &mut MutationCtx<'_, '_>, id: String) -> Result<Quick> {
    let player = me(ctx)?;
    let game = load(ctx, &id)?;
    if game.status != Status::Waiting || seated(&game, &player.id) != Some(0) {
        return Err(fail("STARTED", "This game has already started."));
    }
    Lobby::delete(ctx, &lobby_key(&game))?;
    Games::delete(ctx, &id)?;
    Ok(Quick {
        id,
        notify: game
            .matchable
            .then(|| format!("`{}` no longer waiting.", player.name)),
    })
}

/// Play a move for the caller, if it is their turn and the rules allow it.
fn play(
    ctx: &mut MutationCtx<'_, '_>,
    id: String,
    next: impl FnOnce(&Board) -> Option<Board>,
) -> Result<()> {
    let player = caller(ctx)?.account;
    let mut game = load(ctx, &id)?;
    if game.status != Status::Playing || seated(&game, &player) != Some(game.board.turn()) {
        return Err(fail("NOT_YOUR_TURN", "It is not your turn."));
    }
    game.board =
        next(&game.board).ok_or_else(|| fail("ILLEGAL_MOVE", "That move is not allowed."))?;
    if game.board.winner().is_some() {
        game.status = Status::Finished;
        game.finished_at = Some(ctx.now()?);
    }
    save(ctx, &game)
}

#[mutation(http)]
pub fn place(ctx: &mut MutationCtx<'_, '_>, id: String, position: u8) -> Result<()> {
    play(ctx, id, |board| board.place(position))
}

#[mutation(http)]
pub fn slide(ctx: &mut MutationCtx<'_, '_>, id: String, from: u8, to: u8) -> Result<()> {
    play(ctx, id, |board| board.slide(from, to))
}

/// Start a new game with the same players, colors swapped. Both players get
/// the same rematch however many times they ask.
#[mutation(http)]
pub fn rematch(ctx: &mut MutationCtx<'_, '_>, id: String) -> Result<String> {
    let player = caller(ctx)?.account;
    let mut game = load(ctx, &id)?;
    if game.status != Status::Finished || seated(&game, &player).is_none() {
        return Err(fail(
            "NOT_FINISHED",
            "Only players of a finished game can ask for a rematch.",
        ));
    }
    if let Some(rematch) = game.rematch {
        return Ok(rematch);
    }
    let players = game.players.iter().rev().cloned().collect();
    let next = new_game(ctx, players, false)?;
    game.rematch = Some(next.id.clone());
    Games::set(ctx, &game.id, &game)?;
    Ok(next.id)
}

/// Note that someone used the analysis, which everyone in the game sees.
#[mutation(http)]
pub fn analyzed(ctx: &mut MutationCtx<'_, '_>, id: String) -> Result<()> {
    caller(ctx)?;
    let mut game = load(ctx, &id)?;
    if !game.analyzed {
        game.analyzed = true;
        Games::set(ctx, &game.id, &game)?;
    }
    Ok(())
}

/// Seats under each player's current nickname, so renames show at once.
fn current_players(ctx: &mut impl ReadCtx, players: &[Player]) -> Result<Vec<Player>> {
    players
        .iter()
        .map(|seat| {
            let name = account_if_present(ctx, &seat.id)?
                .map_or_else(|| seat.name.clone(), |account| account.name);
            Ok(Player {
                id: seat.id.clone(),
                name,
            })
        })
        .collect()
}

fn summary(ctx: &mut impl ReadCtx, game: &Game) -> Result<Summary> {
    Ok(Summary {
        id: game.id.clone(),
        players: current_players(ctx, &game.players)?,
        status: game.status,
        winner: game.board.winner().map(|seat| seat as u8),
        moves: game.board.m.len() as u16,
    })
}

/// The first `limit` games of a listing, and whether there are more.
fn listing(ctx: &mut QueryCtx<'_, '_>, finished: bool, limit: u32) -> Result<Listing> {
    let limit = limit.clamp(1, MAX_LIMIT);
    let page = if finished {
        History::page(ctx, limit + 1, None)?
    } else {
        Lobby::page(ctx, limit + 1, None)?
    };
    let more = page.rows.len() > limit as usize;
    let items = page
        .rows
        .iter()
        .take(limit as usize)
        .map(|row| {
            let game = load(ctx, &row.value)?;
            summary(ctx, &game)
        })
        .collect::<Result<_>>()?;
    Ok(Listing { items, more })
}

#[query(http, access = public)]
pub fn lobby(ctx: &mut QueryCtx<'_, '_>, limit: u32) -> Result<Listing> {
    listing(ctx, false, limit)
}

#[query(http, access = public)]
pub fn history(ctx: &mut QueryCtx<'_, '_>, limit: u32) -> Result<Listing> {
    listing(ctx, true, limit)
}

/// The caller's waiting and running games.
#[query(http)]
pub fn my_games(ctx: &mut QueryCtx<'_, '_>) -> Result<Vec<Summary>> {
    let account = caller(ctx)?.account;
    active(ctx)?
        .iter()
        .filter(|game| seated(game, &account).is_some())
        .map(|game| summary(ctx, game))
        .collect()
}

#[query(http, access = public)]
pub fn game(ctx: &mut QueryCtx<'_, '_>, id: String) -> Result<GameView> {
    let viewer = viewer(ctx)?;
    let game = load(ctx, &id)?;
    let seat = viewer.as_deref().and_then(|viewer| seated(&game, viewer));
    Ok(GameView {
        summary: summary(ctx, &game)?,
        p: game.status == Status::Playing && seat == Some(game.board.turn()),
        seat: seat.map(|seat| seat as u8),
        analyzed: game.analyzed,
        rematch: game.rematch,
        board: game.board,
    })
}
