"use client";

import Link from "next/link";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { X } from "lucide-react";
import { ACTIVITIES } from "./activities";
import { useAuth } from "./auth";
import { supabase } from "./supabase";

const VISIBLE_IDS = new Set(ACTIVITIES.map((a) => a.id));

export type Entry = {
  status: "saved" | "completed";
  savedAt: number;
  completedAt?: number;
};

type Entries = Record<string, Entry>;

const STORAGE_KEY = "madison-bucket-list:v1";
const EMPTY: Entries = {};

// --- localStorage-backed external store -----------------------------------

const listeners = new Set<() => void>();
let cachedRaw: string | null = null;
let cachedEntries: Entries = EMPTY;

function readEntries(): Entries {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return cachedEntries;
  }
  if (raw === cachedRaw) return cachedEntries;
  cachedRaw = raw;
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    cachedEntries =
      parsed && typeof parsed === "object" ? (parsed as Entries) : EMPTY;
  } catch {
    cachedEntries = EMPTY;
  }
  return cachedEntries;
}

function writeEntries(next: Entries) {
  const raw = JSON.stringify(next);
  cachedRaw = raw;
  cachedEntries = next;
  try {
    if (Object.keys(next).length === 0) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, raw);
  } catch {
    // Storage unavailable (private mode, quota). Keep in-memory state.
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

// --- Supabase sync (signed-in users) ---------------------------------------

const TABLE = "bucket_list_entries";

type Row = {
  activity_id: string;
  status: Entry["status"];
  saved_at: string;
  completed_at: string | null;
};

function fromRow(r: Row): Entry {
  return {
    status: r.status,
    savedAt: Date.parse(r.saved_at),
    ...(r.completed_at ? { completedAt: Date.parse(r.completed_at) } : {}),
  };
}

function toRow(userId: string, activityId: string, e: Entry) {
  return {
    user_id: userId,
    activity_id: activityId,
    status: e.status,
    saved_at: new Date(e.savedAt).toISOString(),
    completed_at: e.completedAt ? new Date(e.completedAt).toISOString() : null,
  };
}

async function fetchRemote(): Promise<Entries> {
  const { data, error } = await supabase
    .from(TABLE)
    .select("activity_id, status, saved_at, completed_at");
  if (error) throw error;
  return Object.fromEntries((data as Row[]).map((r) => [r.activity_id, fromRow(r)]));
}

async function persist(userId: string, activityId: string, entry: Entry | undefined) {
  const { error } = entry
    ? await supabase.from(TABLE).upsert(toRow(userId, activityId, entry))
    : await supabase.from(TABLE).delete().eq("user_id", userId).eq("activity_id", activityId);
  if (error) throw error;
}

/**
 * Loads the account's list and folds in anything saved locally while signed out.
 * A local entry wins when the account doesn't have it, or when it's completed
 * and the account only has it saved. The local list is cleared afterwards.
 */
async function syncOnSignIn(userId: string): Promise<Entries> {
  const remote = await fetchRemote();
  const local = readEntries();
  const toUpload = Object.entries(local).filter(([id, e]) => {
    const r = remote[id];
    return !r || (e.status === "completed" && r.status === "saved");
  });
  if (toUpload.length > 0) {
    const { error } = await supabase
      .from(TABLE)
      .upsert(toUpload.map(([id, e]) => toRow(userId, id, e)));
    if (error) throw error;
  }
  writeEntries(EMPTY);
  return { ...remote, ...Object.fromEntries(toUpload) };
}

// --- Context ----------------------------------------------------------------

type Toast = { id: number; message: string; showLink: boolean };

type BucketListContextValue = {
  entries: Entries;
  /** False until the list (local or account) has loaded. */
  hydrated: boolean;
  statusOf: (id: string) => Entry["status"] | undefined;
  save: (id: string, name: string) => void;
  remove: (id: string) => void;
  toggleSaved: (id: string, name: string) => void;
  complete: (id: string) => void;
  uncomplete: (id: string) => void;
  savedCount: number;
  completedCount: number;
};

const BucketListContext = createContext<BucketListContextValue | null>(null);

export function useBucketList() {
  const ctx = useContext(BucketListContext);
  if (!ctx) throw new Error("useBucketList must be used inside BucketListProvider");
  return ctx;
}

const noopSubscribe = () => () => {};

export function BucketListProvider({ children }: { children: ReactNode }) {
  const { user, loading: authLoading } = useAuth();
  const userId = user?.id ?? null;

  const localEntries = useSyncExternalStore(subscribe, readEntries, () => EMPTY);
  const mounted = useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
  // The signed-in user's list, or null while it loads / when signed out.
  const [remote, setRemote] = useState<{ userId: string; entries: Entries } | null>(null);
  const remoteEntries = remote && remote.userId === userId ? remote.entries : null;

  const entries = userId ? (remoteEntries ?? EMPTY) : localEntries;
  const entriesRef = useRef(entries);
  useEffect(() => {
    entriesRef.current = entries;
  }, [entries]);

  const hydrated = mounted && !authLoading && (!userId || remoteEntries !== null);

  const [toast, setToast] = useState<Toast | null>(null);
  const toastId = useRef(0);

  const showToast = useCallback((message: string, showLink = true) => {
    toastId.current += 1;
    setToast({ id: toastId.current, message, showLink });
  }, []);
  const dismissToast = useCallback(() => setToast(null), []);

  const reload = useCallback(
    (id: string) => {
      fetchRemote()
        .then((entries) => setRemote({ userId: id, entries }))
        .catch(() => showToast("Couldn't load your list. Refresh to try again.", false));
    },
    [showToast],
  );

  // Load the account's list whenever someone signs in.
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    syncOnSignIn(userId)
      .then((entries) => {
        if (!cancelled) setRemote({ userId, entries });
      })
      .catch(() => {
        if (!cancelled) reload(userId);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, reload]);

  /** Sets (or clears) one entry, locally or on the account. */
  const setEntry = useCallback(
    (id: string, next: Entry | undefined) => {
      if (!userId) {
        const copy = { ...readEntries() };
        if (next) copy[id] = next;
        else delete copy[id];
        writeEntries(copy);
        return;
      }
      setRemote((prev) => {
        if (!prev || prev.userId !== userId) return prev;
        const copy = { ...prev.entries };
        if (next) copy[id] = next;
        else delete copy[id];
        return { userId, entries: copy };
      });
      persist(userId, id, next).catch(() => {
        showToast("Couldn't save that change. Please try again.", false);
        reload(userId);
      });
    },
    [userId, showToast, reload],
  );

  const save = useCallback(
    (id: string, name: string) => {
      if (!entriesRef.current[id]) setEntry(id, { status: "saved", savedAt: Date.now() });
      showToast(`${name} saved to your list`);
    },
    [setEntry, showToast],
  );

  const remove = useCallback((id: string) => setEntry(id, undefined), [setEntry]);

  const toggleSaved = useCallback(
    (id: string, name: string) => {
      if (entriesRef.current[id]) {
        remove(id);
        showToast(`${name} removed from your list`, false);
      } else {
        save(id, name);
      }
    },
    [remove, save, showToast],
  );

  const complete = useCallback(
    (id: string) => {
      const now = Date.now();
      setEntry(id, {
        status: "completed",
        savedAt: entriesRef.current[id]?.savedAt ?? now,
        completedAt: now,
      });
    },
    [setEntry],
  );

  const uncomplete = useCallback(
    (id: string) => {
      const prev = entriesRef.current[id];
      if (prev) setEntry(id, { status: "saved", savedAt: prev.savedAt });
    },
    [setEntry],
  );

  const value = useMemo<BucketListContextValue>(() => {
    // Only count activities that are visible on the site (saved hidden ones are ignored).
    const all = Object.entries(entries)
      .filter(([id]) => VISIBLE_IDS.has(id))
      .map(([, e]) => e);
    return {
      entries,
      hydrated,
      statusOf: (id) => entries[id]?.status,
      save,
      remove,
      toggleSaved,
      complete,
      uncomplete,
      savedCount: all.filter((e) => e.status === "saved").length,
      completedCount: all.filter((e) => e.status === "completed").length,
    };
  }, [entries, hydrated, save, remove, toggleSaved, complete, uncomplete]);

  return (
    <BucketListContext.Provider value={value}>
      {children}
      <ToastView toast={toast} onDismiss={dismissToast} />
    </BucketListContext.Provider>
  );
}

function ToastView({ toast, onDismiss }: { toast: Toast | null; onDismiss: () => void }) {
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(onDismiss, 4000);
    return () => window.clearTimeout(t);
  }, [toast, onDismiss]);

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-4 bottom-6 z-50 flex justify-center sm:inset-x-auto sm:right-8 sm:bottom-8"
    >
      {toast && (
        <div
          key={toast.id}
          className="pointer-events-auto flex animate-toast-in items-center gap-7 rounded-[10px] bg-ink px-5 py-4 text-white shadow-toast"
        >
          <p className="font-medium">{toast.message}</p>
          <div className="flex items-center gap-3">
            {toast.showLink && (
              <Link
                href="/my-list"
                onClick={onDismiss}
                className="font-semibold whitespace-nowrap text-[#a5d8ff] hover:underline"
              >
                View list
              </Link>
            )}
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss"
              className="rounded p-0.5 text-white/60 hover:text-white"
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
