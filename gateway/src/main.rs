//! Serves the browser app and passes its calls through to Flower.
//!
//! `POST /api/{query|mutate|watch}/{method}` takes the method's arguments as a
//! JSON body and forwards them, with the caller's `Authorization` header, to
//! the `app` module of one Flower database. Flower's own HTTP allowlist and
//! authorization hook decide what the call may do; the gateway only pins the
//! database and module, so browsers reach nothing else, and holds no Flower
//! credentials. Watches stream back as server-sent events.
//!
//! Hashed files under `/assets/` are cached for good; everything else
//! revalidates, so a deploy shows up on the next load. A missing file is a
//! 404, never the page, so a stale asset request cannot cache HTML.
//!
//! Mutation results carrying a `notify` message are posted to the Discord
//! webhook in `DISCORD_WEBHOOK`, when set.

use std::env;
use std::path::PathBuf;

use axum::Router;
use axum::body::{Body, Bytes};
use axum::extract::{DefaultBodyLimit, Path, Request, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use serde_json::{Value, json};
use tower_http::services::{ServeDir, ServeFile};

#[derive(Clone)]
struct Flower {
    client: reqwest::Client,
    endpoint: String,
    database: String,
    discord: Option<String>,
}

fn setting(name: &str, default: &str) -> String {
    env::var(name).unwrap_or_else(|_| default.to_owned())
}

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let flower = Flower {
        client: reqwest::Client::new(),
        endpoint: setting("FLOWER_ENDPOINT", "http://127.0.0.1:8188"),
        database: setting("FLOWER_DATABASE", "teeko"),
        discord: env::var("DISCORD_WEBHOOK")
            .ok()
            .filter(|url| !url.is_empty()),
    };
    let dist = PathBuf::from(setting("TEEKO_DIST", "ui/dist"));
    let index = ServeFile::new(dist.join("index.html"));
    let site = Router::new()
        .route_service("/", index.clone())
        .route_service("/rules", index.clone())
        .route_service("/play", index.clone())
        .route_service("/friends", index.clone())
        .route_service("/room/{*id}", index)
        .fallback_service(ServeDir::new(&dist))
        .layer(middleware::from_fn(caching));
    let api = Router::new()
        .route("/{kind}/{method}", post(call))
        .fallback(|| async { StatusCode::NOT_FOUND })
        .layer(DefaultBodyLimit::max(64 * 1024))
        .with_state(flower);
    let app = site.nest("/api", api);

    let address = format!(
        "{}:{}",
        setting("HOST", "127.0.0.1"),
        setting("PORT", "4280")
    );
    let listener = tokio::net::TcpListener::bind(&address).await?;
    println!("teeko.cc listening on http://{address}");
    axum::serve(listener, app)
        .with_graceful_shutdown(async { _ = tokio::signal::ctrl_c().await })
        .await
}

async fn caching(request: Request, next: Next) -> Response {
    let immutable = request.uri().path().starts_with("/assets/");
    let mut response = next.run(request).await;
    let success = response.status().is_success();
    let headers = response.headers_mut();
    let policy = if immutable && success {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static(policy));
    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("frame-ancestors 'self' https://pcarrier.com"),
    );
    response
}

async fn call(
    State(flower): State<Flower>,
    Path((kind, method)): Path<(String, String)>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if !matches!(kind.as_str(), "query" | "mutate" | "watch") {
        return StatusCode::NOT_FOUND.into_response();
    }
    let Ok(args) = serde_json::from_slice::<Value>(&body) else {
        return (StatusCode::BAD_REQUEST, "The body must be JSON arguments.").into_response();
    };
    let request = json!({ "db": flower.database, "module": "app", "name": method, "args": args });
    let mut forward = flower
        .client
        .post(format!("{}/v1/{kind}", flower.endpoint))
        .json(&request);
    if let Some(authorization) = headers.get(header::AUTHORIZATION) {
        forward = forward.header(header::AUTHORIZATION, authorization);
    }
    let upstream = match forward.send().await {
        Ok(upstream) => upstream,
        Err(_) => return (StatusCode::BAD_GATEWAY, "Flower is unavailable.").into_response(),
    };
    let mut response = Response::builder().status(upstream.status().as_u16());
    for name in [header::CONTENT_TYPE, header::CACHE_CONTROL] {
        if let Some(value) = upstream.headers().get(name.as_str()) {
            response = response.header(name, value.as_bytes());
        }
    }
    let body = if kind == "mutate" && flower.discord.is_some() {
        // Mutation results are small; read them whole to look for a notice.
        let Ok(bytes) = upstream.bytes().await else {
            return (StatusCode::BAD_GATEWAY, "Flower is unavailable.").into_response();
        };
        notify(&flower, &bytes);
        Body::from(bytes)
    } else {
        Body::from_stream(upstream.bytes_stream())
    };
    response
        .body(body)
        .unwrap_or_else(|_| StatusCode::BAD_GATEWAY.into_response())
}

fn notify(flower: &Flower, body: &[u8]) {
    let Some(webhook) = flower.discord.clone() else {
        return;
    };
    let Ok(envelope) = serde_json::from_slice::<Value>(body) else {
        return;
    };
    let Some(content) = envelope
        .pointer("/value/notify")
        .and_then(Value::as_str)
        .map(String::from)
    else {
        return;
    };
    let client = flower.client.clone();
    tokio::spawn(async move {
        if let Err(error) = client
            .post(webhook)
            .json(&json!({ "content": content }))
            .send()
            .await
        {
            eprintln!("Discord notification failed: {error}");
        }
    });
}
