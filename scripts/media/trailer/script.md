# nikothine trailer

48 seconds, 1920x1080, 30 fps, H.264 with AAC audio. There is no voiceover. The on-screen text carries the story and `captions.srt` repeats it.

| Time | Picture | Caption |
| --- | --- | --- |
| 0:00.0 to 0:05.0 | Scattered config paths from several agents drift around the headline. | Every agent keeps its own setup. |
| 0:05.0 to 0:09.0 | The paths gather at the centre and the nikothine logo forms. | nikothine. One home for every coding agent's setup. |
| 0:09.0 to 0:15.0 | Agent cards from Home appear, then give way to the table of skills per agent. | See what every agent has: skills, MCP servers and instructions. |
| 0:15.0 to 0:21.5 | A diff previews a repair. Apply repair is clicked, the result says Fixed, and the pointer moves to Undo. | Preview the fix. Undo it later. |
| 0:21.5 to 0:27.0 | In the install dialog, Select all adds four more agents and the button becomes Install in 5 agents. | Install a skill once for every agent. |
| 0:27.0 to 0:32.0 | The list of profiles. Choosing Frontend opens a preview that turns its skills on. | A profile for each kind of work. Turn a whole set of skills on or off together. |
| 0:32.0 to 0:37.5 | GitHub sync between this Mac and GitHub. After syncing, lines connect to three machines. | The same setup on every machine, synced through your own private GitHub repository. |
| 0:37.5 to 0:43.5 | Connected services, then a pending Linear call that is approved once. | Shared connectors: sign in once and approve risky calls with a gateway you host. Zapier MCP is an option without hosting. |
| 0:43.5 to 0:48.0 | End card with the logo, tagline, address and "Free and open source". | nikothine. One home for every coding agent's setup. Free and open source. nicolas-webdev.github.io/nikothine |

All app imagery comes from the real interface running on the demo home in `scripts/media/seed.cjs`. The config paths in the opening and the three machine labels in the sync scene are illustrations.

## Sound

`music.cjs` synthesizes the music and the transition sounds from scratch at 120 bpm. No samples or recordings are used. Clicks, chimes and whooshes follow the cues declared in `timeline.js`. The mix is normalised to -16 LUFS.

## Files

- `index.html`, `trailer.css`, `timeline.js`: the film. Open `index.html` in a browser to preview it. `seek(t)` draws any moment.
- `shots/`: captured states and the positions of elements in them, made by `scripts/media/extras.cjs`.
- `brand.js`: the logo outlines from `assets/brand`.
- `music.cjs`: the soundtrack.
- `render.cjs`: renders frames with Playwright and encodes with ffmpeg.

## Render

```bash
node scripts/media/trailer/render.cjs ~/nikothine-trailer.mp4   # full film, web copy and poster
node scripts/media/trailer/render.cjs --frames /tmp/frames 3,12,20    # stills and layout checks
node scripts/media/trailer/render.cjs ~/nikothine-trailer.mp4 --audio-only
```

The web copy goes to `assets/media/trailer-web.mp4` (720p, under 8 MB) and the poster to `assets/media/trailer-poster.jpg`. Pass `--no-web` to skip them.
