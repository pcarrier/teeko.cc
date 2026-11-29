//! Sessions: a bearer token per browser, stored only as its SHA-256. Ported
//! as-is from Overpip, so both games share one account design.

use alloc::collections::BTreeMap;
use alloc::string::String;

use flower_sdk::auth::{
    Access, Authenticated, Authentication, Authenticator, Authorization, Principal,
};
use flower_sdk::crypto::hex_encode;
use flower_sdk::{
    FlowerType, MethodCtx, MutationCtx, QueryCtx, ReadCtx, Result, Value, collection, fail,
};

use crate::random_hex;

#[derive(FlowerType, Clone, Debug, PartialEq)]
pub struct Session {
    pub account: String,
    /// Guest sessions never expire; passkey sessions do, in ms since the epoch.
    pub expires: Option<f64>,
}

/// Sessions by token hash.
#[collection(name = "sessions", key = String, value = Session)]
pub struct Sessions;

const PASSKEY_SESSION_MS: f64 = 30.0 * 24.0 * 60.0 * 60.0 * 1000.0;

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
        if let Some(expires) = session.expires
            && ctx.clock()? >= expires
        {
            return Err(fail("UNAUTHENTICATED", "Your session has expired."));
        }
        let claims = Value::Object(BTreeMap::from([(
            String::from("session"),
            Value::String(key),
        )]));
        Ok(Authenticated {
            principal: Some(Principal::new(session.account, None, Some(claims))?),
            until: session.expires,
        })
    }
}

/// Methods are for signed-in callers unless they declare `access = public`.
pub static AUTHORIZATION: Authorization = Authorization {
    authenticate: Authentication::Typed(&TOKENS),
    default: Access::Authenticated,
    sessions: Access::Authenticated,
    methods: &[],
};

/// The signed-in caller: their account and session.
pub struct Caller {
    pub account: String,
    pub session: String,
}

pub fn caller(ctx: &mut impl MethodCtx) -> Result<Caller> {
    let principal = ctx
        .principal()?
        .ok_or_else(|| fail("UNAUTHENTICATED", "Sign in first."))?;
    let session = principal
        .claims
        .as_ref()
        .and_then(Value::as_object)
        .and_then(|claims| claims.get("session"))
        .and_then(Value::as_str)
        .map(String::from)
        .ok_or_else(|| fail("UNAUTHENTICATED", "Sign in first."))?;
    Ok(Caller {
        account: principal.subject,
        session,
    })
}

/// The caller's account, if signed in.
pub fn viewer(ctx: &mut impl MethodCtx) -> Result<Option<String>> {
    Ok(ctx.principal()?.map(|principal| principal.subject))
}

/// Start a session for an account and return its token. Passkey sessions expire.
pub fn open_session(
    ctx: &mut MutationCtx<'_, '_>,
    account: &str,
    expiring: bool,
) -> Result<String> {
    let token = random_hex(ctx, 32)?;
    let key = hex_encode(&ctx.crypto().sha256(token.as_bytes())?);
    let expires = if expiring {
        Some(ctx.now()? + PASSKEY_SESSION_MS)
    } else {
        None
    };
    Sessions::set(
        ctx,
        &key,
        &Session {
            account: String::from(account),
            expires,
        },
    )?;
    Ok(token)
}
