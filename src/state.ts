import { useCallback, useEffect, useRef, useState } from "react";
import type { FieldResult } from "./types";
import { presetDocument, type StudioDocument } from "./presets";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("isofield-studio", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("workspace");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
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
  useEffect(() => {
    let active = true;
    openDatabase()
      .then(
        (db) =>
          new Promise<unknown>((resolve, reject) => {
            const tx = db.transaction("workspace", "readonly");
            const req = tx.objectStore("workspace").get("current");
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
            tx.oncomplete = () => db.close();
          }),
      )
      .then((value) => {
        const saved = value as
          { version?: number; doc?: StudioDocument } | undefined;
        if (
          active &&
          !changed.current &&
          saved?.version === 1 &&
          saved.doc &&
          Array.isArray(saved.doc.layers) &&
          saved.doc.settings &&
          saved.doc.appearance &&
          Array.isArray(saved.doc.sources)
        ) {
          const restored = {
            ...saved.doc,
            heightScale: saved.doc.heightScale ?? 0.32,
            projection:
              saved.doc.projection ||
              (saved.doc.mesh?.uvs ? ("uv" as const) : ("xy" as const)),
          };
          setDoc(restored);
          current.current = restored;
        }
        if (active) {
          setSaveStatus("Saved on device");
          setReady(true);
        }
      })
      .catch(() => {
        if (active) {
          setSaveStatus("Session only");
          setReady(true);
        }
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!ready) return;
    setSaveStatus("Saving changes");
    const timeout = window.setTimeout(() => {
      openDatabase()
        .then(
          (db) =>
            new Promise<void>((resolve, reject) => {
              const tx = db.transaction("workspace", "readwrite");
              tx.objectStore("workspace").put({ version: 1, doc }, "current");
              tx.oncomplete = () => {
                db.close();
                resolve();
              };
              tx.onerror = () => {
                db.close();
                reject(tx.error);
              };
            }),
        )
        .then(() => setSaveStatus("Saved on device"))
        .catch(() => setSaveStatus("Session only"));
    }, 750);
    return () => clearTimeout(timeout);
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
    current.current = prev;
    setDoc(prev);
    last.current.key = "";
    setHistoryVersion((v) => v + 1);
  }, []);
  const redo = useCallback(() => {
    const next = redoStack.current.pop();
    if (!next) return;
    undoStack.current.push(current.current);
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
  const [field, setField] = useState<FieldResult | null>(null);
  const [computing, setComputing] = useState(true),
    [error, setError] = useState("");
  const startWorker = useCallback(() => {
    worker.current?.terminate();
    const instance = new Worker(
      new URL("./engine/field.worker.ts", import.meta.url),
      { type: "module" },
    );
    worker.current = instance;
    instance.onmessage = (
      e: MessageEvent<{ id: number; result?: FieldResult; error?: string }>,
    ) => {
      if (e.data.id !== sequence.current) return;
      running.current = false;
      if (e.data.result) {
        setField(e.data.result);
        setError("");
      } else setError(e.data.error || "The field could not be generated.");
      setComputing(false);
    };
    instance.onerror = (e) => {
      running.current = false;
      setError(e.message || "The field worker could not start.");
      setComputing(false);
    };
  }, []);
  useEffect(() => {
    startWorker();
    return () => {
      worker.current?.terminate();
      worker.current = null;
      running.current = false;
    };
  }, []);
  useEffect(() => {
    const id = ++sequence.current;
    setComputing(true);
    const timer = window.setTimeout(() => {
      if (running.current) startWorker();
      running.current = true;
      worker.current?.postMessage({
        id,
        layers: doc.layers,
        settings: doc.settings,
        sources: doc.sources,
      });
    }, 110);
    return () => clearTimeout(timer);
  }, [doc.layers, doc.settings, doc.sources]);
  return { field, computing, error };
}

export function generateExport(
  doc: StudioDocument,
  resolution: number,
  signal?: AbortSignal,
): Promise<FieldResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL("./engine/field.worker.ts", import.meta.url),
      { type: "module" },
    );
    const stop = () => {
      clearTimeout(timeout);
      worker.terminate();
      signal?.removeEventListener("abort", abort);
    };
    const abort = () => {
      stop();
      reject(new DOMException("Export cancelled", "AbortError"));
    };
    const timeout = window.setTimeout(() => {
      stop();
      reject(new Error("Export exceeded two minutes. Try a lower resolution."));
    }, 120000);
    worker.onmessage = (event) => {
      stop();
      event.data.error
        ? reject(new Error(event.data.error))
        : resolve(event.data.result);
    };
    worker.onerror = (event) => {
      stop();
      reject(new Error(event.message));
    };
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) {
      abort();
      return;
    }
    worker.postMessage({
      id: 1,
      layers: doc.layers,
      settings: { ...doc.settings, resolution },
      sources: doc.sources,
    });
  });
}
