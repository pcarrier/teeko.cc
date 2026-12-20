{
  description = "teeko.cc";
  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
    flake-utils.url = "github:numtide/flake-utils";
    flower.url = "github:ipsomachina/flower/37f277024773516c77ba53eed184735073e016fa";
    rust-overlay.follows = "flower/rust-overlay";
  };
  outputs = { nixpkgs, flake-utils, flower, rust-overlay, ... }:
    flake-utils.lib.eachDefaultSystem (system:
      let
        pkgs = import nixpkgs { inherit system; overlays = [ rust-overlay.overlays.default ]; };
        toolchain = pkgs.rust-bin.stable."1.100.1".minimal.override {
          extensions = [ "clippy" "rustfmt" ];
          targets = [ "wasm32-unknown-unknown" ];
        };
      in {
        devShells.default = pkgs.mkShell {
          FLOWER_SOURCE = flower.outPath;
          packages = with pkgs; [
            openssl pkg-config process-compose curl dig jq rsync bun nodejs go librsvg
            toolchain
          ];
        };
      } // pkgs.lib.optionalAttrs pkgs.stdenv.hostPlatform.isLinux {
        packages.oci = import ./nix/image.nix { inherit pkgs flower toolchain; };
      });
}
