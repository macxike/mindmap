// Sync maps between devices through a private GitHub repository.
//
// Each map is one file, maps/<id>.json, holding the map and when it was last
// changed. A sync compares every map with the last synced version:
//   changed only here  -> upload        changed only there -> download
//   changed in both    -> the most recent change wins (the other is kept as a copy)
//   deleted here       -> delete there  deleted there      -> delete here
// The token stays on the device (localStorage) and is only sent to GitHub.

import {
  clearDeleted, deleteMap, deletedIds, fromFileText, listMaps, loadMap, newMapId, saveMap, toFileText,
} from './storage';
import type { MindMap } from './model';

const SETTINGS_KEY = 'mindmap:sync';
const STATE_KEY = 'mindmap:sync-state';
const API = 'https://api.github.com';

export interface SyncSettings {
  repo: string; // "owner/name"
  token: string;
}

/** Per map: the remote file's sha and the map's `updated` when last synced. */
type SyncState = Record<string, { sha: string; updated: number }>;

export interface SyncResult {
  uploaded: number;
  downloaded: number;
  deleted: number;
  conflicts: number;
}

export function getSettings(): SyncSettings | null {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null') as SyncSettings | null;
    return s?.repo && s?.token ? s : null;
  } catch {
    return null;
  }
}

export function setSettings(s: SyncSettings | null): void {
  if (s) localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  else {
    localStorage.removeItem(SETTINGS_KEY);
    localStorage.removeItem(STATE_KEY);
  }
}

function getState(): SyncState {
  try {
    return JSON.parse(localStorage.getItem(STATE_KEY) || '{}') as SyncState;
  } catch {
    return {};
  }
}

function setState(s: SyncState): void {
  localStorage.setItem(STATE_KEY, JSON.stringify(s));
}

class SyncError extends Error {}

async function gh(s: SyncSettings, path: string, init: RequestInit = {}): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${API}/repos/${s.repo}/${path}`, {
      ...init,
      cache: 'no-store',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${s.token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
  } catch {
    throw new SyncError('Could not reach GitHub. Check your internet connection.');
  }
  if (res.status === 401) throw new SyncError('GitHub rejected the token. It may have expired.');
  if (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0') {
    throw new SyncError('GitHub rate limit reached. Try again in a few minutes.');
  }
  return res;
}

// GitHub's contents API uses base64 of the raw bytes; these handle UTF-8.
function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function fromBase64(b64: string): string {
  const bin = atob(b64.replace(/\s/g, ''));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/** Checks that the repo exists, is private, and the token can write to it. */
export async function testSettings(s: SyncSettings): Promise<void> {
  if (!/^[\w.-]+\/[\w.-]+$/.test(s.repo)) throw new SyncError('Repository should look like owner/name.');
  let res: Response;
  try {
    res = await fetch(`${API}/repos/${s.repo}`, {
      cache: 'no-store',
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${s.token}` },
    });
  } catch {
    throw new SyncError('Could not reach GitHub. Check your internet connection.');
  }
  if (res.status === 401) throw new SyncError('GitHub rejected the token.');
  if (res.status === 404) throw new SyncError('Repository not found, or the token has no access to it.');
  if (!res.ok) throw new SyncError(`GitHub error ${res.status}.`);
  const info = (await res.json()) as { private: boolean; permissions?: { push?: boolean } };
  if (!info.private) throw new SyncError('That repository is public. Use a private one so your maps stay private.');
  if (info.permissions && !info.permissions.push) throw new SyncError('The token can read but not write that repository.');
}

interface RemoteFile {
  name: string;
  sha: string;
}

async function listRemote(s: SyncSettings): Promise<Map<string, RemoteFile>> {
  const res = await gh(s, 'contents/maps');
  const out = new Map<string, RemoteFile>();
  if (res.status === 404) return out; // no maps folder yet
  if (!res.ok) throw new SyncError(`GitHub error ${res.status} while listing maps.`);
  for (const f of (await res.json()) as RemoteFile[]) {
    const m = /^(.+)\.json$/.exec(f.name);
    if (m) out.set(m[1], f);
  }
  return out;
}

interface RemoteMap {
  map: MindMap;
  updated: number;
  sha: string;
}

async function download(s: SyncSettings, id: string): Promise<RemoteMap> {
  const res = await gh(s, `contents/maps/${encodeURIComponent(id)}.json`);
  if (!res.ok) throw new SyncError(`GitHub error ${res.status} while downloading a map.`);
  const body = (await res.json()) as { content: string; sha: string };
  const text = fromBase64(body.content);
  const data = JSON.parse(text) as { updated?: number };
  return { map: fromFileText(text), updated: data.updated ?? 0, sha: body.sha };
}

async function upload(s: SyncSettings, id: string, map: MindMap, updated: number, sha?: string): Promise<string> {
  const wrapped = JSON.parse(toFileText(map)) as Record<string, unknown>;
  wrapped.updated = updated;
  const res = await gh(s, `contents/maps/${encodeURIComponent(id)}.json`, {
    method: 'PUT',
    body: JSON.stringify({
      message: `Update "${map.root.text.slice(0, 60) || 'Untitled'}"`,
      content: toBase64(JSON.stringify(wrapped, null, 1)),
      ...(sha ? { sha } : {}),
    }),
  });
  if (res.status === 409 || res.status === 422) throw new SyncError('A map changed on GitHub during sync. Sync again.');
  if (!res.ok) throw new SyncError(`GitHub error ${res.status} while uploading a map.`);
  return ((await res.json()) as { content: { sha: string } }).content.sha;
}

async function removeRemote(s: SyncSettings, id: string, sha: string): Promise<void> {
  const res = await gh(s, `contents/maps/${encodeURIComponent(id)}.json`, {
    method: 'DELETE',
    body: JSON.stringify({ message: 'Delete map', sha }),
  });
  if (!res.ok && res.status !== 404) throw new SyncError(`GitHub error ${res.status} while deleting a map.`);
}

let running: Promise<SyncResult> | null = null;

/** Runs one sync. Concurrent calls share the same run. */
export function syncNow(): Promise<SyncResult> {
  running ??= doSync().finally(() => (running = null));
  return running;
}

async function doSync(): Promise<SyncResult> {
  const s = getSettings();
  if (!s) throw new SyncError('Sync is not set up.');
  const result: SyncResult = { uploaded: 0, downloaded: 0, deleted: 0, conflicts: 0 };
  const state = getState();
  const remote = await listRemote(s);
  const local = new Map(listMaps().map((m) => [m.id, m]));

  // Deleted on this device.
  for (const id of deletedIds()) {
    const r = remote.get(id);
    if (r) {
      await removeRemote(s, id, r.sha);
      remote.delete(id);
      result.deleted += 1;
    }
    delete state[id];
    clearDeleted(id);
  }

  // Maps on GitHub.
  for (const [id, r] of remote) {
    const known = state[id];
    const here = local.get(id);
    if (!here) {
      if (known) {
        // It was synced before and is gone here without a tombstone: treat as deleted here.
        await removeRemote(s, id, r.sha);
        delete state[id];
        result.deleted += 1;
        continue;
      }
      const d = await download(s, id);
      saveMap(id, d.map, d.updated);
      state[id] = { sha: d.sha, updated: d.updated };
      result.downloaded += 1;
      continue;
    }
    const remoteChanged = !known || known.sha !== r.sha;
    const localChanged = !known || here.updated !== known.updated;
    if (remoteChanged && localChanged) {
      const d = await download(s, id);
      if (d.updated >= here.updated) {
        // Theirs is newer: keep ours as a copy, take theirs.
        const mine = loadMap(id);
        if (mine) {
          mine.root.text = `${mine.root.text} (copy from this device)`;
          saveMap(newMapId(), mine, here.updated);
        }
        saveMap(id, d.map, d.updated);
        state[id] = { sha: d.sha, updated: d.updated };
        result.downloaded += 1;
      } else {
        const mine = loadMap(id);
        if (mine) {
          const copy = d.map;
          copy.root.text = `${copy.root.text} (copy from other device)`;
          saveMap(newMapId(), copy, d.updated);
          const sha = await upload(s, id, mine, here.updated, r.sha);
          state[id] = { sha, updated: here.updated };
          result.uploaded += 1;
        }
      }
      result.conflicts += 1;
    } else if (remoteChanged) {
      const d = await download(s, id);
      saveMap(id, d.map, d.updated);
      state[id] = { sha: d.sha, updated: d.updated };
      result.downloaded += 1;
    } else if (localChanged) {
      const mine = loadMap(id);
      if (mine) {
        const sha = await upload(s, id, mine, here.updated, r.sha);
        state[id] = { sha, updated: here.updated };
        result.uploaded += 1;
      }
    }
    setState(state);
  }

  // Maps only on this device.
  for (const [id, here] of local) {
    if (remote.has(id)) continue;
    if (state[id]) {
      // Deleted on the other device.
      deleteMap(id, false);
      delete state[id];
      result.deleted += 1;
      continue;
    }
    const mine = loadMap(id);
    if (!mine) continue;
    const sha = await upload(s, id, mine, here.updated);
    state[id] = { sha, updated: here.updated };
    result.uploaded += 1;
    setState(state);
  }

  setState(state);
  return result;
}
