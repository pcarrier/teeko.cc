{ pkgs, flower, toolchain }:

# The browser app is built before the image (bin/deploy runs Bun) and taken
# from ui/dist, so the Nix build needs no network access for npm packages.
let
  inherit (pkgs) lib;
  rust = pkgs.makeRustPlatform {
    cargo = toolchain;
    rustc = toolchain;
  };
  source = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      ../Cargo.toml
      ../Cargo.lock
      ../app/Cargo.toml
      ../app/src
      ../bin/stage-web
      ../gateway/Cargo.toml
      ../gateway/src
      ../ui/dist
    ];
  };
  nativeTarget = pkgs.stdenv.hostPlatform.rust.rustcTarget;
  wasmTarget = "wasm32-unknown-unknown";

  teeko = rust.buildRustPackage {
    pname = "teeko";
    version = "0.1.0";
    src = source;
    cargoLock = {
      lockFile = ../Cargo.lock;
      outputHashes."flower-sdk-0.0.20261105" = flower.narHash;
    };
    nativeBuildInputs = [ pkgs.pkg-config ];
    buildInputs = [ pkgs.openssl ];
    # Passkeys are checked against the origin browsers use.
    env.TEEKO_ORIGIN = "https://teeko.cc";
    doCheck = false;
    buildPhase = ''
      runHook preBuild
      test -s ui/dist/index.html
      cargo build --offline --locked --release --target ${nativeTarget} --package teeko-gateway
      cargo build --offline --locked --release --target ${wasmTarget} --package teeko-app
      runHook postBuild
    '';
    installPhase = ''
      runHook preInstall
      install -Dm755 target/${nativeTarget}/release/teeko-gateway "$out/bin/teeko-gateway"
      install -Dm755 bin/stage-web "$out/bin/stage-teeko-web"
      install -Dm644 target/${wasmTarget}/release/teeko_app.wasm "$out/share/teeko/app.wasm"
      cp -r ui/dist "$out/share/teeko/dist"
      runHook postInstall
    '';
  };

  cargoFlower = rust.buildRustPackage {
    pname = "cargo-flower";
    version = "0.0.20261105";
    src = flower.outPath;
    cargoLock.lockFile = "${flower.outPath}/Cargo.lock";
    cargoBuildFlags = [ "--package" "cargo-flower" ];
    nativeBuildInputs = [ pkgs.clang pkgs.cmake pkgs.pkg-config ];
    buildInputs = [ pkgs.openssl ];
    env.LIBCLANG_PATH = lib.makeLibraryPath [ pkgs.llvmPackages.libclang.lib ];
    preBuild = ''
      # Keep Flower's bundled native dependencies. AWS-LC prefixes its symbols
      # so it can coexist with OpenSSL in the same executable.
      unset AWS_LC_SYS_USE_SYSTEM ZSTD_SYS_USE_PKG_CONFIG
    '';
    doCheck = false;
  };

  image = pkgs.dockerTools.buildLayeredImage {
    name = "teeko.local/teeko";
    contents = [
      (pkgs.buildEnv {
        name = "teeko-image-root";
        paths = [ teeko cargoFlower pkgs.busybox pkgs.cacert ];
        pathsToLink = [ "/bin" "/etc/ssl" "/share/teeko" ];
      })
    ];
    extraCommands = "mkdir -m 1777 tmp";
    config = {
      Entrypoint = [ "/bin/teeko-gateway" ];
      User = "10001:10001";
      Env = [
        "PATH=/bin"
        "SSL_CERT_FILE=/etc/ssl/certs/ca-bundle.crt"
        "HOST=0.0.0.0"
        "PORT=4280"
        "TEEKO_DIST=/share/teeko/dist"
        "FLOWER_ENDPOINT=http://127.0.0.1:8188"
        "FLOWER_DATABASE=teeko"
      ];
      ExposedPorts."4280/tcp" = { };
    };
  };
in
pkgs.runCommand "teeko-oci.tar" {
  nativeBuildInputs = [ pkgs.skopeo ];
  passthru = { inherit (image) imageName imageTag; };
} ''
  skopeo --tmpdir "$TMPDIR" --insecure-policy copy --format oci \
    docker-archive:${image} oci:layout:${image.imageTag}
  tar --sort=name --mtime=@1 --owner=0 --group=0 --numeric-owner -C layout -cf "$out" blobs index.json oci-layout
''
