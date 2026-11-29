.PHONY: deploy
deploy: icons
	./bin/deploy

ui/public/icon-512x512.png: ui/public/icon.svg
	rsvg-convert --height 512 --output ui/public/icon-512x512.png ui/public/icon.svg

ui/public/icon-256x256.png: ui/public/icon.svg
	rsvg-convert --height 256 --output ui/public/icon-256x256.png ui/public/icon.svg

ui/public/icon-192x192.png: ui/public/icon.svg
	rsvg-convert --height 192 --output ui/public/icon-192x192.png ui/public/icon.svg

.PHONY: icons
icons: ui/public/icon-512x512.png ui/public/icon-256x256.png ui/public/icon-192x192.png

.PHONY: build-ui
build-ui: icons
	cd ui && bun install --frozen-lockfile && bun run build

.PHONY: dev
dev:
	process-compose up
