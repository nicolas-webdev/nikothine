// Run against the verify-nikothine disposable home with Playwright WebKit.
// No live settings or installed browser profiles are used.
const { webkit } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const home = process.env.NIKOTHINE_DEV_HOME;
assert(home && fs.existsSync(path.join(home,".codex/skills/verify-notes/SKILL.md")), "Use the verification fixture");
const base = "http://localhost:"+(process.env.NIKOTHINE_VERIFY_PORT ?? "5317")+"/";
const output = process.env.NIKOTHINE_SHOTS ?? path.join(__dirname, "../../../.ui-shots/layout");
fs.mkdirSync(output, { recursive: true });
const routes = ["", "setup", "project", "activity", "repair", "sync", "sync/github", "sync/machines", "compare", "machines",
  "profiles", "agents", "discover", "skills", "instructions", "mcp", "mcp/sets", "gateway", "library", "monitoring", "settings/tools", "settings"];
const untabbed = (route) => !route || route.startsWith("settings");

// Measures the sidebar and the tab bar. Returns what overflows.
function chrome() {
  const problems = [];
  const inside = (box, outer) => box.left>=outer.left-1 && box.right<=outer.right+1 && box.top>=outer.top-1 && box.bottom<=outer.bottom+1;
  const side = document.querySelector('nav[aria-label="Sidebar"]');
  const frame = side.getBoundingClientRect();
  if (side.scrollWidth>side.clientWidth+1 || side.scrollHeight>side.clientHeight+1) problems.push("sidebar overflows");
  for (const part of side.querySelectorAll("a, button, footer")) {
    if (!inside(part.getBoundingClientRect(), frame)) problems.push("outside sidebar: "+part.textContent);
    if (part.scrollWidth>part.clientWidth+1 && part.clientWidth) problems.push("clipped in sidebar: "+part.textContent);
  }
  const list = side.querySelector(".overflow-y-auto");
  if (list.scrollHeight>list.clientHeight+1) problems.push("sidebar list scrolls");
  if (list.querySelectorAll("a").length!==5) problems.push("sidebar needs five sections");
  const bar = document.querySelector("[data-section-tabs]");
  let used = 0, room = 0;
  if (bar) {
    const main = document.querySelector("main");
    const outer = bar.getBoundingClientRect();
    if (main.contains(bar) || outer.bottom>main.getBoundingClientRect().top+1) problems.push("tabs are not above main");
    const row = bar.firstElementChild;
    if (row.scrollWidth>row.clientWidth+1) problems.push("tabs overflow "+row.scrollWidth+">"+row.clientWidth);
    const tabs = [...bar.querySelectorAll("a")];
    const boxes = tabs.map(t => t.getBoundingClientRect());
    tabs.forEach((t,i) => {
      if (!inside(boxes[i], outer)) problems.push("outside tab bar: "+t.textContent);
      if (Math.abs(boxes[i].top-boxes[0].top)>1) problems.push("tabs wrap");
    });
    if (bar.querySelectorAll('[aria-current="page"]').length!==1) problems.push("no current tab");
    used = Math.round(boxes.at(-1).right-boxes[0].left);
    room = Math.round(outer.width);
  }
  return { problems, used, room, tabbed: !!bar, titles: document.querySelectorAll("main h1").length };
}

async function check() {
  const scan = await fetch(base+"cli/scan");
  assert.equal(fs.realpathSync(scan.headers.get("x-home")), fs.realpathSync(home));
  const browser = await webkit.launch();
  try {
    const errors = [];
    for (const [width,height,theme] of [[800,560,"dark"],[1120,740,"light"]]) {
      const page = await browser.newPage({viewport:{width,height}, reducedMotion:"reduce"});
      page.setDefaultTimeout(12000);
      page.on("pageerror", e => errors.push(e.message));
      await page.addInitScript(theme => {
        localStorage.setItem("theme",theme);
        localStorage.setItem("onboarding-dismissed","yes");
        localStorage.setItem("named-setups-v1",JSON.stringify([{
          at:1, name:"A very long setup name ".repeat(4), source:"This Mac", skills:[], servers:[], masters:[],
        }]));
      },theme);
      await page.route("**/cli/scan", async route => {
        await new Promise(resolve => setTimeout(resolve, 250));
        await route.continue();
      });
      await page.goto(base);
      const main = page.locator("main");
      await main.getByRole("navigation",{name:"Common tasks"}).waitFor();
      const dimensions = () => main.evaluate(e => [e.clientWidth,e.scrollWidth,e.getBoundingClientRect().x]);
      const [initial,,x] = await dimensions();
      for (const route of routes) {
        if (route) await page.goto(base+"#/"+route);
        await page.waitForFunction(() => document.querySelector("main h1") && !document.querySelector("main .skeleton-line"));
        await page.waitForTimeout(250);
        const [w,scroll,left] = await dimensions();
        const name = (route || "home").replace("/","-")+"-"+theme;
        await page.screenshot({path:path.join(output,name+".png")});
        if (scroll>w+1 || initial!==w || x!==left) errors.push(name+" moved or overflowed "+JSON.stringify({w,scroll,initial,left,x}));
        const nav = await page.evaluate(chrome);
        for (const problem of nav.problems) errors.push(name+": "+problem);
        if (nav.tabbed===untabbed(route)) errors.push(name+": unexpected tab bar state");
        if (nav.titles!==1) errors.push(name+": "+nav.titles+" titles");
        if (await page.locator("html").getAttribute("data-theme") !== theme) errors.push("theme "+name);
        console.log(name,w,scroll,"tabs "+nav.used+"/"+nav.room,(await main.locator("h1").first().innerText()).slice(0,42));
      }
      // The widest bar, with a two-digit count on GitHub.
      await page.goto(base+"#/sync");
      await page.locator("[data-section-tabs]").waitFor();
      await page.evaluate(() => {
        const badge = document.createElement("span");
        badge.className = "inline-flex h-5 shrink-0 items-center px-1.5 text-[11px] font-medium tabular-nums";
        badge.textContent = "88";
        document.querySelector('[data-section-tabs] a[href="#/sync/github"]').append(badge);
      });
      const wide = await page.evaluate(chrome);
      for (const problem of wide.problems) errors.push("sync with count "+theme+": "+problem);
      console.log("sync-with-count-"+theme,"tabs "+wide.used+"/"+wide.room);
      await page.unroute("**/cli/scan");
      await page.route("**/cli/scan", async route => {
        const response = await route.fetch();
        await route.fulfill({ response, json:{agents:[],skills:[],servers:[],copies:[],unsupported:[],problems:[]} });
      });
      await page.goto(base+"#/");
      await page.reload();
      await main.getByText("Set up your first agent").waitFor();
      assert.deepEqual(await dimensions(), [initial,initial,x]);
      await page.screenshot({path:path.join(output,"empty-"+theme+".png")});
      await page.goto(base+"#/settings");
      await main.locator("h1").first().waitFor();
      if (await main.getByText("No coding agent found").count()) errors.push("settings blocked without agents");
      await page.close();
    }
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
}
check().catch(error => {console.error(error);process.exitCode=1});
