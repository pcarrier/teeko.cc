.PHONY: deploy
deploy: icons
	./bin/deploy

LIGHT_ICONS := $(addprefix ui/public/icon-,192x192.png 256x256.png 512x512.png)
DARK_ICONS := $(addprefix ui/public/icon-dark-,192x192.png 512x512.png)

$(LIGHT_ICONS): ui/public/icon-%.png: ui/public/icon.svg
	rsvg-convert --height $(firstword $(subst x, ,$*)) --output $@ $<

$(DARK_ICONS): ui/public/icon-dark-%.png: ui/public/icon-dark.svg
	rsvg-convert --height $(firstword $(subst x, ,$*)) --output $@ $<

.PHONY: icons
icons: $(LIGHT_ICONS) $(DARK_ICONS)

.PHONY: build-ui
build-ui: icons
	cd ui && bun install --frozen-lockfile && bun run build

.PHONY: dev
dev:
	process-compose up
