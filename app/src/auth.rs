//! Sessions: a bearer token per browser, stored only as its SHA-256.
//! Every browser plays as a guest; its token is its identity.

use alloc::string::String;

use flower_sdk::auth::{
    Access, Authenticated, Authentication, Authenticator, Authorization, Principal,
};
use flower_sdk::crypto::hex_encode;
use flower_sdk::{
    FlowerType, MethodCtx, MutationCtx, QueryCtx, Result, Value, collection, fail, mutation,
};

use crate::random_hex;

#[derive(FlowerType, Clone, Debug, PartialEq)]
pub struct Session {
    pub player: String,
}

/// Sessions by token hash.
#[collection(name = "sessions", key = String, value = Session)]
pub struct Sessions;

#[derive(FlowerType, Clone, Debug, PartialEq)]
pub struct SignedIn {
    pub player: String,
    pub token: String,
}

struct Tokens;
static TOKENS: Tokens = Tokens;

impl Authenticator for Tokens {
    fn authenticate(
        &self,
        ctx: &mut QueryCtx<'_, '_>,
        credentials: &Value,
    ) -> Result<Authenticated> {
        let token = match credentials {
            Value::Null => return Ok(Authenticated::default()),
            Value::Object(fields) => fields.get("bearer").and_then(Value::as_str),
            _ => None,
        };
        let token = token.ok_or_else(|| fail("UNAUTHENTICATED", "Unrecognized credentials."))?;
        let key = hex_encode(&ctx.crypto().sha256(token.as_bytes())?);
        let session = Sessions::get(ctx, &key)?
            .ok_or_else(|| fail("UNAUTHENTICATED", "Your session has ended."))?;
        Ok(Authenticated {
            principal: Some(Principal::new(session.player, None, None)?),
            until: None,
        })
    }
}

/// Methods are for callers with a session unless they declare `access = public`.
pub static AUTHORIZATION: Authorization = Authorization {
    authenticate: Authentication::Typed(&TOKENS),
    default: Access::Authenticated,
    sessions: Access::Authenticated,
    methods: &[],
};

/// The calling player.
pub fn caller(ctx: &mut impl MethodCtx) -> Result<String> {
    ctx.principal()?
        .map(|principal| principal.subject)
        .ok_or_else(|| fail("UNAUTHENTICATED", "Start a session first."))
}

/// Start playing right away with a new identity.
#[mutation(http, access = public)]
pub fn guest(ctx: &mut MutationCtx<'_, '_>) -> Result<SignedIn> {
    let player = random_hex(ctx, 16)?;
    let token = random_hex(ctx, 32)?;
    let key = hex_encode(&ctx.crypto().sha256(token.as_bytes())?);
    Sessions::set(
        ctx,
        &key,
        &Session {
            player: player.clone(),
        },
    )?;
    Ok(SignedIn { player, token })
}
