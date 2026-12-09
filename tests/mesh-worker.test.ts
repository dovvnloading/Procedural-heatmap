import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { bakeMeshAsync } from '../src/mesh/signals-client';
import type { MeshData, RasterSource } from '../src/types';

const mesh: MeshData = {
  name: 'triangle', positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
  indices: null, vertexCount: 3, triangleCount: 1,
  bounds: { min: [0, 0, 0], max: [1, 1, 0] },
};
const source: RasterSource = {
  id: 'bake', name: 'triangle height', width: 2, height: 2,
  data: new Float32Array([1, 1, 0, 0]),
};

class FakeWorker {
  static instances: FakeWorker[] = [];
  static postError: Error | null = null;
  onmessage: ((event: { data: { source?: RasterSource; error?: string } }) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminated = false;
  request: unknown;
  constructor() { FakeWorker.instances.push(this); }
  postMessage(message: unknown) {
    if (FakeWorker.postError) throw FakeWorker.postError;
    this.request = message;
  }
  terminate() { this.terminated = true; }
}

function installWorker(t: TestContext) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  FakeWorker.instances = [];
  FakeWorker.postError = null;
  Object.defineProperty(globalThis, 'Worker', { value: FakeWorker, configurable: true, writable: true });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'Worker', descriptor);
    else Reflect.deleteProperty(globalThis, 'Worker');
  });
}

function assertStopped(worker: FakeWorker, signal: AbortSignal) {
  assert.equal(worker.terminated, true);
  assert.equal(worker.onmessage, null);
  assert.equal(worker.onerror, null);
  assert.equal(worker.onmessageerror, null);
  assert.equal(getEventListeners(signal, 'abort').length, 0);
}

test('Surface bake returns the requested result and releases its worker and abort listener', async (t) => {
  installWorker(t);
  const controller = new AbortController();
  const pending = bakeMeshAsync(mesh, 'height', 512, 'xy', controller.signal);
  const worker = FakeWorker.instances[0];
  assert.deepEqual(worker.request, { mesh, mode: 'height', resolution: 512, projection: 'xy' });
  worker.onmessage?.({ data: { source } });
  assert.equal(await pending, source);
  assertStopped(worker, controller.signal);
  controller.abort();
  assert.equal(mesh.positions.length, 9);
});

test('A pre-cancelled surface bake never creates a worker', async (t) => {
  installWorker(t);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(bakeMeshAsync(mesh, 'height', 512, 'xy', controller.signal), { name: 'AbortError' });
  assert.equal(FakeWorker.instances.length, 0);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
});

test('Cancelling a surface bake terminates work and ignores an already queued result', async (t) => {
  installWorker(t);
  const controller = new AbortController();
  const pending = bakeMeshAsync(mesh, 'curvature', 1024, 'uv', controller.signal);
  const worker = FakeWorker.instances[0];
  const queuedResult = worker.onmessage;
  controller.abort();
  queuedResult?.({ data: { source } });
  await assert.rejects(pending, { name: 'AbortError' });
  assertStopped(worker, controller.signal);
});

test('Surface bake reports computation and message decoding errors with cleanup', async (t) => {
  installWorker(t);
  for (const kind of ['computation', 'decode', 'missing'] as const) {
    const controller = new AbortController();
    const pending = bakeMeshAsync(mesh, 'height', 512, 'xy', controller.signal);
    const worker = FakeWorker.instances.at(-1)!;
    if (kind === 'computation') worker.onmessage?.({ data: { error: 'Too much overlapping geometry' } });
    else if (kind === 'decode') worker.onmessageerror?.();
    else worker.onmessage?.({ data: {} });
    await assert.rejects(pending, kind === 'computation' ? /overlapping geometry/ : kind === 'decode' ? /could not be read/ : /could not be baked/);
    assertStopped(worker, controller.signal);
  }
});

test('Surface bake cleans up after worker and structured-clone failures', async (t) => {
  installWorker(t);
  const controller = new AbortController();
  const pending = bakeMeshAsync(mesh, 'height', 512, 'xy', controller.signal);
  const worker = FakeWorker.instances[0];
  let prevented = false;
  worker.onerror?.({ message: 'Worker could not load', preventDefault: () => { prevented = true; } } as ErrorEvent);
  await assert.rejects(pending, /Worker could not load/);
  assert.equal(prevented, true);
  assertStopped(worker, controller.signal);

  FakeWorker.postError = new DOMException('Mesh cannot be cloned', 'DataCloneError');
  await assert.rejects(bakeMeshAsync(mesh, 'height', 512, 'xy', controller.signal), { name: 'DataCloneError' });
  assertStopped(FakeWorker.instances[1], controller.signal);
});

test('A timed-out surface bake releases its worker and listener', async (t) => {
  installWorker(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const controller = new AbortController();
  const pending = bakeMeshAsync(mesh, 'height', 512, 'xy', controller.signal);
  const worker = FakeWorker.instances[0];
  t.mock.timers.tick(120_000);
  await assert.rejects(pending, /timed out/);
  assertStopped(worker, controller.signal);
});
