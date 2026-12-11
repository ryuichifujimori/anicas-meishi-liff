const { chromium, devices } = require("playwright");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DIR = __dirname;
const OUT = path.join(DIR, "out");
fs.mkdirSync(OUT, { recursive: true });
const BASE = "http://127.0.0.1:3000";
const PHOTOS = [path.join(DIR, "p1.jpg"), path.join(DIR, "p2.jpg")];
const log = (...a) => console.log(...a);
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  log(ok ? "PASS" : "FAIL", name, detail);
};

async function setup(browser, mobile) {
  const ctx = await browser.newContext(
    mobile ? { ...devices["Pixel 7"] } : { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 },
  );
  const page = await ctx.newPage();
  page.on("pageerror", (e) => log("pageerror", e.message));
  const posted = { gas: null, edit: null };
  await page.route("http://127.0.0.1:4599/**", async (route) => {
    const req = route.request();
    const url = req.url();
    if (url.includes("/gas")) {
      posted.gas = JSON.parse(req.postData());
      return route.fulfill({ status: 200, body: "ok" });
    }
    if (url.includes("/upload-urls")) return route.fulfill({ status: 500, body: "no" });
    if (url.includes("/ops/api/meishi-edit/")) {
      if (req.method() === "POST") {
        posted.edit = JSON.parse(req.postData());
        return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(EDIT_BODY) });
    }
    if (url.includes("/photo/")) {
      const i = Number(url.split("/photo/")[1]);
      return route.fulfill({ status: 200, contentType: "image/jpeg", body: fs.readFileSync(PHOTOS[i]) });
    }
    return route.fulfill({ status: 404, body: "" });
  });
  return { ctx, page, posted, cdp: mobile ? await ctx.newCDPSession(page) : null };
}

const EDIT_BODY = {
  source: {
    version: 1,
    petCount: 2,
    pets: [
      { breed: "トイプードル", name: "ペコ" },
      { breed: "柴犬", name: "こたつ" },
    ],
    ig_handle: "peco_channel",
    ig_name: "ペコ★トイプードル",
    owner_name: "鈴木太郎",
    photos: [
      { file: "photo-1.jpg", width: 1200, height: 900 },
      { file: "photo-2.jpg", width: 900, height: 1200 },
    ],
    adjust: {
      front: { photos: [{ scale: 1, dx: 0, dy: 0 }, { scale: 1, dx: 0, dy: 0 }], pets: [{ dx: 0 }, { dx: 0 }], text: 1 },
    },
  },
  photos: ["http://127.0.0.1:4599/photo/0", "http://127.0.0.1:4599/photo/1"],
};

async function fillForm(page, count) {
  await page.goto(BASE);
  await page.getByRole("button", { name: `${count}匹` }).click();
  await page.getByRole("button", { name: "次へ" }).click();
  const breeds = ["トイプードル", "柴犬"];
  const names = ["ペコ", "こたつ"];
  for (let i = 0; i < count; i++) {
    await page.getByPlaceholder("例: トイプードル").nth(i).fill(breeds[i]);
    await page.getByPlaceholder("例: ペコ").nth(i).fill(names[i]);
  }
  await page.getByRole("button", { name: "次へ" }).click();
  await page.getByPlaceholder("peco_channel").fill("peco_channel");
  await page.getByPlaceholder("例: ペコ★トイプードル").fill("ペコ★トイプードル");
  await page.getByPlaceholder("例: 鈴木太郎").fill("鈴木太郎");
  await page.getByRole("button", { name: "次へ" }).click();
  const inputs = page.locator('input[type="file"]');
  for (let i = 0; i < count; i++) await inputs.nth(i).setInputFiles(PHOTOS[i]);
  await page.waitForFunction((n) => document.querySelectorAll("[data-handle]").length === n * 4, count);
  await page.waitForTimeout(600);
}

const host = (page) => page.locator("[data-handle]").first().locator("xpath=..");
const canvasHash = (page) =>
  page
    .evaluate(() => document.querySelector('canvas[aria-label="pet"]').toDataURL())
    .then((u) => crypto.createHash("md5").update(u).digest("hex").slice(0, 10));
const cursorOf = (page) => host(page).evaluate((el) => getComputedStyle(el).cursor);

async function handleCentre(page, part, corner) {
  const b = await page.locator(`[data-part="${part}"][data-handle="${corner}"]`).boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2, b };
}

async function shot(page, name) {
  const b = await host(page).locator("xpath=..").boundingBox();
  const pad = 10;
  const file = path.join(OUT, name);
  await page.screenshot({ path: file, clip: { x: b.x - pad, y: b.y - pad, width: b.width + pad * 2, height: b.height * 0.62 + pad } });
  return file;
}

async function mouseDrag(page, from, to, steps = 12) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up();
  await page.waitForTimeout(250);
}

async function touchDrag(cdp, from, to, steps = 12) {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from.x, y: from.y, id: 1 }] });
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, id: 1 }],
    });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

async function pinch(cdp, c, from, to, steps = 12) {
  const pts = (r) => [
    { x: c.x - r, y: c.y, id: 1 },
    { x: c.x + r, y: c.y, id: 2 },
  ];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pts(from)[0]] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pts(from) });
  for (let i = 1; i <= steps; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pts(from + ((to - from) * i) / steps) });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

async function submit(page, posted, kind, name) {
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: "次へ" }).click();
  const confirmShot = path.join(OUT, `${name}-confirm.png`);
  await page.waitForTimeout(500);
  await page.screenshot({ path: confirmShot, fullPage: true });
  check(`${name}: 確認画面に持ち手なし`, (await page.locator("[data-handle]").count()) === 0);
  await page.getByRole("button", { name: "送信する" }).click();
  await page.waitForFunction(() => !document.body.innerText.includes("送信中"), null, { timeout: 120000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(OUT, `${name}-done.png`), fullPage: true });
  check(`${name}: 完了画面に持ち手なし`, (await page.locator("[data-handle]").count()) === 0);
  const body = kind === "edit" ? posted.edit : posted.gas;
  const pdf = path.join(OUT, `${name}.pdf`);
  fs.writeFileSync(pdf, Buffer.from(body.print_base64.replace(/^data:[^,]*,/, ""), "base64"));
  const adjust = kind === "edit" ? body.source.adjust : body.adjust;
  log(name, "adjust", JSON.stringify(adjust.front.photos));
  return adjust.front.photos;
}

(async () => {
  const browser = await chromium.launch();

  // S1 desktop, 1 photo
  {
    const { page, posted, ctx } = await setup(browser, false);
    await fillForm(page, 1);
    check("PC1枚: 持ち手4つ", (await page.locator("[data-handle]").count()) === 4);
    check("PC1枚: 点線の枠が写真に無い", (await page.locator("[data-movable]").count()) === 1, "残るのはペットの列1つ");
    await shot(page, "pc-1-open.png");
    const canvas = await page.locator('canvas[aria-label="pet"]').boundingBox();
    await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height * 0.4);
    const c1 = await cursorOf(page);
    await page.mouse.down();
    const c2 = await cursorOf(page);
    await page.mouse.up();
    await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height * 0.41);
    const c3 = await cursorOf(page);
    check("PC1枚: 写真の上で手のひら", c1 === "grab", c1);
    check("PC1枚: ドラッグ中はつかんだ手", c2 === "grabbing", c2);
    check("PC1枚: 離すと手のひらに戻る", c3 === "grab", c3);
    const br = await handleCentre(page, "photo0", "br");
    await page.mouse.move(br.x, br.y);
    check("PC1枚: 持ち手の上で斜めの矢印", (await cursorOf(page)) === "nwse-resize", await cursorOf(page));
    const before = await canvasHash(page);
    await mouseDrag(page, br, { x: br.x + 50, y: br.y + 50 });
    const after = await canvasHash(page);
    check("PC1枚: 持ち手で写真が変わる", before !== after);
    await page.mouse.move(5, 5);
    await shot(page, "pc-1-grown.png");
    const photos = await submit(page, posted, "gas", "pc-1");
    check("PC1枚: 拡大して送った値", photos[0].scale > 1.1, JSON.stringify(photos[0]));
    await ctx.close();
  }

  // S2 desktop, 2 photos: grow the second photo only
  {
    const { page, posted, ctx } = await setup(browser, false);
    await fillForm(page, 2);
    check("PC2枚: 持ち手8つ", (await page.locator("[data-handle]").count()) === 8);
    await shot(page, "pc-2-open.png");
    const tl = await handleCentre(page, "photo1", "tl");
    await mouseDrag(page, tl, { x: tl.x - 40, y: tl.y - 40 });
    await page.mouse.move(5, 5);
    await shot(page, "pc-2-grown.png");
    const photos = await submit(page, posted, "gas", "pc-2");
    check("PC2枚: 2枚目だけ大きく", photos[1].scale > 1.1 && (!photos[0] || photos[0].scale === 1), JSON.stringify(photos));
    await ctx.close();
  }

  // S3 mobile, 1 photo
  {
    const { page, posted, ctx, cdp } = await setup(browser, true);
    await fillForm(page, 1);
    check("スマホ1枚: 持ち手4つ", (await page.locator("[data-handle]").count()) === 4);
    await shot(page, "sp-1-open.png");
    const br = await handleCentre(page, "photo0", "br");
    // A finger lands off-centre, not on the 12px square itself.
    const from = { x: br.x - 14, y: br.y + 12 };
    const before = await canvasHash(page);
    await touchDrag(cdp, from, { x: from.x + 40, y: from.y + 40 });
    await page.waitForTimeout(300);
    check("スマホ1枚: 指で持ち手を引くと変わる", before !== (await canvasHash(page)));
    await shot(page, "sp-1-grown.png");
    const photos = await submit(page, posted, "gas", "sp-1");
    check("スマホ1枚: 拡大して送った値", photos[0].scale > 1.1, JSON.stringify(photos[0]));
    await ctx.close();
  }

  // S4 mobile, 2 photos: the corner between them goes to the right picture
  {
    const { page, posted, ctx, cdp } = await setup(browser, true);
    await fillForm(page, 2);
    await shot(page, "sp-2-open.png");
    const tr = await handleCentre(page, "photo0", "tr");
    await touchDrag(cdp, tr, { x: tr.x + 30, y: tr.y - 30 });
    await page.waitForTimeout(300);
    await shot(page, "sp-2-grown.png");
    const photos = await submit(page, posted, "gas", "sp-2");
    check("スマホ2枚: 1枚目だけ大きく", photos[0].scale > 1.1 && (!photos[1] || photos[1].scale === 1), JSON.stringify(photos));
    await ctx.close();
  }

  // S5 desktop: wheel, ctrl+wheel, drag still work; shrinking stops at the slot
  {
    const { page, posted, ctx } = await setup(browser, false);
    await fillForm(page, 1);
    const canvas = await page.locator('canvas[aria-label="pet"]').boundingBox();
    const mid = { x: canvas.x + canvas.width / 2, y: canvas.y + canvas.height * 0.4 };
    let h = await canvasHash(page);
    await page.mouse.move(mid.x, mid.y);
    await page.mouse.wheel(0, -200);
    await page.waitForTimeout(200);
    let n = await canvasHash(page);
    check("PC: ホイールで拡大", h !== n);
    h = n;
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -20);
    await page.keyboard.up("Control");
    await page.waitForTimeout(200);
    n = await canvasHash(page);
    check("PC: トラックパッド2本指（Ctrl+ホイール）で拡大", h !== n);
    h = n;
    await mouseDrag(page, mid, { x: mid.x + 30, y: mid.y + 20 });
    n = await canvasHash(page);
    check("PC: ドラッグで移動", h !== n);
    const br = await handleCentre(page, "photo0", "br");
    await mouseDrag(page, br, { x: br.x - 250, y: br.y - 400 }, 20);
    const photos = await submit(page, posted, "gas", "pc-shrink");
    const p = photos[0];
    check("PC: 内へ引き切っても枠より小さくならない", p.scale === 1, JSON.stringify(p));
    await ctx.close();
  }

  // S6 mobile: pinch and one-finger drag still work
  {
    const { page, ctx, cdp } = await setup(browser, true);
    await fillForm(page, 1);
    const canvas = await page.locator('canvas[aria-label="pet"]').boundingBox();
    const mid = { x: canvas.x + canvas.width / 2, y: canvas.y + canvas.height * 0.4 };
    let h = await canvasHash(page);
    await pinch(cdp, mid, 30, 80);
    await page.waitForTimeout(300);
    let n = await canvasHash(page);
    check("スマホ: 2本指で拡大", h !== n);
    h = n;
    await touchDrag(cdp, mid, { x: mid.x + 30, y: mid.y + 20 });
    await page.waitForTimeout(300);
    n = await canvasHash(page);
    check("スマホ: 指1本で移動", h !== n);
    await ctx.close();
  }

  // S7 ?edit=, PC and phone
  for (const mobile of [false, true]) {
    const tag = mobile ? "sp" : "pc";
    const { page, posted, ctx, cdp } = await setup(browser, mobile);
    await page.goto(`${BASE}/?edit=tok123`);
    await page.waitForFunction(() => document.querySelectorAll("[data-handle]").length === 8, null, { timeout: 20000 });
    await page.waitForTimeout(800);
    check(`${tag} ?edit=: 持ち手8つ`, true);
    await shot(page, `${tag}-edit-open.png`);
    const canvas = await page.locator('canvas[aria-label="pet"]').boundingBox();
    if (!mobile) {
      await page.mouse.move(canvas.x + canvas.width * 0.25, canvas.y + canvas.height * 0.4);
      check(`${tag} ?edit=: 写真の上で手のひら`, (await cursorOf(page)) === "grab");
    }
    const br = await handleCentre(page, "photo1", "br");
    const to = { x: br.x + 40, y: br.y + 40 };
    if (mobile) await touchDrag(cdp, br, to);
    else await mouseDrag(page, br, to);
    await page.waitForTimeout(300);
    if (!mobile) await page.mouse.move(5, 5);
    await shot(page, `${tag}-edit-grown.png`);
    const photos = await submit(page, posted, "edit", `${tag}-edit`);
    check(`${tag} ?edit=: 2枚目だけ大きく`, photos[1].scale > 1.1 && photos[0].scale === 1, JSON.stringify(photos));
    await ctx.close();
  }

  await browser.close();
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 1));
  log(results.filter((r) => !r.ok).length, "failures");
})();
