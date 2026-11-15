// Which API key / model is being tried right now, for the indicator in the top bar.
// createFallbackRunner reports every attempt here, so every AI request of every game shows up.
import { useSyncExternalStore } from 'react';

const active = new Map(); // run id -> { keyIndex, keyCount, keyLabel, model, attempt, attempts, since }
const listeners = new Set();
let snapshot = null;
let nextId = 1;

function emit() {
  // The most recently started attempt is shown; `count` says how many requests are running at once.
  const all = [...active.values()];
  snapshot = all.length ? { ...all.reduce((a, b) => (b.since >= a.since ? b : a)), count: all.length } : null;
  listeners.forEach((l) => l());
}

export const newActivityId = () => nextId++;

export function reportAttempt(id, info) {
  active.set(id, { ...info, since: Date.now() });
  emit();
}

export function endActivity(id) {
  if (active.delete(id)) emit();
}

const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };
const getSnapshot = () => snapshot;

export function useAiActivity() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
