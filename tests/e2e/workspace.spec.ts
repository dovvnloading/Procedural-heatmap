import {
  test as base,
  expect,
  type Page,
  type TestInfo,
  type Locator,
} from "@playwright/test";
import { readFile } from "node:fs/promises";
import { inflateSync } from "node:zlib";

// Every scenario fails on uncaught exceptions, failed worker scripts, or shader errors.
const test = base.extend<{ runtimeErrors: string[] }>({
  runtimeErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
      });
      await use(errors);
      expect(errors, "Browser console and uncaught errors").toEqual([]);
    },
    { auto: true },
  ],
});

const fieldCanvas = (page: Page) => page.locator(".field-viewport canvas");

async function waitForField(page: Page) {
  await expect(fieldCanvas(page)).toBeVisible();
  await expect(page.locator(".field-viewport")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await expect(page.locator(".field-loading")).toHaveCount(0);
  await expect(page.locator(".field-error")).toHaveCount(0);
}

async function openWorkspace(page: Page) {
  await page.goto("/");
  await waitForField(page);
  await expect(page.getByRole("button", { name: /^Export/ })).toBeEnabled();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

async function noPageOverflow(page: Page) {
  const dimensions = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    height: document.documentElement.scrollHeight,
    viewportWidth: innerWidth,
    viewportHeight: innerHeight,
  }));
  expect(dimensions.width, JSON.stringify(dimensions)).toBeLessThanOrEqual(
    dimensions.viewportWidth + 1,
  );
  expect(dimensions.height, JSON.stringify(dimensions)).toBeLessThanOrEqual(
    dimensions.viewportHeight + 1,
  );
}

async function screenshot(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(name);
  await page.screenshot({ path, fullPage: true, animations: "disabled" });
  await info.attach(name, { path, contentType: "image/png" });
}

async function saveProject(page: Page, info: TestInfo, filename: string) {
  await page.getByRole("button", { name: "Project menu", exact: true }).click();
  const downloadPromise = page.waitForEvent("download");
  await page
    .locator(".project-menu")
    .getByRole("button", { name: /^Save project/ })
    .click();
  const download = await downloadPromise;
  const path = info.outputPath(filename);
  await download.saveAs(path);
  expect(await download.failure()).toBeNull();
  return readFile(path);
}

async function expectColoredSurface(page: Page, canvas: Locator) {
  await expect(canvas).toBeVisible();
  await expect(page.locator(".surface-error")).toHaveCount(0);
  await expect(page.locator(".surface-viewport")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  // Inspect a compositor screenshot: WebGL drawing buffers may be discarded
  // after presentation, so reading the original canvas would give false blanks.
  await expect
    .poll(
      async () => {
        const pixels = (await canvas.screenshot()).toString("base64");
        return page.evaluate(async (encoded) => {
          const blob = await (
            await fetch(`data:image/png;base64,${encoded}`)
          ).blob();
          const bitmap = await createImageBitmap(blob);
          const sample = document.createElement("canvas");
          sample.width = sample.height = 32;
          const ctx = sample.getContext("2d")!;
          ctx.drawImage(bitmap, 0, 0, 32, 32);
          bitmap.close();
          const data = ctx.getImageData(0, 0, 32, 32).data;
          let colored = 0;
          for (let i = 0; i < data.length; i += 4) {
            if (
              Math.max(data[i], data[i + 1], data[i + 2]) -
                Math.min(data[i], data[i + 1], data[i + 2]) >
              30
            )
              colored++;
          }
          return colored;
        }, pixels);
      },
      { message: "3D geometry must produce visible palette-colored pixels" },
    )
    .toBeGreaterThan(20);
}

test("desktop field loads with usable controls and a rendered result", async ({
  page,
}, info) => {
  await openWorkspace(page);
  await expect(page.getByRole("tab", { name: "2D field" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(
    page.getByRole("textbox", { name: "Project name", exact: true }),
  ).toHaveValue("Terrain");
  const distinct = await fieldCanvas(page).evaluate((canvas) => {
    const c = canvas as HTMLCanvasElement;
    const values = c
      .getContext("2d")!
      .getImageData(0, 0, c.width, c.height).data;
    const colors = new Set<number>();
    for (let i = 0; i < values.length; i += 256)
      colors.add((values[i] << 16) | (values[i + 1] << 8) | values[i + 2]);
    return colors.size;
  });
  expect(distinct).toBeGreaterThan(32);
  await noPageOverflow(page);
  await screenshot(page, info, "desktop-workspace.png");
});

test("integer and fractional controls normalize typed values and support undo", async ({
  page,
}) => {
  await openWorkspace(page);
  const octaves = page.getByRole("spinbutton", {
    name: "Detail octaves value",
    exact: true,
  });
  const previous = await octaves.inputValue();
  await octaves.fill("3.7");
  await octaves.press("Enter");
  await expect(octaves).toHaveValue("4");
  await expect(
    page.getByRole("slider", { name: "Detail octaves", exact: true }),
  ).toHaveValue("4");
  await page.getByRole("button", { name: /^Undo / }).click();
  await expect(octaves).toHaveValue(previous);
  await page.getByRole("button", { name: /^Redo / }).click();
  await expect(octaves).toHaveValue("4");
  const frequency = page.getByRole("spinbutton", {
    name: "Frequency value",
    exact: true,
  });
  await frequency.fill("4.26");
  await frequency.press("Enter");
  await expect(frequency).toHaveValue("4.3");
  await expect(
    page.getByRole("slider", { name: "Frequency", exact: true }),
  ).toHaveValue("4.3");
  await waitForField(page);
});

test("sources can be placed, moved, and deleted entirely by keyboard", async ({
  page,
}) => {
  await openWorkspace(page);
  await page.getByRole("button", { name: "Proximity", exact: true }).click();
  await waitForField(page);
  await page
    .getByRole("button", { name: "Add influence (B)", exact: true })
    .click();
  const canvas = fieldCanvas(page);
  await canvas.focus();
  await canvas.press("ArrowRight");
  await canvas.press("Enter");
  const sources = page.locator(".source-point");
  await expect(sources).toHaveCount(4);
  const source = sources.last();
  await expect(source).toHaveAttribute("aria-pressed", "true");
  const x = page.getByRole("spinbutton", { name: "Influence x", exact: true });
  const before = Number(await x.inputValue());
  await source.focus();
  await source.press("ArrowRight");
  await expect
    .poll(async () => Number(await x.inputValue()))
    .toBeGreaterThan(before);
  await source.press("Delete");
  await expect(sources).toHaveCount(3);
  await page.getByRole("button", { name: /^Undo / }).click();
  await expect(sources).toHaveCount(4);
  await waitForField(page);
});

test("a superseded mesh example cannot overwrite a newer example", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const queued: Array<() => void> = [];
    const state = {
      queued: 0,
      delivered: 0,
      release: () => {
        for (const deliver of queued.splice(0)) {
          deliver();
          state.delivered++;
        }
      },
    };
    (window as typeof window & { qaMeshGate: typeof state }).qaMeshGate = state;
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      private gate: boolean;
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.gate = String(url).includes("signals.worker");
      }
      set onmessage(
        listener: ((this: Worker, event: MessageEvent) => unknown) | null,
      ) {
        super.onmessage =
          this.gate && listener
            ? (event) => {
                queued.push(() => listener.call(this, event));
                state.queued++;
              }
            : listener;
      }
      get onmessage() {
        return super.onmessage;
      }
    };
  });
  await openWorkspace(page);
  await page.getByRole("button", { name: "Curvature", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as typeof window & { qaMeshGate: { queued: number } })
            .qaMeshGate.queued,
      ),
    )
    .toBe(1);
  await page.getByRole("button", { name: "Proximity", exact: true }).click();
  await page.evaluate(() =>
    (
      window as typeof window & { qaMeshGate: { release: () => void } }
    ).qaMeshGate.release(),
  );
  await waitForField(page);
  await expect(
    page.getByRole("textbox", { name: "Project name", exact: true }),
  ).toHaveValue("Proximity");
  await expect(page.getByRole("tab", { name: "2D field" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.locator(".source-point")).toHaveCount(3);
});

test("3D and comparison views render geometry and remain interactive", async ({
  page,
}, info) => {
  await openWorkspace(page);
  await page.getByRole("tab", { name: "3D surface" }).click();
  const surface = page.locator(".surface-viewport canvas");
  await expectColoredSurface(page, surface);
  await surface.focus();
  await surface.press("Shift+ArrowRight");
  await surface.press("+");
  await surface.press("0");
  await expectColoredSurface(page, surface);
  await page.getByRole("tab", { name: "Compare" }).click();
  await waitForField(page);
  await expectColoredSurface(page, surface);
  await noPageOverflow(page);
  await screenshot(page, info, "desktop-compare.png");
});

test("16-bit PNG downloads real scalar data and project downloads round-trip", async ({
  page,
}, info) => {
  await openWorkspace(page);
  await page.getByRole("button", { name: "Proximity", exact: true }).click();
  await waitForField(page);
  const name = page.getByRole("textbox", { name: "Project name", exact: true });
  await name.fill("QA round trip");
  await name.press("Tab");
  const projectBytes = await saveProject(page, info, "roundtrip.heatmap.json");
  const project = JSON.parse(projectBytes.toString("utf8"));
  expect(project.name).toBe("QA round trip");
  expect(project.layers[0].points).toHaveLength(3);
  await page.getByRole("button", { name: /^Export/ }).click();
  const dialog = page.getByRole("dialog", {
    name: "Export field",
    exact: true,
  });
  await dialog.getByRole("button", { name: /^16-bit heightmap/ }).click();
  await dialog
    .getByRole("combobox", { name: "Export resolution", exact: true })
    .selectOption("256");
  const downloadPromise = page.waitForEvent("download");
  await dialog
    .getByRole("button", { name: "Generate & download", exact: true })
    .click();
  const download = await downloadPromise;
  const path = info.outputPath("heightmap-16bit.png");
  await download.saveAs(path);
  expect(await download.failure()).toBeNull();
  const png = await readFile(path);
  expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  expect([
    png.readUInt32BE(16),
    png.readUInt32BE(20),
    png[24],
    png[25],
  ]).toEqual([256, 256, 16, 0]);
  const chunks: Buffer[] = [];
  for (let offset = 8; offset + 12 <= png.length;) {
    const size = png.readUInt32BE(offset);
    if (png.toString("ascii", offset + 4, offset + 8) === "IDAT")
      chunks.push(png.subarray(offset + 8, offset + 8 + size));
    offset += size + 12;
  }
  const samples = inflateSync(Buffer.concat(chunks));
  expect(samples.length).toBe((256 * 2 + 1) * 256);
  const values = new Set<number>();
  for (let x = 0; x < 256; x++) values.add(samples.readUInt16BE(1 + x * 2));
  expect(values.size).toBeGreaterThan(16);
  await dialog
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
  await page.getByRole("button", { name: "Cellular", exact: true }).click();
  await expect(name).toHaveValue("Cellular");
  await page
    .locator('input[type="file"]')
    .setInputFiles({
      name: "roundtrip.heatmap.json",
      mimeType: "application/json",
      buffer: projectBytes,
    });
  await expect(name).toHaveValue("QA round trip");
  await waitForField(page);
  const restored = JSON.parse(
    (await saveProject(page, info, "restored.heatmap.json")).toString("utf8"),
  );
  for (const key of [
    "name",
    "layers",
    "settings",
    "appearance",
    "projection",
    "heightScale",
  ])
    expect(restored[key], key).toEqual(project[key]);
});

for (const viewport of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
]) {
  test.describe(`mobile ${viewport.width}×${viewport.height}`, () => {
    test.use({
      viewport,
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 1,
    });

    test("keeps a useful canvas, working panels, and project renaming", async ({
      page,
    }, info) => {
      await openWorkspace(page);
      const bounds = await fieldCanvas(page).boundingBox();
      expect(bounds).not.toBeNull();
      expect(Math.min(bounds!.width, bounds!.height)).toBeGreaterThanOrEqual(
        150,
      );
      await noPageOverflow(page);
      await screenshot(
        page,
        info,
        `mobile-${viewport.width}x${viewport.height}.png`,
      );
      const panels = page.getByRole("navigation", { name: "Workspace panels" });
      await panels.getByRole("button", { name: "Inputs", exact: true }).click();
      await expect(
        page.getByRole("complementary", { name: "Inputs and examples" }),
      ).toBeVisible();
      await noPageOverflow(page);
      await panels
        .getByRole("button", { name: "Controls", exact: true })
        .click();
      await expect(
        page.getByRole("complementary", { name: "Layers and controls" }),
      ).toBeVisible();
      await noPageOverflow(page);
      await panels.getByRole("button", { name: "Canvas", exact: true }).click();
      await page
        .getByRole("button", { name: "Project menu", exact: true })
        .click();
      const rename = page.getByRole("textbox", {
        name: "Rename project",
        exact: true,
      });
      await expect(rename).toBeVisible();
      await rename.fill("Mobile study");
      await rename.press("Tab");
      await expect(rename).toHaveValue("Mobile study");
    });

    test("shows storage failure and provides a working project backup", async ({
      page,
    }, info) => {
      await page.addInitScript(() => {
        Object.defineProperty(window, "indexedDB", {
          configurable: true,
          get() {
            throw new DOMException(
              "Storage unavailable for test",
              "SecurityError",
            );
          },
        });
      });
      await openWorkspace(page);
      const backup = page.getByRole("button", {
        name: "Save project copy",
        exact: true,
      });
      await expect(backup).toBeVisible();
      await noPageOverflow(page);
      const downloadPromise = page.waitForEvent("download");
      await backup.click();
      const download = await downloadPromise;
      const path = info.outputPath("session-backup.heatmap.json");
      await download.saveAs(path);
      expect(
        JSON.parse((await readFile(path)).toString("utf8")).layers.length,
      ).toBeGreaterThan(0);
      await screenshot(
        page,
        info,
        `mobile-storage-warning-${viewport.width}x${viewport.height}.png`,
      );
    });
  });
}

test("modifier stacks, locked ranges, raw export and progressive resolution work together", async ({ page }, info) => {
  await openWorkspace(page);
  await page.getByRole("button", { name: "Modifiers", exact: true }).click();
  await page.getByRole("button", { name: "Add modifier", exact: true }).click();
  await page.getByRole("combobox", { name: "Modifier 1", exact: true }).selectOption("threshold");
  await page.getByRole("spinbutton", { name: "Threshold value", exact: true }).fill("0.65");
  await page.getByRole("spinbutton", { name: "Threshold value", exact: true }).press("Enter");
  await waitForField(page);
  await page.getByRole("button", { name: "Output levels", exact: true }).click();
  const lock = page.getByRole("checkbox", { name: "Lock normalization range", exact: true });
  await expect(lock).toBeEnabled();
  await lock.check();
  await expect(lock).toBeChecked();
  await waitForField(page);
  await page.getByRole("combobox", { name: "Resolution", exact: true }).selectOption("1024");
  await expect.poll(() => fieldCanvas(page).evaluate(c => (c as HTMLCanvasElement).width)).toBe(1024);
  await waitForField(page);
  const project = JSON.parse((await saveProject(page, info, "modifiers.heatmap.json")).toString("utf8"));
  expect(project.layers[0].modifiers[0]).toMatchObject({ kind: "threshold", cutoff: 0.65 });
  expect(project.settings.normalizationRange.max).toBeGreaterThan(project.settings.normalizationRange.min);
  await page.getByRole("button", { name: /^Export/ }).click();
  const dialog = page.getByRole("dialog", { name: "Export field", exact: true });
  await dialog.getByRole("button", { name: /^Raw scalar samples/ }).click();
  await dialog.getByRole("combobox", { name: "Export resolution", exact: true }).selectOption("256");
  const downloadPromise = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Generate & download", exact: true }).click();
  const download = await downloadPromise;
  expect(await download.failure()).toBeNull();
  const path = info.outputPath("raw.csv");
  await download.saveAs(path);
  const rows = (await readFile(path, "utf8")).trim().split("\n");
  expect(rows).toHaveLength(256);
  expect(rows[0].split(",")).toHaveLength(256);
  expect(rows[0].split(",").every(v => Number.isFinite(Number(v)))).toBeTruthy();
});
