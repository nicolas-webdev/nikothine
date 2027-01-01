# Media scripts

These scripts produce the brand kit, screenshots, social cards and trailer.

Requirements: Node 24+, Playwright (on `NODE_PATH` or installed), ImageMagick (`magick`), ffmpeg, `sqlite3`, and `pnpm install` in the repository. Capture needs a built CLI.

```bash
cargo build --release -p nikothine-cli
node scripts/media/brand.cjs      # assets/brand
node scripts/media/capture.cjs    # assets/screenshots, or name single shots: capture.cjs home mcp
node scripts/media/capture.cjs --lang=ja   # assets/screenshots/ja
node scripts/media/social.cjs     # assets/social
node scripts/media/extras.cjs     # scripts/media/trailer/shots
node scripts/media/trailer/render.cjs out.mp4   # full trailer, assets/media/trailer-web.mp4 and poster
```

For translated screenshots, pass `--lang=<code>`. The capture checks the page language before writing images. Put localized sample profile names, skill descriptions and example rules in `locales/<code>.cjs` and register them in `seed.cjs`. The example files are created in that language so screenshots use real app behavior.

The trailer's script, captions and render options are in `trailer/script.md`.

## Demo data

`seed.cjs` builds a made-up home with five agents, about thirty skills, MCP servers, instructions, usage logs, profiles and history. Agents and GitHub are stand-ins, so nothing touches your own setup or account. `skills.cjs` holds the skills.

`harness.cjs` serves the app over that home, shows paths as `/Users/maya`, and supplies fixed machine readings and a connected gateway. `gateway-serve.mjs` runs the real gateway dashboard, set up as a self-hosted gateway, with the demo connectors in `gateway-demo.mjs`. A stand-in authorization server completes their sign-in, so nothing leaves your machine.

The `discover` shot browses the demo repository `maya-builds-demo/team-skills` rather than the start page.

The demo GitHub owner `maya-builds-demo` did not exist when these were made. Check again before publishing new captures.

## Environment

| Variable | Default |
| --- | --- |
| `NIKOTHINE_MEDIA_CLI` | `target/release/nikothine` |
| `NIKOTHINE_MEDIA_STATE` | `nikothine-media` in the temp folder |
| `NIKOTHINE_MEDIA_APP` | this checkout |
| `NIKOTHINE_MEDIA_PORT` | `5440` |
| `NIKOTHINE_MEDIA_GW_PORT` | `4540` |
