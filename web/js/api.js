// Talks to the backend. The login token lives in localStorage; every call sends it as a Bearer header.

// Backend address comes from config.js (window.AUTORESUME_CONFIG.API_BASE). Empty = same origin (backend serves the web app).
const CFG = (typeof window !== 'undefined' && window.AUTORESUME_CONFIG) || {};
export const API_BASE = String(CFG.API_BASE || '').trim().replace(/\/+$/, '');
const API = API_BASE + '/api';

const TOKEN = 'autoresume_token';
const USER = 'autoresume_user';

export const session = {
  get token() { try { return localStorage.getItem(TOKEN) || ''; } catch { return ''; } },
  get user() { try { return JSON.parse(localStorage.getItem(USER) || 'null'); } catch { return null; } },
  set(token, user) { localStorage.setItem(TOKEN, token); localStorage.setItem(USER, JSON.stringify(user)); },
  clear() { localStorage.removeItem(TOKEN); localStorage.removeItem(USER); },
};

export class ApiError extends Error {
  constructor(status, code, message, data) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data || {};
  }
}

/**
 * Guest mode: use everything without an account. Nothing is sent to or kept on the server, and nothing is written to
 * the disk. Resumes live in this browser tab (sessionStorage), so they are gone as soon as the tab or window is closed.
 * (If the browser blocks sessionStorage they live in memory only, which is the same promise with a shorter life.)
 */
const GUEST_FLAG = 'autoresume_guest';
const GUEST_DATA = 'autoresume_guest_data';
const GUEST_MAX = 50; // the same limit as an account
let guestFlagMemory = false;
let guestList = null; // loaded on first use

function guestLoad() {
  if (guestList) return guestList;
  try { guestList = JSON.parse(sessionStorage.getItem(GUEST_DATA) || '[]'); } catch { guestList = []; }
  if (!Array.isArray(guestList)) guestList = [];
  return guestList;
}
function guestSave() {
  try { sessionStorage.setItem(GUEST_DATA, JSON.stringify(guestList || [])); } catch { /* storage full or blocked: keep it in memory */ }
}
const clone = (v) => JSON.parse(JSON.stringify(v));
const guestId = () => 'g' + (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : String(Date.now()) + Math.random().toString(36).slice(2, 12));
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Resume not found.');

export const guest = {
  /** The person chose "continue without an account" in this tab. */
  get enabled() { try { return sessionStorage.getItem(GUEST_FLAG) === '1'; } catch { return guestFlagMemory; } },
  /** Guest mode is on and nobody is logged in. A real login always wins. */
  get active() { return this.enabled && !session.token; },
  enter() { guestFlagMemory = true; try { sessionStorage.setItem(GUEST_FLAG, '1'); } catch { /* memory only */ } },
  /** Leaves guest mode and erases every guest resume. */
  exit() {
    guestFlagMemory = false; guestList = [];
    try { sessionStorage.removeItem(GUEST_FLAG); sessionStorage.removeItem(GUEST_DATA); } catch { /* nothing to remove */ }
  },
  get count() { return guestLoad().length; },
  /** A copy of the guest resumes, newest first (used to move them into an account after login). */
  snapshot() { return clone(guestLoad()).sort((a, b) => (b.clientUpdatedAt || 0) - (a.clientUpdatedAt || 0)); },

  list: () => ({ resumes: guest.snapshot() }),
  get(id) {
    const r = guestLoad().find((x) => x.id === id);
    if (!r) throw notFound();
    return { resume: clone(r) };
  },
  create(body) {
    const list = guestLoad();
    if (body.clientRef) { const same = list.find((x) => x.clientRef === body.clientRef); if (same) return { resume: clone(same) }; }
    if (list.length >= GUEST_MAX) throw new ApiError(400, 'LIMIT', `You can keep up to ${GUEST_MAX} resumes. Delete one first.`);
    const now = new Date().toISOString();
    const r = { id: guestId(), name: String(body.name || 'My resume').slice(0, 120), data: clone(body.data || {}), clientRef: body.clientRef || null, pdf: null,
      clientUpdatedAt: Number(body.clientUpdatedAt) || Date.now(), createdAt: now, updatedAt: now };
    list.push(r); guestSave();
    return { resume: clone(r) };
  },
  update(id, body) {
    const r = guestLoad().find((x) => x.id === id);
    if (!r) throw notFound();
    if (body.name !== undefined) r.name = String(body.name).slice(0, 120);
    if (body.data !== undefined) r.data = clone(body.data);
    r.clientUpdatedAt = Number(body.clientUpdatedAt) || Date.now();
    r.updatedAt = new Date().toISOString();
    guestSave();
    return { resume: clone(r) };
  },
  remove(id) {
    const list = guestLoad();
    const i = list.findIndex((x) => x.id === id);
    if (i < 0) throw notFound();
    list.splice(i, 1); guestSave();
    return { ok: true };
  },
};

async function request(method, path, body, auth = true) {
  let res;
  try {
    const binary = body instanceof Uint8Array; // a PDF file is sent as it is, everything else as JSON
    res = await fetch(API + path, {
      method,
      headers: { 'Content-Type': binary ? 'application/pdf' : 'application/json', ...(auth && session.token ? { Authorization: 'Bearer ' + session.token } : {}) },
      body: body === undefined ? undefined : binary ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Cannot reach the server. Check your internet connection.');
  }
  let data = {};
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    if (res.status === 401 && auth && session.token && data.error === 'UNAUTHORIZED') {
      session.clear();
      window.dispatchEvent(new Event('auth:expired'));
    }
    throw new ApiError(res.status, data.error || 'ERROR', data.message || 'Something went wrong.', data);
  }
  return data;
}

/**
 * Streams an AI answer (server-sent events). `onText` gets the full answer so far each time it grows.
 * Resolves with the final event ({text, model, newNumbers, ...}) or throws ApiError. `signal` cancels it.
 */
async function stream(path, body, onText, signal) {
  let res;
  try {
    res = await fetch(API + path, { method: 'POST', signal, headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...(session.token ? { Authorization: 'Bearer ' + session.token } : {}) }, body: JSON.stringify({ ...body, stream: true }) });
  } catch (e) {
    if (e && e.name === 'AbortError') throw e;
    throw new ApiError(0, 'NETWORK', 'Cannot reach the server. Check your internet connection.');
  }
  if (!res.ok) {
    let data = {};
    try { data = await res.json(); } catch { /* empty */ }
    if (res.status === 401 && data.error === 'UNAUTHORIZED') { session.clear(); window.dispatchEvent(new Event('auth:expired')); }
    throw new ApiError(res.status, data.error || 'ERROR', data.message || 'Something went wrong.', data);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let done = null;
  const handle = (block) => {
    let event = 'message';
    let data = '';
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data += line.slice(5).trim();
    }
    if (!data) return;
    let j;
    try { j = JSON.parse(data); } catch { return; }
    if (event === 'text') onText && onText(j.text || '');
    else if (event === 'done') done = j;
    else if (event === 'error') throw new ApiError(502, j.error || 'ERROR', j.message || 'The AI did not answer.', j);
  };
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    buffer += decoder.decode(value, { stream: true });
    let i;
    while ((i = buffer.indexOf('\n\n')) >= 0) { handle(buffer.slice(0, i)); buffer = buffer.slice(i + 2); }
  }
  if (buffer.trim()) handle(buffer);
  if (!done) throw new ApiError(502, 'EMPTY', 'The AI sent an empty answer. Tap Retry.');
  return done;
}

export const api = {
  register: (name, email, password) => request('POST', '/auth/register', { name, email, password }, false),
  verify: (email, code) => request('POST', '/auth/verify', { email, code }, false),
  resend: (email) => request('POST', '/auth/resend', { email }, false),
  login: (email, password) => request('POST', '/auth/login', { email, password }, false),
  forgot: (email) => request('POST', '/auth/forgot', { email }, false),
  reset: (email, code, password) => request('POST', '/auth/reset', { email, code, password }, false),
  deleteAccount: (password) => request('DELETE', '/auth/me', { password }),
  // Resumes: on the server for an account, in this tab only for a guest (see `guest` above).
  listResumes: () => (guest.active ? Promise.resolve().then(() => guest.list()) : request('GET', '/resumes')),
  getResume: (id) => (guest.active ? Promise.resolve().then(() => guest.get(id)) : request('GET', '/resumes/' + encodeURIComponent(id))),
  createResume: (body) => (guest.active ? Promise.resolve().then(() => guest.create(body)) : request('POST', '/resumes', body)),
  updateResume: (id, body) => (guest.active ? Promise.resolve().then(() => guest.update(id, body)) : request('PUT', '/resumes/' + encodeURIComponent(id), body)),
  deleteResume: (id) => (guest.active ? Promise.resolve().then(() => guest.remove(id)) : request('DELETE', '/resumes/' + encodeURIComponent(id))),
  uploadPdf: (id, bytes) => request('PUT', '/resumes/' + encodeURIComponent(id) + '/pdf', bytes),
  // AI (the NVIDIA key stays on the server). Each takes the resume's data; pass an AbortSignal to cancel.
  aiStatus: () => request('GET', '/ai/status'),
  aiTest: () => request('POST', '/ai/test', {}),
  aiAssist: (body, onText, signal) => stream('/ai/assist', body, onText, signal),
  aiAsk: (body, onText, signal) => stream('/ai/ask', body, onText, signal),
  aiAtsAdvice: (body, onText, signal) => stream('/ai/ats-advice', body, onText, signal),
  aiCoverLetter: (body) => request('POST', '/ai/cover-letter', body),
  deletePdf: (id) => request('DELETE', '/resumes/' + encodeURIComponent(id) + '/pdf'),
};
