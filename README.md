# teeko.cc: game of Teeko by John Scarne

This is an edition of Teeko published at [teeko.cc](https://teeko.cc).

Contributions more than welcome.


## Run locally

From the repository root, run:

```sh
nix develop --command process-compose up
```

Process Compose builds the Flower CLI, starts Flower, builds and deploys the game module, builds the browser app with Bun and Vite, and starts the gateway. Open [http://localhost:4280](http://localhost:4280), which is also the origin passkeys use locally (set `PUBLIC_ORIGIN` when deploying the module to use another). The first run takes a few minutes. For hot reload, run `bun run dev` in `ui` while the stack runs: Vite proxies `/api` to the gateway.

If another local Flower instance is running, set `FLOWER_HTTP_PORT`, `FLOWER_RAFT_PORT`, `FLOWER_DATA_DIR` and `PORT` to separate values. Set `FLOWER_CLI` to an existing `cargo-flower` built from the same Flower revision to skip building it.

`cargo test -p teeko-app` checks the rules and nickname migration.

## Nicknames and passkeys

Creating a passkey reserves the current nickname on teeko.cc. Names are trimmed and compared in lowercase. Changing only the capitalization keeps the reservation. Choosing a different name releases the old one immediately. Guests can share unreserved names and appear under a generated name while another player holds their nickname.

Existing passkeys keep their names. If several already use the same name, the lowest account ID keeps it and the others receive available generated names. All retain their games and can sign in to choose another name.

Operators can revoke a passkey by nickname from `nix develop`. Use `bin/admin drop-passkey 'Mira'` locally or `bin/admin --cluster drop-passkey 'Mira'` for the live cluster. This permanently revokes the account's credentials, signs out every device, and releases the nickname. Its games stay with the original account ID under a generated guest name. A new owner of the nickname does not inherit them. The public gateway blocks this operation.

## Browser tests

Run these commands from the repository root in `nix develop`.

```sh
bun install --frozen-lockfile
bun run cypress install
bun run --cwd ui lint
bun run tsc -p cypress
bun run --cwd ui build
bun run --cwd ui vite preview --host 127.0.0.1 --port 4173 --strictPort
```

In another shell run `bun run cypress run`. The tests use the production browser build and simulate the multiplayer API, so they can run without a Flower database.

The UI and common packages use TypeScript 7. The root workspace keeps TypeScript 6 for compatibility with typescript-eslint.

## Upgrading Flower

This checkout uses [Flower v0.0.20261227](https://github.com/ipsomachina/flower/tree/v0.0.20261227) (`wire11-state17-snapshot1-value4`). For a fresh local database, run `export FLOWER_DATA_DIR="$PWD/.local/flower/wire11"` before starting Process Compose. Keep the old directory if you need its data.

`bin/deploy` checks every existing voter before a rolling update. Moving from wire 10 to wire 11 requires a [coordinated restart](https://github.com/ipsomachina/flower/blob/v0.0.20261227/web/docs/guides/operations.html#L139). Verify that each voter has a checksummed `FLRSNP03` snapshot or no snapshot. Drain writes, check `cargo flower transactions` and wait for every voter to apply the full log. Stop the followers before the leader to avoid a leadership transfer during shutdown. Save a copy of each stopped data directory, including the published web files. Start all voters together on the existing directories with the new image. Check membership and game history before reopening traffic. For rollback, use the saved copies. Never start wire 10 on upgraded files.

Older wire7/state12 databases require a [full backup with the old build](https://github.com/ipsomachina/flower/blob/37f277024773516c77ba53eed184735073e016fa/web/docs/guides/backups.html#L61). Stop the old cluster and restore the same manifest into a fresh directory on each voter with the new build. Keep the original data and published web files. Bootstrap only the founding voter with all three Raft addresses, then check membership, database revisions and game history before reopening traffic.

## Deploy to xmit K3s

The target is the K3s fleet in `xmit-dev/sys`, as for Overpip: it needs the public Traefik Gateway, the `letsencrypt` issuer and the `local-path` storage class, and SSH as `deploy` on all three nodes. From `nix develop`:

```sh
./bin/deploy
```

Matchmaking notices go to the Discord webhook in `DISCORD_WEBHOOK` or `.local/discord-webhook` (git-ignored); once set, the cluster keeps it. The command builds the browser app, builds the OCI image with Nix (over SSH on i2 unless run on x86-64 Linux), imports it on each node, and runs Flower as a three-voter StatefulSet with a gateway beside each voter. Pass `--context <xmit-kube-context>` to use a local kubeconfig instead of K3s kubectl over SSH to i0.

The certificate uses an HTTP-01 challenge, so `teeko.cc` must have three **A** records, `5.9.17.230`, `5.9.17.77` and `5.9.17.76`, before it can issue. Until then the command deploys everything else and says so; run it again once DNS points at the cluster.

Deploys do not break pages already open. Hashed files under `/assets/` are cached for good and never removed: the deploy stages the new files on every replica's volume next to the old ones, deploys the module, and only then publishes the new `index.html`. Everything outside `/assets/` revalidates on each load, and a missing file is a 404 rather than the page.

## Architecture

- `ui/` is the browser app (Preact, built by Vite). Local games and bots run entirely in the browser; the bot loads its solved-game database from `/assets/db2-<hash>`. Online pages watch `me`, `lobby`, `my_games`, `history`, `game`, `presence` and `inbox`: Flower pushes a new value whenever anything a query read changes.
- `app/` is the Flower module, the authority for online play. Accounts work exactly as in Overpip: every browser starts as a guest with a bearer token, stored only as its hash; a nickname and a passkey make it an account to sign in with elsewhere, and signing in moves a guest's games over. Games are records: offered to a friend by link, or found by quick match, which pairs the next two players looking. The module checks every move against the rules; finished games go to the history for replay, and either player can start a rematch with colors swapped. Presence is a heartbeat that lapses after 50 seconds, and WebRTC voice signals wait in their recipient's inbox until acknowledged.
- `gateway/` serves `ui/dist` and forwards `POST /api/{query|mutate|watch}/{method}` to the `app` module of one Flower database, streaming watches back as server-sent events. It holds no Flower credentials. When `DISCORD_WEBHOOK` is set, it posts the matchmaking notices mutations return.

`HOST` and `PORT` select the gateway's listen address, `FLOWER_ENDPOINT` the Flower node, `FLOWER_DATABASE` the database (`teeko` by default) and `TEEKO_DIST` the built app (`ui/dist`). Keep Flower's HTTP API reachable only from the gateway.

## Contributors

- Pierre Carrier
- Zhenya Savchenko
- Guillaume Ardaud
- cheapsteak
- Daniel Prata Almeida
- Bastien Chanot
- Andon Tchechmedjiev
- Your name here :)

## Adding or improving a translation

Start from [a translation file](ui/src/translations/) and change the leaf strings (on the right) to match your language,
then submit the new file through GitHub or [by E-mail](mailto:pc@rrier.ca).

## Teeko archives

Teeko archives, including code by Guy L. Steele, available at [pcarrier.com](https://pcarrier.com/teeko).
