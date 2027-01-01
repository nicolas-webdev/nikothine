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

// Measures navigation and the actions beside the page heading.
function chrome() {
  const problems = [];
  const inside = (box, outer) => box.left>=outer.left-1 && box.right<=outer.right+1 && box.top>=outer.top-1 && box.bottom<=outer.bottom+1;
  const side = document.querySelector('nav[data-sidebar]');
  const frame = side.getBoundingClientRect();
  if (side.scrollWidth>side.clientWidth+1 || side.scrollHeight>side.clientHeight+1) problems.push("sidebar overflows");
  for (const part of side.querySelectorAll("a, button, footer")) {
    if (!inside(part.getBoundingClientRect(), frame)) problems.push("outside sidebar: "+part.textContent);
    if (part.scrollWidth>part.clientWidth+1 && part.clientWidth) problems.push("clipped in sidebar: "+part.textContent);
  }
  for (const gauge of side.querySelectorAll("[data-gauges] > span")) {
    if (!inside(gauge.getBoundingClientRect(), gauge.parentElement.getBoundingClientRect())) problems.push("reading outside sidebar footer");
    if (gauge.scrollWidth>gauge.clientWidth+1) problems.push("clipped reading: "+gauge.textContent);
    const label = gauge.firstElementChild;
    if (label && label.getBoundingClientRect().height > 22) problems.push("wrapped reading: "+label.textContent);
  }
  const list = side.querySelector(".overflow-y-auto");
  if (list.scrollHeight>list.clientHeight+1) problems.push("sidebar list scrolls");
  if (list.querySelectorAll("a").length!==5) problems.push("sidebar needs five sections");
  const bar = document.querySelector("[data-section-tabs]");
  for (const action of document.querySelectorAll("main header button, main header select, main header a")) {
    const box = action.getBoundingClientRect();
    if (box.width && (box.left < -1 || box.right > innerWidth + 1)) problems.push("outside window: "+action.textContent);
  }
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

// WebKit can send keyCode 229 even when the final composition event has fired.
async function checkComposition(page) {
  const key = (field, init) => field.evaluate((el, options) =>
    el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...options })), init);
  for (const route of ["skills?view=list", "mcp", "discover", "repair"]) {
    await page.goto(base+"#/"+route);
    await page.waitForFunction(route => location.hash === "#/"+route && !document.querySelector("main .skeleton-line"), route);
    const field = page.locator("main input[type=search], main input[placeholder]").first();
    await field.fill("変換中");
    for (const flags of [{ isComposing: true, keyCode: 27 }, { keyCode: 229 }]) {
      await key(field, { key: "Escape", ...flags });
      assert.equal(await field.inputValue(), "変換中", route);
    }
    await key(field, { key: "Escape", keyCode: 27 });
    assert.equal(await field.inputValue(), "", route);
  }
  let saves = 0;
  const save = "**/cli/rpc/profiles_save";
  await page.route(save, route => {
    saves++;
    return route.fulfill({status:409,body:"unexpected save"});
  });
  await page.goto(base+"#/profiles/new?from=current");
  const name = page.locator("#profile-name");
  await name.fill("新しい構成");
  await key(name, { key: "Enter", keyCode: 229 });
  await page.waitForLoadState("networkidle");
  assert.equal(await page.locator("dialog[open]").count(), 0);
  assert.equal(saves, 0);
  await page.unroute(save);
}

async function checkInspector(page, japanese, width, variant) {
  const name = japanese ? "マシンの詳細" : "Machine inspector";
  await page.getByRole("button", {name:japanese ? "マシンの詳細を表示" : "Show machine inspector", pressed:false}).click();
  const inspector = page.getByRole(width === 800 ? "dialog" : "complementary", {name});
  await inspector.waitFor();
  if (width === 800) {
    // The overlay scrollbar must not cover the close button on short windows.
    const close = inspector.getByRole("button", {name:japanese ? "マシンの詳細を閉じる" : "Close inspector"});
    const box = await close.boundingBox();
    await inspector.getByRole("link").last().scrollIntoViewIfNeeded();
    assert.deepEqual(await close.boundingBox(), box, "Inspector controls moved while scrolling");
    await page.screenshot({path:path.join(output,"inspector-"+variant+".png")});
    await page.mouse.click(box.x+box.width/2, box.y+box.height/2);
  } else {
    await page.screenshot({path:path.join(output,"inspector-"+variant+".png")});
    await page.getByRole("button", {name:japanese ? "マシンの詳細を隠す" : "Hide machine inspector", pressed:true}).click();
  }
  await inspector.waitFor({state:"hidden"});
}

async function check() {
  const scan = await fetch(base+"cli/scan");
  assert.equal(fs.realpathSync(scan.headers.get("x-home")), fs.realpathSync(home));
  const browser = await webkit.launch();
  try {
    const errors = [];
    for (const locale of ["en-US", "ja-JP"]) {
      const japanese = locale === "ja-JP";
      for (const [width,height,theme] of [[800,560,"light"],[800,560,"dark"],[1120,740,"light"],[1120,740,"dark"]]) {
        const variant = [locale,width,theme].join("-");
        const page = await browser.newPage({locale, viewport:{width,height}, reducedMotion:"reduce"});
        page.setDefaultTimeout(12000);
        page.on("pageerror", e => errors.push(variant+" "+page.url().split("#").pop()+" "+e.message));
        await page.addInitScript(theme => {
          localStorage.setItem("theme",theme);
          localStorage.setItem("onboarding-dismissed","yes");
          localStorage.setItem("named-setups-v1",JSON.stringify([{
            at:1, name:"A very long setup name ".repeat(4), source:"This Mac", skills:[], servers:[], masters:[],
          }]));
        },theme);
        await page.route("**/cli/status", route => route.fulfill({json:{resources:{
          cpu:100, hostname:"demo", memory:{total:16e9,used:16e9}, disk:{total:512e9,used:512e9},
        }}}));
        // A saved profile adds a third action and a joined drop-down to the
        // heading. Cover this state as well as the empty profile list.
        if (theme === "dark") await page.route("**/cli/rpc/profiles_list", route => route.fulfill({
          json: [{ id: "profile-1", name: "Documentation", about: "", skills: ["verify-notes"] }],
        }));
        await page.route("**/cli/scan", async route => {
          await new Promise(resolve => setTimeout(resolve, 250));
          await route.continue();
        });
        await page.goto(base);
        const main = page.locator("main");
        await main.getByRole("navigation",{name:japanese ? "よく使う操作" : "Common tasks"}).waitFor();
        assert.equal(await page.locator("html").getAttribute("lang"), locale.split("-")[0]);
        await checkInspector(page, japanese, width, variant);
        const dimensions = () => main.evaluate(e => [e.clientWidth,e.scrollWidth,e.getBoundingClientRect().x]);
        const [initial,,x] = await dimensions();
        for (const route of routes) {
          if (route) await page.goto(base+"#/"+route);
          await page.waitForFunction(() => document.querySelector("main h1") && !document.querySelector("main .skeleton-line"));
          await page.waitForTimeout(250);
          await main.locator("h1").first().waitFor();
          if (route === "profiles" && theme === "dark") await main.getByText("Documentation", {exact:true}).first().waitFor();
          const [w,scroll,left] = await dimensions();
          const name = (route || "home").replace("/","-")+"-"+variant;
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
        for (const problem of wide.problems) errors.push("sync with count "+variant+": "+problem);
        console.log("sync-with-count-"+variant,"tabs "+wide.used+"/"+wide.room);
        // Changing the display language must keep the theme and route, including
        // when the system language differs from the explicit choice.
        if (width === 800 && theme === "dark") {
          if (japanese) await checkComposition(page);
          await page.goto(base+"#/settings/appearance");
          await page.waitForLoadState("networkidle");
          for (const code of [japanese ? "en" : "ja", "system"]) {
            const expected = code === "system" ? locale.split("-")[0] : code;
            await page.waitForLoadState("networkidle");
            await page.locator("#language").selectOption(code);
            await page.waitForFunction(([code,expected]) =>
              document.documentElement.lang === expected && document.querySelector("#language")?.value === code, [code,expected]);
            assert.equal(await page.evaluate(() => location.hash), "#/settings/appearance");
            assert.equal(await page.evaluate(() => localStorage.getItem("language")), code === "system" ? null : code);
            assert.equal(await page.locator("html").getAttribute("data-theme"),theme);
          }
        }
        await page.unroute("**/cli/scan");
        await page.route("**/cli/scan", async route => {
          const response = await route.fetch();
          await route.fulfill({ response, json:{agents:[],skills:[],servers:[],copies:[],unsupported:[],problems:[]} });
        });
        await page.waitForLoadState("networkidle");
        await page.goto(base+"#/");
        await page.reload();
        await main.getByText(japanese ? "エージェントをセットアップ" : "Set up your first agent").waitFor();
        assert.deepEqual(await dimensions(), [initial,initial,x]);
        await page.screenshot({path:path.join(output,"empty-"+variant+".png")});
        await page.goto(base+"#/settings");
        await main.locator("#language").waitFor();
        const heading = main.locator("h1");
        assert.equal(await heading.count(),1);
        assert.equal(await heading.innerText(),japanese ? "設定" : "Settings");
        assert.equal(await main.locator("#language").isEnabled(),true);
        await page.close();
      }
    }
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
}
check().catch(error => {console.error(error);process.exitCode=1});
