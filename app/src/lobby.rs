//! Matchmaking: the first seeker waits; the next one is paired with them in
//! a fresh room named after both. Seekers renew their wait periodically.

use alloc::format;
use alloc::string::String;

use flower_sdk::{FlowerType, MutationCtx, QueryCtx, ReadCtx, Result, collection, mutation, query};

use crate::auth::caller;
use crate::rooms::{nickname, reset};

const WAIT_MS: f64 = 30_000.0;
/// How long a pairing waits for the seeker to notice it.
const MATCH_MS: f64 = 60_000.0;
const LOBBY: &str = "lobby";

#[derive(FlowerType, Clone, Debug, PartialEq)]
pub struct Seeker {
    pub player: String,
    pub name: String,
    pub expires: f64,
}

/// The one waiting seeker, under the key `lobby`.
#[collection(name = "waiting", key = String, value = Seeker)]
pub struct Waiting;

#[derive(FlowerType, Clone, Debug, PartialEq)]
pub struct Pairing {
    pub room: String,
    pub expires: f64,
}

/// Rooms found for seekers who were waiting, by player.
#[collection(name = "pairings", key = String, value = Pairing)]
pub struct Pairings;

#[derive(FlowerType, Clone, Debug, PartialEq)]
pub struct Seeking {
    /// The room to join, once paired.
    pub room: Option<String>,
    /// What to tell the operators' channel, if anything changed.
    pub notify: Option<String>,
}

/// Look for an opponent, or keep waiting for one.
#[mutation(http)]
pub fn seek(ctx: &mut MutationCtx<'_, '_>, name: String) -> Result<Seeking> {
    let name = nickname(&name)?;
    let player = caller(ctx)?;
    let now = ctx.now()?;
    if let Some(pairing) = Pairings::get(ctx, &player)? {
        Pairings::delete(ctx, &player)?;
        if pairing.expires > now {
            return Ok(Seeking {
                room: Some(pairing.room),
                notify: None,
            });
        }
    }
    let lobby = String::from(LOBBY);
    let waiting = Waiting::get(ctx, &lobby)?.filter(|seeker| seeker.expires > now);
    match waiting {
        Some(other) if other.player != player => {
            let (first, second) = if name < other.name {
                (&name, &other.name)
            } else {
                (&other.name, &name)
            };
            let room = format!("{first}—{second}");
            reset(ctx, &room)?;
            Waiting::delete(ctx, &lobby)?;
            Pairings::set(
                ctx,
                &other.player,
                &Pairing {
                    room: room.clone(),
                    expires: now + MATCH_MS,
                },
            )?;
            Ok(Seeking {
                room: Some(room),
                notify: Some(format!("`{name}` and `{}` matched!", other.name)),
            })
        }
        renewing => {
            let fresh = renewing.is_none();
            Waiting::set(
                ctx,
                &lobby,
                &Seeker {
                    player,
                    name: name.clone(),
                    expires: now + WAIT_MS,
                },
            )?;
            Ok(Seeking {
                room: None,
                notify: fresh.then(|| format!("`{name}` waiting for a match.")),
            })
        }
    }
}

/// Stop looking, or acknowledge a pairing.
#[mutation(http)]
pub fn unseek(ctx: &mut MutationCtx<'_, '_>) -> Result<Seeking> {
    let player = caller(ctx)?;
    Pairings::delete(ctx, &player)?;
    let lobby = String::from(LOBBY);
    let notify = match Waiting::get(ctx, &lobby)? {
        Some(seeker) if seeker.player == player => {
            Waiting::delete(ctx, &lobby)?;
            Some(format!("`{}` no longer waiting.", seeker.name))
        }
        _ => None,
    };
    Ok(Seeking { room: None, notify })
}

/// The room found for the caller while they waited, if any.
#[query(http)]
pub fn paired(ctx: &mut QueryCtx<'_, '_>) -> Result<Option<String>> {
    let player = caller(ctx)?;
    let now = ctx.clock()?;
    Ok(Pairings::get(ctx, &player)?
        .filter(|pairing| pairing.expires > now)
        .map(|pairing| pairing.room))
}
