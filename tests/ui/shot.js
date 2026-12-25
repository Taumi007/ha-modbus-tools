// Clicks through the panel with the mock backend of index.html and takes
// screenshots. Serve the repository root first:
//   python3 -m http.server 8765 --bind 127.0.0.1
// then:  node tests/ui/shot.js [out-dir]   (Playwright, Chromium)
const { chromium, devices } = require("playwright");

const BASE = "http://127.0.0.1:8765/tests/ui/index.html";
const out = process.argv[2] ?? ".";

async function run(browser, name, options, query) {
  const page = await browser.newPage(options);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.stack));
  page.on("console", (m) => m.type() === "error" && !/ERR_|404/.test(m.text()) && errors.push(m.text()));
  const shot = (step) => page.screenshot({ path: `${out}/${name}-${step}.png` });
  await page.goto(BASE + query);
  await page.getByLabel("Bus").first().selectOption({ index: 1 });
  await page.getByLabel("Adresse").fill("98");
  await page.getByLabel("Anzahl").fill("230");
  await page.getByRole("button", { name: "Lesen", exact: true }).click();
  await page.locator('[data-a="200"]').click();
  await shot("explorer");
  if ((await page.locator(".otab.o2").innerText()).includes("48,5") === false) errors.push("float32 at 200 is not 48,5");
  await page.getByRole("button", { name: "Lesen", exact: true }).click();
  await page.getByRole("button", { name: "Liste" }).click();
  await shot("list");
  await page.getByRole("button", { name: "Wert suchen" }).click();
  await page.locator(".pane-bar input").fill("35,2");
  await page.locator(".grid-box .item").first().click();
  await shot("find");
  await page.getByRole("button", { name: "Mitlesen", exact: true }).click();
  await page.getByLabel("Bus").first().selectOption({ index: 1 });
  await shot("listen-off");
  await page.getByRole("button", { name: "Mitlesen starten" }).click();
  await page.locator('[data-a="103"]').click();
  await page.getByText("Von Integration angefragt").waitFor();
  await shot("listen");
  await page.getByRole("button", { name: "Anfragen", exact: true }).click();
  await shot("requests");
  await page.getByRole("button", { name: /Lesen 200/ }).click();
  if (!(await page.locator(".stitle").innerText()).includes("200–203")) errors.push("a request does not open its values");
  await page.getByRole("button", { name: "Scanner" }).click();
  await page.getByLabel("Bus").first().selectOption({ index: 1 });
  await page.getByRole("button", { name: "Erweitert" }).click();
  await page.getByRole("button", { name: "Scan starten" }).click();
  await page.getByText("Fertig").waitFor();
  await page.getByText("10 davon angefragt").waitFor();
  await shot("scan");
  await page.getByRole("button", { name: "Geräte-IDs" }).click();
  await page.getByRole("button", { name: "Scan starten" }).click();
  await page.getByText("Geräte-ID 7").waitFor();
  await shot("units");
  await page.getByRole("button", { name: "Busse" }).click();
  await shot("buses");
  await page.getByRole("button", { name: "Bus hinzufügen" }).click();
  await shot("dialog");
  const wide = await page.evaluate(() => [...panel.shadowRoot.querySelectorAll(".view, header")].some((e) => e.scrollWidth > e.clientWidth + 1));
  if (wide) errors.push("the view scrolls sideways");
  console.log(name, errors.length ? errors : "ok");
  await page.close();
  return errors.length;
}

(async () => {
  const browser = await chromium.launch();
  const failed = await Promise.all([
    run(browser, "desktop", { viewport: { width: 1400, height: 1000 } }, ""),
    run(browser, "dark", { viewport: { width: 1100, height: 850 } }, "?dark"),
    run(browser, "phone", { ...devices["iPhone 14"] }, "?narrow"),
  ]);
  await browser.close();
  process.exit(failed.some(Boolean) ? 1 : 0);
})();
