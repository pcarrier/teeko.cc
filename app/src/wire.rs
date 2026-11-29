//! What the module's methods take and answer, as the browser sees them.

use alloc::string::String;
use alloc::vec::Vec;

use flower_sdk::FlowerType;

use crate::rules::Board;

pub const NICKNAME_MAX: usize = 32;
/// Games per listing page; the browser asks for more by raising its limit.
pub const PAGE_SIZE: u32 = 25;

#[derive(FlowerType, Clone, Debug, PartialEq)]
pub struct Account {
    pub id: String,
    pub name: String,
    /// Whether the account has a passkey.
    pub registered: bool,
}

/// A new session: the account and the bearer token that signs into it.
#[derive(FlowerType, Clone, Debug, PartialEq)]
pub struct SignedIn {
    pub account: Account,
    pub token: String,
}

/// A seat, under the player's current nickname.
#[derive(FlowerType, Clone, Debug, PartialEq)]
pub struct Player {
    pub id: String,
    pub name: String,
}

#[derive(FlowerType, Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    Waiting,
    Playing,
    Finished,
}

#[derive(FlowerType, Clone, Debug, PartialEq)]
pub struct Summary {
    pub id: String,
    /// Blue, then Red once someone joins.
    pub players: Vec<Player>,
    pub status: Status,
    /// The winning seat, once finished.
    pub winner: Option<u8>,
    pub moves: u16,
}

#[derive(FlowerType, Clone, Debug, PartialEq)]
pub struct Listing {
    pub items: Vec<Summary>,
    /// Whether a higher limit would show more.
    pub more: bool,
}

/// A game as one viewer sees it. Teeko has no hidden information, so
/// everyone sees every move.
#[derive(FlowerType, Clone, Debug, PartialEq)]
pub struct GameView {
    pub summary: Summary,
    pub board: Board,
    /// The viewer's seat, if they play in this game.
    pub seat: Option<u8>,
    /// Whether the viewer may make the next move.
    pub p: bool,
    /// Whether anyone used the analysis during the game.
    pub analyzed: bool,
    /// The rematch, once someone asked for one.
    pub rematch: Option<String>,
}

/// Someone on a game's page.
#[derive(FlowerType, Clone, Debug, PartialEq)]
pub struct Peer {
    pub id: String,
    pub name: String,
    pub voice: bool,
}

/// A game found or opened by quick match.
#[derive(FlowerType, Clone, Debug, PartialEq)]
pub struct Quick {
    pub id: String,
    /// What to tell the operators' channel, if anything.
    pub notify: Option<String>,
}
