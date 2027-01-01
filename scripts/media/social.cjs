// Renders assets/social/og.png and github.png. Usage: node scripts/media/social.cjs
const { composer, hero } = require("./compose.cjs");

(async () => {
  const c = await composer();
  const badge = "Free and open source";
  await c.render(hero(1200, 630, { badge }), "assets/social/og.png", 1200, 630, { limit: 600_000 });
  // GitHub crops the edges of social previews, so keep a wider margin.
  await c.render(hero(1280, 640, { badge, sub: "One home for every coding agent's setup" }), "assets/social/github.png", 1280, 640, { safe: 40, limit: 600_000 });
  await c.close();
})();
