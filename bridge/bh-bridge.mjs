#!/usr/bin/env node
// bh-bridge — terminal bridge for browser-annotations.
//
// Answers two questions for the extension:
//   POST /origin {url}        → which tmux pane printed this URL? (the one you clicked it in)
//   POST /send   {pane, text} → paste the notes into that pane and press Enter (prompt submit)
//
// Origin = the tmux pane whose history (`capture-pane -J`, wrapped lines joined) contains
// the tab's URL; ties go to the pane you looked at most recently. Claude Code sessions are
// labelled from ~/.claude/sessions/<pid>.json ({ tmux: "sess:@win.%pane", name }).
//
// Security: a page you visit can reach localhost, and /send types into a Claude session.
// So every request needs the X-BH-Bridge header (a cross-origin page can't send it without a
// CORS preflight, which we never grant), a localhost Host header (blocks DNS rebinding), and
// no web Origin. /send only targets panes running an agent CLI, never a plain shell.
//
// No dependencies. Node ≥ 18. Run: node bridge/bh-bridge.mjs  (BH_BRIDGE_PORT, default 47777)

import http from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const run = promisify(execFile);
const PORT = Number(process.env.BH_BRIDGE_PORT || 47777);
const HOST = "127.0.0.1";
const SESSIONS_DIR = path.join(os.homedir(), ".claude", "sessions");
const AGENT_CMDS = /^(claude|codex)$/;
const HISTORY_LINES = 5000;
const SEP = "\t";

async function tmux(args, input) {
  if (input == null) return (await run("tmux", args, { maxBuffer: 32 << 20 })).stdout;
  return new Promise((resolve, reject) => {
    const p = execFile("tmux", args, (err, out) => (err ? reject(err) : resolve(out)));
    p.stdin.end(input);
  });
}

// ---------- panes ----------
const PANE_FMT = ["pane_id", "session_name", "window_index", "window_name", "pane_index",
  "pane_title", "pane_current_command", "pane_current_path", "window_activity", "window_id"];

async function listPanes() {
  const out = await tmux(["list-panes", "-a", "-F", PANE_FMT.map((k) => `#{${k}}`).join(SEP)]);
  const panes = out.trim().split("\n").filter(Boolean).map((line) => {
    const v = line.split(SEP), o = {};
    PANE_FMT.forEach((k, i) => (o[k] = v[i] ?? ""));
    return o;
  });
  // A pane shown by an attached client is "being looked at" — its client_activity is the
  // freshest signal of where you just clicked.
  const seen = {};
  try {
    const cl = await tmux(["list-clients", "-F", `#{client_activity}${SEP}#{pane_id}`]);
    for (const line of cl.trim().split("\n").filter(Boolean)) {
      const [act, id] = line.split(SEP);
      seen[id] = Math.max(seen[id] || 0, Number(act) || 0);
    }
  } catch {}
  const sessions = await claudeSessions();
  const tabs = await tabOrder();
  return panes.map((p) => {
    const s = sessions[p.pane_id];
    const t = tabs.windows[p.window_id];
    return {
      // Tab-bar order: outer session by name, then tab, then the tabs of a nested
      // session (tmux-nest) in place of its wrapper tab, then pane.
      order: t ? t.order * 1000 + Number(p.pane_index || 0) : Number.MAX_SAFE_INTEGER,
      group: t ? t.group : p.session_name,
      tab: t ? t.tab : p.window_index,
      pane: p.pane_id,
      target: `${p.session_name}:${p.window_index}.${p.pane_index}`,
      cmd: p.pane_current_command,
      cwd: p.pane_current_path,
      agent: AGENT_CMDS.test(p.pane_current_command) || !!s,
      name: (s && s.name) || cleanTitle(p.pane_title) || p.window_name,
      status: (s && s.status) || "",
      sessionId: (s && s.sessionId) || "",
      recency: seen[p.pane_id] || Number(p.window_activity) || 0,
    };
  });
}

// Walk the tab bars the way you see them. A tmux-nest wrapper tab (window option @nest_inner
// = inner session id) stands for the inner session's tabs; sessions with @nest_parent are
// only reached through their wrapper. Returns window_id → { order, group, tab: "2›4" }.
async function tabOrder() {
  const windows = {};
  let rows = [];
  try {
    rows = (await tmux(["list-windows", "-a", "-F",
      ["session_id", "session_name", "window_index", "window_id", "@nest_inner", "@nest_parent"]
        .map((k) => `#{${k}}`).join(SEP)])).trim().split("\n").filter(Boolean);
  } catch { return { windows }; }
  const bySession = new Map();
  for (const r of rows) {
    const [sid, sname, idx, wid, inner, parent] = r.split(SEP);
    if (!bySession.has(sid)) bySession.set(sid, { sid, sname, nested: !!parent, wins: [] });
    bySession.get(sid).wins.push({ idx: Number(idx), wid, inner });
  }
  let n = 0;
  const seen = new Set();
  const walk = (sess, group, prefix) => {
    if (!sess || seen.has(sess.sid)) return;
    seen.add(sess.sid);
    for (const w of sess.wins.sort((a, b) => a.idx - b.idx)) {
      const tab = prefix ? prefix + "›" + w.idx : String(w.idx);
      if (w.inner && bySession.has(w.inner)) walk(bySession.get(w.inner), group, tab);
      else if (!windows[w.wid]) windows[w.wid] = { order: n++, group, tab };
    }
  };
  const all = [...bySession.values()].sort((a, b) => a.sname.localeCompare(b.sname));
  for (const s of all) if (!s.nested) walk(s, s.sname, "");
  for (const s of all) walk(s, s.sname, ""); // nested sessions whose wrapper is gone
  return { windows };
}

// Claude Code sets the pane title to "<spinner> <task name>"; drop the spinner glyph.
function cleanTitle(t) {
  t = (t || "").replace(/^[^\p{L}\p{N}~/]+/u, "").trim();
  return /^[\w.-]+@[\w.-]+:/.test(t) ? "" : t; // "user@host:~/dir" is a shell prompt, not a name
}

// Live Claude Code sessions keyed by pane id. Files are named <pid>.json; skip dead pids
// before reading so a few hundred stale files cost nothing.
async function claudeSessions() {
  const map = {};
  let files = [];
  try { files = await readdir(SESSIONS_DIR); } catch { return map; }
  await Promise.all(files.filter((f) => /^\d+\.json$/.test(f)).map(async (f) => {
    const pid = Number(f.slice(0, -5));
    try { process.kill(pid, 0); } catch (e) { if (e.code !== "EPERM") return; }
    try {
      const s = JSON.parse(await readFile(path.join(SESSIONS_DIR, f), "utf8"));
      const m = /\.(%\d+)$/.exec(s.tmux || "");
      if (m) map[m[1]] = s;
    } catch {}
  }));
  return map;
}

// ---------- URL → pane ----------
// Needles from strongest to weakest: exact URL, origin+path, host:port. A redirect
// (/ → /login) still matches on host:port.
function needles(raw) {
  let u;
  try { u = new URL(raw); } catch { return []; }
  if (!/^https?:$/.test(u.protocol)) return [];
  const strip = (s) => s.replace(/\/+$/, "");
  const list = [
    strip(u.href),
    strip(u.origin + u.pathname),
    strip(u.host + u.pathname),
    u.host,
  ];
  return [...new Set(list.filter((n) => n && n.length >= 4))];
}

async function capture(pane) {
  try { return await tmux(["capture-pane", "-p", "-J", "-S", `-${HISTORY_LINES}`, "-t", pane]); }
  catch { return ""; }
}

// ---------- PR → pane ----------
// On a GitHub PR page the URL is a weak signal (any session that mentioned the PR has it).
// The session to send review comments to is the one whose worktree is on the PR's head branch.
const prBranchCache = new Map();
async function prBranch(pr) {
  if (!pr || !/^[\w.-]+\/[\w.-]+$/.test(pr.repo || "") || !/^\d+$/.test(String(pr.num || ""))) return "";
  if (pr.branch) return String(pr.branch);
  const key = pr.repo + "#" + pr.num;
  if (prBranchCache.has(key)) return prBranchCache.get(key);
  let b = "";
  try {
    b = (await run("gh", ["pr", "view", String(pr.num), "-R", pr.repo, "--json", "headRefName", "-q", ".headRefName"], { timeout: 8000 })).stdout.trim();
  } catch {}
  if (b) prBranchCache.set(key, b);
  return b;
}
async function git(cwd, args) {
  try { return (await run("git", ["-C", cwd, ...args], { timeout: 3000 })).stdout.trim(); } catch { return ""; }
}
async function onBranch(p, branch, repo) {
  if (!p.cwd || (await git(p.cwd, ["branch", "--show-current"])) !== branch) return false;
  return (await git(p.cwd, ["remote", "-v"])).toLowerCase().includes(repo.toLowerCase());
}

const byTab = (list) => list.slice().sort((a, b) => a.order - b.order);

async function findOrigin(url, pr) {
  const panes = await listPanes();
  const branch = await prBranch(pr);
  if (branch) {
    const agents = panes.filter((p) => p.agent).sort((a, b) => b.recency - a.recency);
    const flags = await Promise.all(agents.map((p) => onBranch(p, branch, pr.repo)));
    const hits = agents.filter((_, i) => flags[i]);
    if (hits.length) return { best: { ...hits[0], via: "branch" }, branch, matches: hits.map((h) => h.pane), panes: byTab(agents) };
  }
  const ns = needles(url);
  if (!ns.length) return { best: null, panes: byTab(panes.filter((p) => p.agent)) };
  // Agent panes first; fall back to every pane only when no agent pane printed the URL.
  const scan = async (cands) => {
    const hits = await Promise.all(cands.map(async (p) => {
      const text = await capture(p.pane);
      const i = ns.findIndex((n) => text.includes(n));
      return i < 0 ? null : { ...p, strength: ns.length - i };
    }));
    return hits.filter(Boolean)
      .sort((a, b) => b.strength - a.strength || b.recency - a.recency);
  };
  let hits = await scan(panes.filter((p) => p.agent));
  if (!hits.length) hits = await scan(panes.filter((p) => !p.agent));
  const best = hits[0] || null;
  return { best, matches: hits.map((h) => h.pane), panes: byTab(panes.filter((p) => p.agent)) };
}

// ---------- send ----------
async function sendToPane(pane, text) {
  if (!/^%\d+$/.test(pane)) throw httpError(400, "bad pane id");
  if (!text || !text.trim()) throw httpError(400, "empty text");
  const p = (await listPanes()).find((x) => x.pane === pane);
  if (!p) throw httpError(404, "pane not found: " + pane);
  // Never type a prompt into a shell — Enter would run it as commands.
  if (!p.agent) throw httpError(409, `pane ${pane} runs "${p.cmd}", not an agent CLI`);
  const buf = "bh-anno-" + process.pid + "-" + Date.now();
  await tmux(["load-buffer", "-b", buf, "-"], text);
  // -p: bracketed paste (the TUI takes it as one block) · -r: keep newlines as LF, not CR
  await tmux(["paste-buffer", "-p", "-r", "-d", "-b", buf, "-t", pane]);
  // Give the TUI a beat to finish the paste before submitting it.
  await new Promise((r) => setTimeout(r, 250));
  await tmux(["send-keys", "-t", pane, "Enter"]);
  return { ok: true, pane, name: p.name, target: p.target, state: await runState(pane, p.status) };
}

// Did the session pick the prompt up? "queued" = it was already working (the prompt waits its
// turn), "running" = it went busy after our Enter, "sent" = no session status to confirm with.
async function runState(pane, before) {
  if (before === "busy") return "queued";
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 300));
    const s = (await claudeSessions())[pane];
    if (!s) return "sent";
    if (s.status === "busy") return "running";
  }
  return "sent";
}

// ---------- http ----------
function httpError(code, msg) { const e = new Error(msg); e.code = code; return e; }

function guard(req) {
  const host = (req.headers.host || "").toLowerCase();
  if (host !== `127.0.0.1:${PORT}` && host !== `localhost:${PORT}`) throw httpError(403, "bad host");
  if (req.url === "/health") return;
  if (req.headers["x-bh-bridge"] !== "1") throw httpError(403, "missing X-BH-Bridge header");
  const origin = req.headers.origin;
  if (origin && !origin.startsWith("chrome-extension://")) throw httpError(403, "web origins not allowed");
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (c) => { body += c; if (body.length > 2 << 20) reject(httpError(413, "too large")); });
    req.on("end", () => { try { resolve(body ? JSON.parse(body) : {}); } catch { reject(httpError(400, "bad json")); } });
  });
}

const server = http.createServer(async (req, res) => {
  const reply = (code, obj) => {
    res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(obj));
  };
  try {
    guard(req);
    if (req.method === "GET" && req.url === "/health") return reply(200, { ok: true, port: PORT });
    if (req.method !== "POST") throw httpError(405, "POST only");
    const body = await readJson(req);
    if (req.url === "/origin") return reply(200, await findOrigin(String(body.url || ""), body.pr));
    if (req.url === "/panes") return reply(200, { panes: (await listPanes()).filter((p) => p.agent) });
    if (req.url === "/send") {
      const r = await sendToPane(String(body.pane || ""), String(body.text || ""));
      console.log(new Date().toISOString(), "sent", r.target, r.name, (body.text || "").length + " chars");
      return reply(200, r);
    }
    throw httpError(404, "not found");
  } catch (e) {
    reply(typeof e.code === "number" ? e.code : 500, { error: e.message });
  }
});

server.listen(PORT, HOST, () => console.log(`bh-bridge listening on http://${HOST}:${PORT}`));
