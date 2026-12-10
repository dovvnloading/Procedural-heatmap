import { useCallback, useEffect, useRef, useState } from "react";
import type { FieldResult } from "./types";
import { presetDocument, type StudioDocument } from "./presets";
import { validateStoredDocument } from "./io/project";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("isofield-studio", 1);
    let settled = false;
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains("workspace"))
        req.result.createObjectStore("workspace");
    };
    req.onsuccess = () => {
      if (settled) {
        req.result.close();
        return;
      }
      settled = true;
      resolve(req.result);
    };
    req.onerror = () => fail(req.error);
    req.onblocked = () =>
      fail(new Error("Local storage is open in another tab."));
  });
}

async function workspaceTransaction<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction("workspace", mode);
      const request = operation(tx.objectStore("workspace"));
      tx.oncomplete = () => {
        db.close();
        resolve(request.result);
      };
      const fail = () => {
        db.close();
        reject(tx.error || new Error("Local storage could not be updated."));
      };
      tx.onerror = fail;
      tx.onabort = fail;
    } catch (error) {
      db.close();
      reject(error);
    }
  });
}

export function useStudio() {
  const [doc, setDoc] = useState<StudioDocument>(() =>
    presetDocument("terrain"),
  );
  const current = useRef(doc);
  current.current = doc;
  const undoStack = useRef<StudioDocument[]>([]),
    redoStack = useRef<StudioDocument[]>([]);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [saveStatus, setSaveStatus] = useState("Opening workspace");
  const [ready, setReady] = useState(false);
  const last = useRef({ key: "", time: 0 });
  const changed = useRef(false);
  // Transactions are serialized so a slow older save cannot replace a newer one.
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    let active = true;
    workspaceTransaction("readonly", (store) => store.get("current"))
      .then((value: unknown) => {
        if (!active) return;
        if (value !== undefined && !changed.current) {
          if (
            !value ||
            typeof value !== "object" ||
            !("version" in value) ||
            value.version !== 1 ||
            !("doc" in value)
          ) {
            throw new Error("The saved workspace is invalid.");
          }
          const restored = validateStoredDocument(value.doc);
          setDoc(restored);
          current.current = restored;
        }
        setSaveStatus(
          value === undefined ? "Session ready" : "Saved on device",
        );
        setReady(true);
      })
      .catch(() => {
        if (active) {
          setSaveStatus("Session only · save a project copy");
          setReady(true);
        }
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    // Merely opening the app must not overwrite an unreadable saved workspace.
    if (!ready || !changed.current) return;
    let active = true;
    setSaveStatus("Saving changes");
    const timeout = window.setTimeout(() => {
      const save = saveQueue.current
        .catch(() => undefined)
        .then(() =>
          workspaceTransaction("readwrite", (store) =>
            store.put({ version: 1, doc }, "current"),
          ),
        );
      saveQueue.current = save;
      save
        .then(() => {
          if (active) setSaveStatus("Saved on device");
        })
        .catch(() => {
          if (active) setSaveStatus("Session only · save a project copy");
        });
    }, 750);
    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [doc, ready]);
  const update = useCallback(
    (fn: (d: StudioDocument) => StudioDocument, key = "") => {
      const prev = current.current,
        next = fn(prev);
      if (prev === next) return;
      const time = Date.now();
      if (!key || last.current.key !== key || time - last.current.time > 650) {
        undoStack.current = [...undoStack.current.slice(-49), prev];
      }
      last.current = { key, time };
      redoStack.current = [];
      changed.current = true;
      current.current = next;
      setDoc(next);
      setHistoryVersion((v) => v + 1);
    },
    [],
  );
  const undo = useCallback(() => {
    const prev = undoStack.current.pop();
    if (!prev) return;
    redoStack.current.push(current.current);
    changed.current = true;
    current.current = prev;
    setDoc(prev);
    last.current.key = "";
    setHistoryVersion((v) => v + 1);
  }, []);
  const redo = useCallback(() => {
    const next = redoStack.current.pop();
    if (!next) return;
    undoStack.current.push(current.current);
    changed.current = true;
    current.current = next;
    setDoc(next);
    last.current.key = "";
    setHistoryVersion((v) => v + 1);
  }, []);
  return {
    doc,
    update,
    undo,
    redo,
    canUndo: undoStack.current.length > 0,
    canRedo: redoStack.current.length > 0,
    historyVersion,
    saveStatus,
    ready,
  };
}

export function useField(doc: StudioDocument) {
  const worker = useRef<Worker | null>(null),
    sequence = useRef(0);
  const running = useRef(false);
  const registeredSources = useRef<StudioDocument['sources'] | null>(null);
  const [field, setField] = useState<FieldResult | null>(null);
  const [computing, setComputing] = useState(true),
    [error, setError] = useState("");
  useEffect(
    () => () => {
      worker.current?.terminate();
      worker.current = null;
      running.current = false;
    },
    [],
  );
  useEffect(() => {
    const id = ++sequence.current;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    let refineTimer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    setComputing(true);
    setError("");
    const fail = (message: string) => {
      if (disposed || id !== sequence.current) return;
      clearTimeout(deadline);
      worker.current?.terminate();
      worker.current = null;
      registeredSources.current = null;
      running.current = false;
      setField(null);
      setError(message);
      setComputing(false);
    };
    const request = (preview: boolean) => {
      if (disposed || id !== sequence.current) return;
      try {
        const instance = worker.current ??
          new Worker(new URL("./engine/field.worker.ts", import.meta.url), { type: "module" });
        if (worker.current !== instance) registeredSources.current = null;
        worker.current = instance;
        running.current = true;
        instance.onmessage = (e: MessageEvent<{ id: number; result?: FieldResult; error?: string }>) => {
          if (disposed || worker.current !== instance || e.data.id !== id || id !== sequence.current) return;
          clearTimeout(deadline);
          running.current = false;
          if (preview) {
            // A preview can exceed a point-field budget even when the full
            // resolution can use FFT acceleration. Try the requested size.
            if (e.data.result) setField(e.data.result);
            refineTimer = setTimeout(() => request(false), 180);
            return;
          }
          if (!e.data.result) {
            fail(e.data.error || "The field could not be generated.");
            return;
          }
          setField(e.data.result);
          setError("");
          setComputing(false);
        };
        instance.onerror = e => {
          if (worker.current !== instance || !running.current) return;
          e.preventDefault();
          fail(e.message || "The field worker could not run. Change a setting to retry.");
        };
        instance.onmessageerror = () => {
          if (worker.current === instance && running.current) fail("The field result could not be read. Change a setting to retry.");
        };
        deadline = setTimeout(() => fail("Field generation exceeded two minutes. Reduce the resolution or simplify the layers."), 120000);
        instance.postMessage({
          id, layers: doc.layers,
          settings: preview ? { ...doc.settings, resolution: 256 } : doc.settings,
          ...(registeredSources.current !== doc.sources ? { sources: doc.sources } : {}),
          cache: true,
        });
        registeredSources.current = doc.sources;
      } catch (e) {
        fail(e instanceof Error ? e.message : "The field worker could not start.");
      }
    };
    const timer = window.setTimeout(() => request(doc.settings.resolution > 512), 110);
    return () => {
      disposed = true;
      clearTimeout(timer);
      clearTimeout(refineTimer);
      clearTimeout(deadline);
      // Terminate in-flight obsolete computation; retain idle cached workers.
      if (running.current) {
        worker.current?.terminate();
        worker.current = null;
        registeredSources.current = null;
        running.current = false;
      }
    };
  }, [doc.layers, doc.settings, doc.sources]);
  return { field, computing, error };
}

export function generateExport(
  doc: StudioDocument,
  resolution: number,
  signal?: AbortSignal,
  rawOutput = false,
): Promise<FieldResult> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Export cancelled", "AbortError"));
      return;
    }
    const worker = new Worker(
      new URL("./engine/field.worker.ts", import.meta.url),
      { type: "module" },
    );
    let settled = false;
    const stop = () => {
      clearTimeout(timeout);
      worker.terminate();
      signal?.removeEventListener("abort", abort);
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
    };
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      stop();
      reject(error);
    };
    const abort = () =>
      fail(new DOMException("Export cancelled", "AbortError"));
    const timeout = setTimeout(() => {
      fail(new Error("Export exceeded two minutes. Try a lower resolution."));
    }, 120000);
    worker.onmessage = (
      event: MessageEvent<{ result?: FieldResult; error?: string }>,
    ) => {
      if (settled) return;
      if (!event.data.result || event.data.error) {
        fail(
          new Error(event.data.error || "The export worker returned no field."),
        );
        return;
      }
      settled = true;
      stop();
      resolve(event.data.result);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      fail(new Error(event.message || "The export worker could not run."));
    };
    worker.onmessageerror = () =>
      fail(new Error("The exported field could not be read."));
    signal?.addEventListener("abort", abort, { once: true });
    try {
      worker.postMessage({
        id: 1,
        layers: doc.layers,
        settings: { ...doc.settings, resolution },
        sources: doc.sources,
        rawOutput,
      });
    } catch (error) {
      fail(error);
    }
  });
}
