import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { generateExport } from "../src/state";
import { generateExportAsset } from "../src/io/export-client";
import { validateStoredDocument } from "../src/io/project";
import { presetDocument } from "../src/presets";
import type { FieldResult } from "../src/types";

const result: FieldResult = {
  values: new Float32Array([0, 1, 0.5, 0.25]),
  width: 2,
  height: 2,
  stats: {
    min: 0,
    max: 1,
    mean: 0.4375,
    std: 0.37,
    active: 0.25,
    histogram: [],
  },
  elapsed: 1,
};

class FakeWorker {
  static instances: FakeWorker[] = [];
  static postError: Error | null = null;
  onmessage:
    | ((event: { data: { result?: FieldResult; error?: string; asset?: { blob: Blob; extension: string } } }) => void)
    | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminated = false;
  request: unknown;
  constructor() {
    FakeWorker.instances.push(this);
  }
  postMessage(message: unknown) {
    if (FakeWorker.postError) throw FakeWorker.postError;
    this.request = message;
  }
  terminate() {
    this.terminated = true;
  }
}

function installWorker(t: TestContext) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "Worker");
  FakeWorker.instances = [];
  FakeWorker.postError = null;
  Object.defineProperty(globalThis, "Worker", {
    value: FakeWorker,
    configurable: true,
    writable: true,
  });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, "Worker", descriptor);
    else Reflect.deleteProperty(globalThis, "Worker");
  });
}

test("Export resolves the requested field and releases its worker", async (t) => {
  installWorker(t);
  const doc = presetDocument("terrain");
  const pending = generateExport(doc, 2048);
  const worker = FakeWorker.instances[0];
  const request = worker.request as {
    settings: { resolution: number };
    layers: unknown;
    sources: unknown;
  };
  assert.equal(request.settings.resolution, 2048);
  assert.equal(doc.settings.resolution, 512);
  assert.equal(request.layers, doc.layers);
  assert.equal(request.sources, doc.sources);
  worker.onmessage?.({ data: { result } });
  assert.equal(await pending, result);
  assert.equal(worker.terminated, true);
  assert.equal(worker.onmessage, null);
  assert.equal(worker.onerror, null);
  assert.equal(worker.onmessageerror, null);
});

test("An already cancelled export never allocates a worker", async (t) => {
  installWorker(t);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    generateExport(presetDocument("terrain"), 512, controller.signal),
    { name: "AbortError" },
  );
  assert.equal(FakeWorker.instances.length, 0);
});

test("Cancelling an active export terminates work and detaches event handlers", async (t) => {
  installWorker(t);
  const controller = new AbortController();
  const pending = generateExport(
    presetDocument("terrain"),
    512,
    controller.signal,
  );
  const worker = FakeWorker.instances[0];
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(worker.terminated, true);
  assert.equal(worker.onmessage, null);
});

test("Export cleans up after a structured-clone failure", async (t) => {
  installWorker(t);
  FakeWorker.postError = new DOMException(
    "The source cannot be cloned",
    "DataCloneError",
  );
  await assert.rejects(generateExport(presetDocument("terrain"), 512), {
    name: "DataCloneError",
  });
  assert.equal(FakeWorker.instances[0].terminated, true);
  assert.equal(FakeWorker.instances[0].onmessage, null);
});

test("Export rejects a missing result instead of passing undefined to an encoder", async (t) => {
  installWorker(t);
  const pending = generateExport(presetDocument("terrain"), 512);
  const worker = FakeWorker.instances[0];
  worker.onmessage?.({ data: {} });
  await assert.rejects(pending, /returned no field/);
  assert.equal(worker.terminated, true);
});

test("Export reports computation errors and unreadable worker messages", async (t) => {
  installWorker(t);
  const pending = generateExport(presetDocument("terrain"), 512);
  FakeWorker.instances[0].onmessage?.({
    data: { error: "Point evaluation budget exceeded" },
  });
  await assert.rejects(pending, /Point evaluation budget exceeded/);
  assert.equal(FakeWorker.instances[0].terminated, true);
  const unreadable = generateExport(presetDocument("terrain"), 512);
  FakeWorker.instances[1].onmessageerror?.();
  await assert.rejects(unreadable, /could not be read/);
  assert.equal(FakeWorker.instances[1].terminated, true);
});

test("Stored workspace validation preserves typed assets and legacy defaults", () => {
  const doc = presetDocument("terrain");
  doc.name = "";
  doc.sources = [
    {
      id: "image",
      name: "image.png",
      width: 2,
      height: 1,
      data: new Float32Array([0.25, 0.75]),
      rgba: new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]),
    },
  ];
  doc.mesh = {
    name: "triangle",
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    indices: new Uint32Array([0, 1, 2]),
    uvs: new Float32Array([0, 0, 1, 0, 0, 1]),
    vertexCount: 3,
    triangleCount: 1,
    bounds: { min: [0, 0, 0], max: [1, 1, 0] },
  };
  const { projection, heightScale, ...legacy } = doc;
  const restored = validateStoredDocument(structuredClone(legacy));
  assert.equal(restored.name, "Untitled field");
  assert.equal(restored.projection, "uv");
  assert.equal(restored.heightScale, 0.32);
  assert.ok(restored.sources[0].data instanceof Float32Array);
  assert.ok(restored.sources[0].rgba instanceof Uint8ClampedArray);
  assert.ok(restored.mesh?.positions instanceof Float32Array);
  assert.ok(restored.mesh?.indices instanceof Uint32Array);
  assert.deepEqual(restored.sources[0].data, doc.sources[0].data);
  assert.deepEqual(restored.mesh?.positions, doc.mesh.positions);
});

test("Stored workspace validation rejects corruption before it reaches the UI or worker", () => {
  const doc = presetDocument("terrain");
  assert.throws(() => validateStoredDocument(null), /Saved workspace/);
  assert.throws(
    () => validateStoredDocument({ ...doc, settings: {} }),
    /Resolution/,
  );
  assert.throws(
    () =>
      validateStoredDocument({
        ...doc,
        settings: { ...doc.settings, gamma: NaN },
      }),
    /Gamma/,
  );
  assert.throws(
    () => validateStoredDocument({ ...doc, layers: [null] }),
    /Layer/,
  );
  assert.throws(
    () =>
      validateStoredDocument({
        ...doc,
        sources: [
          {
            id: "bad",
            name: "bad",
            width: 2,
            height: 2,
            data: new Float32Array([0]),
          },
        ],
      }),
    /sample count/,
  );
  assert.throws(
    () =>
      validateStoredDocument({
        ...doc,
        sources: [
          {
            id: "bad",
            name: "bad",
            width: 1,
            height: 1,
            data: new Float32Array([NaN]),
          },
        ],
      }),
    /numeric range/,
  );
  assert.throws(
    () =>
      validateStoredDocument({
        ...doc,
        sources: [
          {
            id: "bad",
            name: "bad",
            width: 1,
            height: 1,
            data: new DataView(new ArrayBuffer(4)),
          },
        ],
      }),
    /missing|size/,
  );
});

test("Encoded exports use one worker, respect CSV resolution caps and terminate on cancellation", async (t) => {
  installWorker(t);
  const doc = presetDocument("terrain");
  const pending = generateExportAsset(doc, 4096, "rawcsv");
  const worker = FakeWorker.instances[0];
  const request = worker.request as { resolution: number; format: string; doc: typeof doc };
  assert.equal(request.resolution, 1024);
  assert.equal(request.format, "rawcsv");
  assert.equal(request.doc.layers, doc.layers);
  const asset = { blob: new Blob(["-1,2\n"]), extension: "csv" };
  worker.onmessage?.({ data: { asset } });
  assert.equal(await pending, asset);
  assert.equal(worker.terminated, true);
  assert.equal(worker.onmessage, null);
  const controller = new AbortController();
  const cancelled = generateExportAsset(doc, 2048, "svg", controller.signal);
  controller.abort();
  await assert.rejects(cancelled, { name: "AbortError" });
  assert.equal(FakeWorker.instances[1].terminated, true);
  assert.equal(FakeWorker.instances[1].onmessage, null);
});
