/* browser-annotations — visual web annotation overlay for AI coding workflows.
 *
 * Click elements on a page, write notes; copy them as markdown your AI coding
 * agent (Claude Code, Cursor, Codex) can read and act on.
 * Or select a run of TEXT and note it — a content annotation anchored by the
 * quoted text + surrounding context (W3C TextQuoteSelector style), for
 * reviewing generated content: ask the agent to verify, expand or fix a claim.
 *
 * Loaded by the Chrome extension (toolbar / Alt+Shift+A) as a content script,
 * or paste this file into the DevTools console standalone.
 *
 * No build step, no framework, CSP-safe, idempotent. Annotations persist in
 * localStorage per route; the panel's Copy button (or Alt+Shift+C) puts them on
 * the clipboard. Read them programmatically via JSON.stringify(window.__bhAnno.items).
 *
 * Public API: window.__bhAnno = { items[], markdown(), json(), copy(), copyJson(),
 *   copyPrompt(), clear(), activate(), destroy(), mode }.
 * MIT License.
 */
(function () {
  var NS = "__bhAnno";
  if (window[NS] && window[NS].ready) { try { window[NS].show(); } catch (e) {} return "browser-annotations: already loaded"; }

  // mode: true = interactive (hover+click capture). Auto-display (bh-open) sets
  // window.__bhAnnoStartMode=false to start passive — pins show, clicks pass through.
  var S = (window[NS] = { installed: true, ready: false, items: [],
    mode: (typeof window.__bhAnnoStartMode === "boolean" ? window.__bhAnnoStartMode : true) });
  // Per-route key (path + hash) so single-page-app navigation re-keys correctly.
  function isPR() { return /(^|\.)github\.com$/.test(location.hostname) && /^\/[^/]+\/[^/]+\/pull\/\d+/.test(location.pathname); }
  function getKey() { return "bh-anno:" + location.pathname + (isPR() ? "" : location.hash); }
  try { var saved = localStorage.getItem(getKey()); if (saved) S.items = JSON.parse(saved) || []; } catch (e) {}
  var seq = S.items.reduce(function (m, a) { return Math.max(m, a.id || 0); }, 0);
  // Running as the extension (vs console-paste standalone)? Gates the terminal bridge and
  // the "open shortcuts page" link, which both need the background worker.
  var _isExt = !!(typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id);

  function save() { try { localStorage.setItem(getKey(), JSON.stringify(S.items)); } catch (e) {} }
  function cssEsc(s) { return (window.CSS && CSS.escape) ? CSS.escape(s) : String(s).replace(/[^\w-]/g, "\\$&"); }
  function isUniq(sel) { try { return document.querySelectorAll(sel).length === 1; } catch (e) { return false; } }
  // className as a string (SVG exposes SVGAnimatedString, not a string) → trimmed token list.
  function classOf(t) { return (t && typeof t.className === "string") ? t.className : (t && t.getAttribute ? (t.getAttribute("class") || "") : ""); }
  function clsTokens(s) { s = (s || "").trim(); return s ? s.split(/\s+/) : []; }

  // Shortest unique CSS selector: #id fast-path, then nth-of-type path (short-circuits when unique).
  function selectorFor(el) {
    if (!el || el.nodeType !== 1) return "";
    if (el.id && isUniq("#" + cssEsc(el.id))) return "#" + cssEsc(el.id);
    var parts = [], node = el;
    while (node && node.nodeType === 1 && node.tagName.toLowerCase() !== "html") {
      if (node.id) { parts.unshift("#" + cssEsc(node.id)); break; }
      var tag = node.tagName.toLowerCase(), nth = 1, sib = node;
      while ((sib = sib.previousElementSibling)) if (sib.tagName === node.tagName) nth++;
      var same = 0, p = node.parentElement;
      if (p) for (var i = 0; i < p.children.length; i++) if (p.children[i].tagName === node.tagName) same++;
      parts.unshift(same > 1 ? tag + ":nth-of-type(" + nth + ")" : tag);
      var cand = parts.join(" > ");
      if (isUniq(cand)) return cand;
      node = node.parentElement;
    }
    return parts.join(" > ");
  }

  // ---------- styles ----------
  var Z = 2147483600;
  var FONT = "ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,sans-serif";
  var MONO = "ui-monospace,SFMono-Regular,Menlo,monospace";
  // ChatGPT-inspired palette: dark neutral surfaces + OpenAI green accent.
  var ACCENT = "#10A37F", ACCENT_H = "#1AB68C";
  var BG = "#212121", HDR = "#171717", SURF = "#2f2f2f";
  var TXT = "#ECECEC", MUT = "#9b9b9b";
  var BORD = "rgba(255,255,255,.10)", BORD_S = "rgba(255,255,255,.06)";
  var st = document.createElement("style");
  st.setAttribute("data-bh-ui", "1");
  st.textContent =
    // motion ("feelings") — gentle entrance + press feedback, disabled for reduced-motion
    "@keyframes bh-rise{from{opacity:0;transform:translateY(10px) scale(.98)}to{opacity:1;transform:none}}" +
    "@keyframes bh-pop{from{opacity:0;transform:translateY(6px) scale(.97)}to{opacity:1;transform:none}}" +
    "@keyframes bh-fade{from{opacity:0}to{opacity:1}}" +
    "@media (prefers-reduced-motion:reduce){[data-bh-ui],[data-bh-ui] *{animation:none!important;transition-duration:.01ms!important}}" +
    "[data-bh-ui],[data-bh-ui] *{box-sizing:border-box;font-family:" + FONT + ";-webkit-font-smoothing:antialiased}" +
    "#bh-hl{position:fixed;z-index:" + Z + ";pointer-events:none;border:2px solid " + ACCENT + ";background:rgba(16,163,127,.12);border-radius:6px;transition:all .06s ease;display:none}" +
    "#bh-hl-tag{position:absolute;top:-22px;left:-2px;background:" + ACCENT + ";color:#fff;font:600 11px/1 " + MONO + ";padding:3px 7px;border-radius:6px;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,.35)}" +
    ".bh-pin{position:absolute;z-index:" + (Z + 1) + ";min-width:22px;height:22px;padding:0 6px;background:" + ACCENT + ";color:#fff;font:700 12px/22px " + FONT + ";text-align:center;border-radius:999px;box-shadow:0 2px 8px rgba(0,0,0,.45);cursor:pointer;pointer-events:auto;transition:transform .12s ease,box-shadow .12s ease,background .12s ease}" +
    ".bh-pin:hover{transform:scale(1.18);background:" + ACCENT_H + ";box-shadow:0 4px 14px rgba(16,163,127,.5)}" +
    "#bh-input{position:fixed;z-index:" + (Z + 3) + ";right:auto;bottom:auto;height:auto;margin:0;overflow:visible;width:320px;background:" + BG + ";color:" + TXT + ";border:1px solid " + BORD + ";border-radius:16px;padding:14px;box-shadow:0 16px 48px rgba(0,0,0,.55),0 0 0 1px " + BORD_S + ";display:none;animation:bh-pop .16s ease both}" +
    "#bh-input .bh-ihead{display:flex;align-items:center;gap:8px;margin:-14px -14px 10px;padding:9px 14px;background:" + HDR + ";border-bottom:1px solid " + BORD + ";border-radius:16px 16px 0 0;cursor:move;user-select:none}" +
    "#bh-input .bh-badge{font:700 10px/1 " + FONT + ";letter-spacing:.08em;text-transform:uppercase;color:#fff;background:" + ACCENT + ";padding:4px 9px;border-radius:999px}" +
    "#bh-input .bh-badge.c{background:#3b82f6}" +
    "#bh-input .bh-grip{flex:1;text-align:right;color:" + MUT + ";font:600 10px/1 " + FONT + ";letter-spacing:.06em}" +
    "#bh-input textarea{width:100%;height:76px;resize:vertical;background:" + SURF + ";color:" + TXT + ";border:1px solid transparent;border-radius:12px;padding:10px 12px;font:14px/1.45 " + FONT + ";outline:none;transition:border-color .15s ease,background .15s ease}" +
    "#bh-input textarea:focus{border-color:" + ACCENT + ";background:#262626}" +
    "#bh-input textarea::placeholder{color:#8e8e8e}" +
    "#bh-input .bh-sel{font:11px/1.3 " + MONO + ";color:" + MUT + ";margin-bottom:8px;word-break:break-all;max-height:34px;overflow:auto}" +
    "#bh-input .bh-row{display:flex;gap:8px;margin-top:10px;justify-content:flex-end}" +
    ".bh-btn{cursor:pointer;border:1px solid transparent;border-radius:999px;font:600 12px/1 " + FONT + ";padding:9px 14px;transition:background .15s ease,color .15s ease,border-color .15s ease,transform .08s ease}" +
    ".bh-btn:active{transform:translateY(1px)}" +
    ".bh-btn.p{background:" + ACCENT + ";color:#fff}.bh-btn.p:hover{background:" + ACCENT_H + "}" +
    ".bh-btn.s{background:transparent;color:" + MUT + ";border-color:" + BORD + "}.bh-btn.s:hover{background:" + SURF + ";color:" + TXT + "}" +
    "#bh-panel{position:fixed;top:auto;left:auto;right:16px;bottom:16px;margin:0;z-index:" + (Z + 2) + ";width:336px;max-height:48vh;min-width:280px;min-height:150px;max-width:96vw;resize:both;display:flex;flex-direction:column;background:" + BG + ";color:" + TXT + ";border:1px solid " + BORD + ";border-radius:18px;box-shadow:0 18px 56px rgba(0,0,0,.55),0 0 0 1px " + BORD_S + ";overflow:hidden;animation:bh-rise .24s cubic-bezier(.22,1,.36,1) both}" +
    "#bh-panel .h{cursor:move;user-select:none;display:flex;align-items:center;gap:8px;padding:13px 14px;background:" + HDR + ";border-bottom:1px solid " + BORD + "}" +
    "#bh-panel .h .dot{width:8px;height:8px;border-radius:50%;background:" + ACCENT + ";flex:0 0 auto;box-shadow:0 0 0 3px rgba(16,163,127,.18)}" +
    "#bh-panel .h .ttl{font:600 14px/1 " + FONT + ";letter-spacing:.2px;white-space:nowrap;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}" +
    "#bh-panel .h button{flex:0 0 auto;cursor:pointer;border:1px solid " + BORD + ";background:transparent;color:" + MUT + ";border-radius:999px;font:600 11px/1 " + FONT + ";padding:7px 11px;letter-spacing:.2px;transition:background .15s ease,color .15s ease,border-color .15s ease,transform .08s ease}" +
    "#bh-panel .h button.bh-x{border:0;padding:6px 7px;font-size:13px;margin-left:-4px}" +
    "#bh-panel .h button:hover{background:" + SURF + ";color:" + TXT + "}" +
    "#bh-panel .h button:active{transform:translateY(1px)}" +
    "#bh-panel .h button:first-of-type{background:" + ACCENT + ";color:#fff;border-color:transparent}" +
    "#bh-panel .h button:first-of-type:hover{background:" + ACCENT_H + "}" +
    // terminal bridge row: origin session picker + Apply (hidden when not running as the extension)
    "#bh-term{display:none;align-items:center;gap:8px;padding:8px 10px 8px 14px;border-bottom:1px solid " + BORD + ";background:" + HDR + "}" +
    "#bh-term .g{color:" + ACCENT + ";font:700 13px/1 " + FONT + ";flex:0 0 auto}" +
    "#bh-term .sess{flex:1;min-width:0;text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;background:" + SURF + ";color:" + TXT + ";border:1px solid " + BORD + ";border-radius:999px;padding:6px 10px;font:12px/1.2 " + FONT + ";outline:none;cursor:pointer}" +
    "#bh-term .sess:focus,#bh-term .sess.open{border-color:" + ACCENT + "}" +
    // session picker: search box + sessions in tab-bar order, grouped by outer tmux session
    "#bh-pick{display:none;flex-direction:column;flex:0 0 auto;border-bottom:1px solid " + BORD + ";background:" + HDR + "}" +
    "#bh-pick input{margin:0 10px 8px 14px;background:" + SURF + ";color:" + TXT + ";border:1px solid " + BORD + ";border-radius:999px;padding:6px 10px;font:12px/1.2 " + FONT + ";outline:none}" +
    "#bh-pick input:focus{border-color:" + ACCENT + "}" +
    "#bh-pick .ls{overflow:auto;max-height:min(240px,24vh);padding:0 6px 6px}" +
    "#bh-pick .gr{color:" + MUT + ";font:600 10px/1 " + FONT + ";letter-spacing:.4px;text-transform:uppercase;padding:8px 8px 4px}" +
    "#bh-pick .it{display:flex;gap:8px;align-items:baseline;padding:5px 8px;border-radius:8px;cursor:pointer;font:12px/1.3 " + FONT + ";color:" + TXT + "}" +
    "#bh-pick .it .tb{flex:0 0 auto;color:" + MUT + ";font-variant-numeric:tabular-nums;min-width:34px}" +
    "#bh-pick .it .nm{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
    "#bh-pick .it.sel .nm{color:" + ACCENT + ";font-weight:600}" +
    "#bh-pick .it.act{background:" + SURF + "}" +
    "#bh-pick .none{color:" + MUT + ";font:12px/1.3 " + FONT + ";padding:6px 8px}" +
    "#bh-term .off{flex:1;color:" + MUT + ";font:11px/1.35 " + FONT + ";cursor:pointer}#bh-term .off:hover{color:" + TXT + "}" +
    "#bh-term .bh-btn{padding:7px 12px;flex:0 0 auto}" +
    "#bh-list .it.sent{opacity:.45}" +
    "#bh-list .it .tag{display:inline-block;margin-left:6px;color:" + ACCENT + ";font:600 10px/1 " + FONT + ";letter-spacing:.06em;text-transform:uppercase}" +
    ".bh-pin.sent{opacity:.35}" +
    "#bh-list{overflow:auto;padding:8px;flex:1;min-height:0}" +
    "#bh-list::-webkit-scrollbar{width:8px}#bh-list::-webkit-scrollbar-thumb{background:rgba(255,255,255,.12);border-radius:8px}" +
    "#bh-list .empty{padding:18px 12px;color:" + MUT + ";font:13px/1.8 " + FONT + ";text-align:left}" +
    "#bh-list .it{display:flex;gap:10px;padding:11px 8px;border-bottom:1px solid " + BORD_S + ";font:13px/1.4 " + FONT + ";border-radius:10px;transition:background .12s ease;animation:bh-fade .18s ease both}" +
    "#bh-list .it:hover{background:rgba(255,255,255,.04)}" +
    "#bh-list .it:last-child{border-bottom:none}" +
    "#bh-list .it .n{flex:0 0 auto;width:20px;height:20px;border-radius:999px;background:" + ACCENT + ";color:#fff;font:700 11px/20px " + FONT + ";text-align:center}" +
    "#bh-list .it .b{flex:1;min-width:0}" +
    "#bh-list .it .s{color:" + MUT + ";font:10px/1.35 " + MONO + ";word-break:break-all;margin-top:3px}" +
    "#bh-list .it .x{cursor:pointer;color:#6e6e6e;flex:0 0 auto;transition:color .12s ease}#bh-list .it .x:hover{color:" + ACCENT + "}" +
    "#bh-panel .f{padding:10px 14px;border-top:1px solid " + BORD + ";font:11px/1.3 " + FONT + ";color:" + MUT + ";display:flex;justify-content:space-between;gap:8px;background:" + HDR + "}" +
    "#bh-panel .f .lk{cursor:pointer;color:" + MUT + ";transition:color .12s ease}#bh-panel .f .lk:hover{color:" + ACCENT + "}" +
    "#bh-help{display:none;flex:1;overflow:auto;padding:10px 12px}" +
    "#bh-help .sec{color:" + MUT + ";font:600 10px/1 " + FONT + ";letter-spacing:.08em;text-transform:uppercase;margin:12px 2px 6px}" +
    "#bh-help .sec:first-child{margin-top:2px}" +
    "#bh-help .r{display:flex;align-items:center;gap:10px;padding:5px 2px}" +
    "#bh-help .r .lbl{flex:1;color:" + TXT + ";font:13px/1.3 " + FONT + "}" +
    "#bh-help kbd{flex:0 0 auto;background:" + SURF + ";color:" + TXT + ";border:1px solid " + BORD + ";border-bottom-width:2px;border-radius:6px;padding:3px 7px;font:600 11px/1 " + MONO + ";white-space:nowrap}" +
    "#bh-help .tip{margin-top:12px;padding-top:9px;border-top:1px solid " + BORD_S + ";color:" + MUT + ";font:11px/1.45 " + FONT + ";word-break:break-word}" +
    "#bh-help .tip .lnk{color:" + ACCENT + ";cursor:pointer;text-decoration:underline;text-underline-offset:2px;word-break:break-all}" +
    "#bh-help .tip .lnk:hover{color:" + ACCENT_H + "}" +
    // content (text-selection) notes — painted via the CSS Custom Highlight API (no DOM mutation)
    "::highlight(bh-anno-text){background:rgba(16,163,127,.30)}";

  // ---------- element helpers ----------
  function el(tag, attrs) { var n = document.createElement(tag); n.setAttribute("data-bh-ui", "1"); if (attrs) for (var k in attrs) n.setAttribute(k, attrs[k]); return n; }
  function btn(txt, cls) { var b = document.createElement("button"); b.className = "bh-btn " + cls; b.setAttribute("data-bh-ui", "1"); b.textContent = txt; return b; }
  function isUI(n) { return n && n.closest && n.closest("[data-bh-ui]"); }

  // ---------- build UI ----------
  var hl = el("div", { id: "bh-hl" }); hl.appendChild(el("div", { id: "bh-hl-tag" }));

  var input = el("div", { id: "bh-input", popover: "manual" });
  // header: kind badge (Design = element note, Content = text note) + drag handle
  var inHead = el("div", { class: "bh-ihead" });
  var inBadge = el("span", { class: "bh-badge" });
  var inGrip = el("span", { class: "bh-grip" }); inGrip.textContent = "⠿ drag";
  inHead.appendChild(inBadge); inHead.appendChild(inGrip);
  var inSel = el("div", { class: "bh-sel" }), inTa = document.createElement("textarea");
  inTa.setAttribute("data-bh-ui", "1"); inTa.placeholder = "Note for this element…";
  var inRow = el("div", { class: "bh-row" });
  var bSave = btn("Save", "p"), bCancel = btn("Cancel", "s");
  inRow.appendChild(bCancel); inRow.appendChild(bSave);
  input.appendChild(inHead); input.appendChild(inSel); input.appendChild(inTa); input.appendChild(inRow);
  // drag the note box and the panel by their headers
  var _drag = null;
  function onDragStart(e) {
    var n = e.currentTarget === inHead ? input : panel;
    if (e.target.closest("button")) return;
    var r = n.getBoundingClientRect();
    _drag = { n: n, x: e.clientX - r.left, y: e.clientY - r.top };
    e.preventDefault();
  }
  function onDragMove(e) {
    if (!_drag) return;
    placeAt(_drag.n, e.clientX - _drag.x, e.clientY - _drag.y);
  }
  function placeAt(n, x, y) {
    n.style.right = n.style.bottom = "auto";
    n.style.left = Math.max(0, Math.min(x, innerWidth - 80)) + "px";
    n.style.top = Math.max(0, Math.min(y, innerHeight - 40)) + "px";
  }
  function onDragEnd() {
    if (_drag.n === panel) { try { localStorage.setItem(PANEL_POS, JSON.stringify([parseInt(panel.style.left), parseInt(panel.style.top)])); } catch (e) {} }
    _drag = null;
  }
  inHead.addEventListener("mousedown", onDragStart);

  var panel = el("div", { id: "bh-panel", popover: "manual" });
  var ph = el("div", { class: "h" });
  var PANEL_POS = "bh-anno-panel-pos"; // per-site, so a moved panel stays moved
  ph.addEventListener("mousedown", onDragStart);
  try { var _pos = JSON.parse(localStorage.getItem(PANEL_POS)); if (_pos) placeAt(panel, _pos[0], _pos[1]); } catch (e) {}
  // Resize by the bottom-right corner (CSS resize). The panel sits bottom-right by default, so
  // pin its top-left first — otherwise it would grow away from the cursor.
  var PANEL_SIZE = "bh-anno-panel-size", _resizing = false;
  function sizePanel(w, h) { panel.style.width = w + "px"; panel.style.height = h + "px"; panel.style.maxHeight = "92vh"; }
  try { var _sz = JSON.parse(localStorage.getItem(PANEL_SIZE)); if (_sz) sizePanel(_sz[0], _sz[1]); } catch (e) {}
  panel.addEventListener("mousedown", function (e) {
    var r = panel.getBoundingClientRect();
    if (e.clientX < r.right - 18 || e.clientY < r.bottom - 18) return;
    placeAt(panel, r.left, r.top); sizePanel(Math.round(r.width), Math.round(r.height));
    _resizing = true;
  });
  function onResizeEnd() {
    _resizing = false;
    var r = panel.getBoundingClientRect();
    try {
      localStorage.setItem(PANEL_SIZE, JSON.stringify([Math.round(r.width), Math.round(r.height)]));
      localStorage.setItem(PANEL_POS, JSON.stringify([Math.round(r.left), Math.round(r.top)]));
    } catch (e) {}
  }
  var pTitle = el("span", { class: "ttl" });
  var bCopy = document.createElement("button"), bClear = document.createElement("button");
  bCopy.setAttribute("data-bh-ui", "1"); bClear.setAttribute("data-bh-ui", "1");
  bCopy.textContent = "Copy"; bClear.textContent = "Clear";
  ph.appendChild(el("span", { class: "dot" })); ph.appendChild(pTitle);
  ph.appendChild(bCopy); ph.appendChild(bClear);
  // ✕ = same as Alt+Shift+A off: the background removes the overlay and clears the badge,
  // so the next Alt+Shift+A turns it on again. Notes stay saved.
  var bClose = document.createElement("button"); bClose.setAttribute("data-bh-ui", "1");
  bClose.className = "bh-x"; bClose.textContent = "✕"; bClose.title = "Hide (Alt+Shift+A) — notes are kept";
  bClose.onclick = function () {
    var local = function () { try { S.destroy(); } catch (e) {} };
    if (!_isExt) return local();
    try { chrome.runtime.sendMessage({ type: "bh-close" }, function (r) { void chrome.runtime.lastError; if (!r || !r.ok) local(); }); } catch (e) { local(); }
  };
  ph.appendChild(bClose);
  var list = el("div", { id: "bh-list" });

  // Terminal bridge row — "↩ <session you clicked the link in>  [Apply]".
  var term = el("div", { id: "bh-term" });
  var tGlyph = el("span", { class: "g", title: "Notes go back to this terminal session" }); tGlyph.textContent = "↩";
  // tSel stays the state holder (value + onchange); tBtn + bh-pick are what you see.
  var tSel = el("select"); tSel.style.display = "none";
  var tBtn = el("button", { class: "sess", title: "Claude session to apply the notes to (Alt+Shift+P)" });
  var tOff = el("span", { class: "off", title: "Click to retry" });
  tOff.textContent = "Terminal bridge offline — start bh-bridge · retry"; tOff.style.display = "none";
  var bApply = btn("Apply", "p"); bApply.title = "Paste new notes into the session and submit (Alt+Shift+Enter)";
  term.appendChild(tGlyph); term.appendChild(tSel); term.appendChild(tBtn);
  var pick = el("div", { id: "bh-pick" });
  var pQ = el("input", { type: "search", placeholder: "Search sessions — name, tab, folder…", spellcheck: "false" });
  var pList = el("div", { class: "ls" });
  pick.appendChild(pQ); pick.appendChild(pList); term.appendChild(tOff); term.appendChild(bApply);

  // Shortcuts cheatsheet — the footer "? shortcuts" link swaps it in over the list.
  var help = el("div", { id: "bh-help" });
  [
    ["In the browser", [
      ["Toggle annotations on/off", ["Alt+Shift+A"]],
      ["Copy notes (markdown)", ["Alt+Shift+C"]],
      ["Apply notes to the terminal", ["Alt+Shift+Enter"]],
      ["Choose the terminal session", ["Alt+Shift+P"]],
      ["Clear all notes", ["Alt+Shift+X"]]
    ]],
    ["While annotating", [
      ["Element note", ["click it"]],
      ["Content note", ["select text"]],
      ["Save note", ["⌘/Ctrl", "Enter"]],
      ["Cancel note", ["Esc"]]
    ]]
  ].forEach(function (grp) {
    var sec = el("div", { class: "sec" }); sec.textContent = grp[0]; help.appendChild(sec);
    grp[1].forEach(function (row) {
      var r = el("div", { class: "r" });
      var lbl = el("span", { class: "lbl" }); lbl.textContent = row[0]; r.appendChild(lbl);
      row[1].forEach(function (k) { var kb = el("kbd"); kb.textContent = k; r.appendChild(kb); });
      help.appendChild(r);
    });
  });
  var tip = el("div", { class: "tip" });
  tip.appendChild(document.createTextNode("Browser shortcuts are rebindable at "));
  var tipLink = el("span", { class: "lnk", role: "link", tabindex: "0" });
  tipLink.textContent = "chrome://extensions/shortcuts";
  tip.appendChild(tipLink);
  help.appendChild(tip);

  var foot = el("div", { class: "f" });
  var fLeft = document.createElement("span"); fLeft.textContent = "Copy → paste to your agent";
  var FOOT_HINT = "? shortcuts";
  var fRight = document.createElement("span"); fRight.className = "lk"; fRight.textContent = FOOT_HINT;
  foot.appendChild(fLeft); foot.appendChild(fRight);
  panel.appendChild(ph); panel.appendChild(term); panel.appendChild(pick); panel.appendChild(list); panel.appendChild(help); panel.appendChild(foot);

  var pinLayer = el("div", { id: "bh-pins" });
  pinLayer.style.cssText = "position:absolute;top:0;left:0;width:0;height:0;z-index:" + (Z + 1);

  function mount() {
    var b = document.body || document.documentElement;
    var head = document.head || b;
    if (st.parentNode !== head) head.appendChild(st);
    [hl, input, panel, pinLayer].forEach(function (n) { if (n.parentNode !== b) b.appendChild(n); });
    raiseUI();
    render();
  }

  // A native modal <dialog> makes everything outside it inert (no focus, no typing), so the
  // UI must live inside the topmost one; popover keeps it in the top layer, above any z-index.
  function uiHost() {
    var all = [];
    try { all = document.querySelectorAll("dialog:modal"); } catch (e) {} // Chrome < 105
    return all[all.length - 1] || document.body || document.documentElement;
  }
  function raise(n, host) {
    if (n.parentNode !== host) host.appendChild(n); // moving a popover closes it
    try { if (!n.matches(":popover-open")) n.showPopover(); } catch (e) {} // Chrome < 114
  }
  function raiseUI() { var h = uiHost(); raise(panel, h); raise(input, h); }
  // A dialog can take the UI with it when it closes or unmounts.
  function onDialogClose() { setTimeout(raiseUI, 0); }

  // ---------- hover highlight ----------
  function onMove(e) {
    if (!panel.isConnected) raiseUI();
    if (_drag) { onDragMove(e); hl.style.display = "none"; return; }
    if (!S.mode) { hl.style.display = "none"; return; }
    var t = e.target;
    if (isUI(t)) { hl.style.display = "none"; return; }
    var r = t.getBoundingClientRect();
    hl.style.display = "block";
    hl.style.left = r.left + "px"; hl.style.top = r.top + "px";
    hl.style.width = r.width + "px"; hl.style.height = r.height + "px";
    var first = clsTokens(classOf(t))[0];
    hl.firstChild.textContent = t.tagName.toLowerCase() + (t.id ? "#" + t.id : "") + (first ? "." + first : "");
  }

  // ---------- click → capture ----------
  // Source-mapping anchors: real id/class/attrs + a literal opening tag the agent
  // can grep in the codebase (far more reliable than the positional DOM selector).
  // Attrs that exist literally in source across frameworks → great grep targets.
  var _ANCHOR_ATTRS = ["data-testid", "data-test", "data-cy", "data-qa", "name", "for", "href", "aria-label", "alt", "placeholder", "title", "type", "role"];
  // Runtime/framework-generated attr NAMES that never appear in source → noise for grep.
  var _NOISE_ATTR = /^(data-ved|jsaction|jsname|jscontroller|jsmodel|jsdata|jslog|jsshadow|ping|nonce|data-reactid|data-react-checksum|data-reactroot)$/;
  var _NOISE_VUE = /^data-v-[0-9a-f]{6,}$/;                                          // Vue scoped-style hash
  var _NOISE_ARIA = /^aria-(owns|controls|describedby|labelledby|activedescendant)$/; // runtime-generated id refs
  function isNoiseAttr(n) { return _NOISE_ATTR.test(n) || _NOISE_VUE.test(n) || _NOISE_ARIA.test(n); }
  function attrsOf(t) {
    var o = {};
    if (t.attributes) for (var i = 0; i < t.attributes.length; i++) {
      var a = t.attributes[i], n = a.name;
      if (n === "style" || n === "class" || n === "id" || isNoiseAttr(n)) continue;
      o[n] = (a.value || "").slice(0, 120);
    }
    return o;
  }
  // A class is "generated" (build hash) when it won't be found literally in source.
  function isHashClass(c) {
    if (!c) return true;
    if (/^(css-|sc-)/.test(c)) return true;                        // emotion / styled-components
    if (/__[A-Za-z0-9]{4,}$/.test(c)) return true;                 // CSS modules  Foo_bar__9xQ2
    if (/^(?=[a-f0-9]*[0-9])[a-f0-9]{6,}$/i.test(c)) return true;  // hex-ish hash (≥6 chars, has a digit)
    if (c.length <= 8 && /[A-Z]/.test(c) && /[0-9]/.test(c)) return true; // minified gNO89b
    return false;
  }
  function stableClasses(cls) {
    return clsTokens(cls).filter(function (c) { return !isHashClass(c); });
  }
  // P1 — dev-build source mapping. Returns {fw,file,line,comp} or null (stripped in prod).
  // React file:line relies on fiber._debugSource (React ≤18 dev only; React 19 / Next 15 drop it → null).
  function sourceLoc(el) {
    try {
      var k = Object.keys(el).find(function (x) { return x.indexOf("__reactFiber$") === 0 || x.indexOf("__reactInternalInstance$") === 0; });
      if (k) { var f = el[k], g = 0; while (f && g++ < 60) {
        if (f._debugSource) { var s = f._debugSource, o = f._debugOwner;
          var comp = (o && o.type && (o.type.displayName || o.type.name)) || (f.type && (f.type.displayName || f.type.name)) || "";
          return { fw: "react", file: s.fileName, line: s.lineNumber, comp: typeof comp === "string" ? comp : "" }; }
        f = f.return; } }
      if (el.__svelte_meta && el.__svelte_meta.loc) { var l = el.__svelte_meta.loc; return { fw: "svelte", file: l.file, line: l.line }; }
      var vc = el.__vueParentComponent || el.__vue__;
      if (vc) { var ty = vc.type || vc.$options || {}; var file = ty.__file || (vc.$options && vc.$options.__file) || "";
        var nm = ty.name || ty.__name || (vc.$options && vc.$options.name) || "";
        if (file || nm) return { fw: "vue", file: file, comp: typeof nm === "string" ? nm : "" }; }
      if (window.ng && typeof ng.getComponent === "function") {
        var p = el, c = null; while (p && !c) { try { c = ng.getComponent(p); } catch (e) {} p = p.parentElement; }
        if (c && c.constructor) return { fw: "angular", comp: c.constructor.name || "" }; }
    } catch (e) {}
    return null;
  }
  function openTagOf(tag, id, cls, attrs) {
    var s = "<" + tag;
    if (id) s += ' id="' + id + '"';
    if (cls) s += ' class="' + cls + '"';
    for (var k in attrs) s += " " + k + '="' + attrs[k] + '"';
    return (s.length > 240 ? s.slice(0, 240) + "…" : s) + ">";
  }
  // Extra disambiguators for the agent: nearest accessible label, instance ordinal
  // among same-tag/class matches, and the relevant computed styles (free — cs is
  // already read on click) so "make the padding smaller" carries a before-state.
  function nearestLabel(t) {
    try {
      var al = t.getAttribute && t.getAttribute("aria-label"); if (al) return al.trim().slice(0, 80);
      var lb = t.getAttribute && t.getAttribute("aria-labelledby");
      if (lb) { var le = document.getElementById(lb.split(/\s+/)[0]); if (le) return (le.textContent || "").trim().slice(0, 80); }
      var ph = t.getAttribute && t.getAttribute("placeholder"); if (ph) return ph.trim().slice(0, 80);
      if (t.labels && t.labels.length) return (t.labels[0].textContent || "").trim().slice(0, 80);
      var l = t.closest && t.closest("label"); if (l) return (l.textContent || "").trim().slice(0, 80);
    } catch (e) {}
    return "";
  }
  function ordinalOf(t) {
    try {
      var first = clsTokens(classOf(t))[0] || "";
      var sel = t.tagName.toLowerCase() + (first ? "." + cssEsc(first) : "");
      var all = Array.prototype.filter.call(document.querySelectorAll(sel), function (n) { return !isUI(n); });
      if (all.length > 1) { var idx = all.indexOf(t); if (idx >= 0) return (idx + 1) + " of " + all.length + " matching " + sel; }
    } catch (e) {}
    return "";
  }
  // Enclosing modal, as an opening tag: its title and body are often filled by JS, so the agent
  // should know the element may not sit literally in a template.
  function modalOf(t) {
    var m = t.closest && t.closest("dialog,[role=dialog],[role=alertdialog],[aria-modal=true],.modal");
    return m ? openTagOf(m.tagName.toLowerCase(), m.id || "", classOf(m), {}) : "";
  }
  var _STYLE_KEYS = ["fontSize", "fontWeight", "padding", "margin", "display", "borderRadius", "width", "height"];
  function stylesOf(cs) {
    var o = {};
    _STYLE_KEYS.forEach(function (k) { var v = cs[k]; if (v && v !== "normal" && v !== "auto" && v !== "0px" && v !== "none") o[k] = v; });
    return o;
  }
  // ---------- content (text-selection) notes ----------
  // Anchors follow the W3C TextQuoteSelector idea (quote + prefix/suffix), the same
  // model Chrome's #:~:text= fragment links use — the quote is greppable in the
  // content source, unlike a positional DOM selector.
  function norm(s) { return (s || "").replace(/\s+/g, " ").trim(); }
  function blockOf(range) {
    var n = range.commonAncestorContainer;
    var el2 = n.nodeType === 1 ? n : n.parentElement;
    while (el2 && el2 !== document.body) {
      var d = "";
      try { d = getComputedStyle(el2).display; } catch (e) {}
      if (d && d !== "inline" && d !== "inline-block" && d !== "contents") return el2;
      el2 = el2.parentElement;
    }
    return el2 || document.body;
  }
  function ctxAround(range, n) {
    // raw text before/after the selection within the whole body (normalized later)
    var pre = "", suf = "";
    try {
      var r = range.cloneRange();
      r.setStart(document.body, 0); r.setEnd(range.startContainer, range.startOffset);
      pre = r.toString().slice(-(n * 3));
    } catch (e) {}
    try {
      var r2 = range.cloneRange();
      r2.setStart(range.endContainer, range.endOffset); r2.setEnd(document.body, document.body.childNodes.length);
      suf = r2.toString().slice(0, n * 3);
    } catch (e) {}
    return { prefix: norm(pre).slice(-n), suffix: norm(suf).slice(0, n) };
  }
  function headingChain(range) {
    var hs = document.querySelectorAll("h1,h2,h3,h4,h5,h6"), prior = [];
    for (var i = 0; i < hs.length; i++) {
      var h = hs[i];
      if (isUI(h)) continue;
      var pos = range.startContainer.compareDocumentPosition(h);
      if ((pos & Node.DOCUMENT_POSITION_PRECEDING) || (pos & Node.DOCUMENT_POSITION_CONTAINS)) prior.push(h);
    }
    var chain = [], lvl = 7;
    for (var j = prior.length - 1; j >= 0; j--) {
      var L = +prior[j].tagName.charAt(1);
      if (L < lvl) { chain.unshift(norm(prior[j].textContent).slice(0, 60)); lvl = L; if (L === 1) break; }
    }
    return chain.join(" > ");
  }
  // Flat, whitespace-normalized text of the page + a char→(node,offset) map, so a
  // stored quote can be re-found as a live Range (survives reloads via localStorage).
  function flatText() {
    var out = "", map = [], lastWS = true;
    var w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        var p = n.parentElement;
        if (!p || isUI(p)) return NodeFilter.FILTER_REJECT;
        var tg = p.tagName;
        if (tg === "SCRIPT" || tg === "STYLE" || tg === "NOSCRIPT" || tg === "TEMPLATE") return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    while (w.nextNode()) {
      var n = w.currentNode, d = n.data;
      for (var i = 0; i < d.length; i++) {
        var ws = /\s/.test(d.charAt(i));
        if (ws) { if (lastWS) continue; out += " "; map.push({ node: n, off: i }); lastWS = true; }
        else { out += d.charAt(i); map.push({ node: n, off: i }); lastWS = false; }
      }
    }
    return { text: out, map: map };
  }
  function findRange(a, flat) {
    var q = norm(a.quote); if (!q) return null;
    var idxs = [], i = flat.text.indexOf(q);
    while (i !== -1 && idxs.length < 50) { idxs.push(i); i = flat.text.indexOf(q, i + 1); }
    if (!idxs.length) return null;
    var pick = idxs[0];
    if (idxs.length > 1) {
      var pre = norm(a.prefix), suf = norm(a.suffix), best = idxs[0], score = -1;
      idxs.forEach(function (ix) {
        var s = 0;
        if (pre && flat.text.slice(Math.max(0, ix - pre.length - 2), ix).indexOf(pre.slice(-20)) !== -1) s += 2;
        if (suf && flat.text.slice(ix + q.length, ix + q.length + suf.length + 2).indexOf(suf.slice(0, 20)) !== -1) s += 2;
        if (s > score) { score = s; best = ix; }
      });
      pick = best;
    }
    var sM = flat.map[pick], eM = flat.map[pick + q.length - 1];
    if (!sM || !eM) return null;
    var r = document.createRange();
    try { r.setStart(sM.node, sM.off); r.setEnd(eM.node, eM.off + 1); } catch (e) { return null; }
    return r;
  }
  // Resolved live Ranges per text item — cached (flatText is O(page)); rebuilt on
  // render(), not on scroll (live Ranges track layout by themselves).
  var _textRanges = {};
  function resolveTextRanges() {
    _textRanges = {};
    var flat = null;
    S.items.forEach(function (a) {
      if (a.kind !== "text") return;
      if (!flat) flat = flatText();
      var r = findRange(a, flat);
      if (r) _textRanges[a.id] = r;
    });
    paintHighlights();
  }
  function paintHighlights() {
    if (!(window.Highlight && window.CSS && CSS.highlights)) return;
    try {
      var h = new Highlight();
      for (var k in _textRanges) h.add(_textRanges[k]);
      CSS.highlights.set("bh-anno-text", h);
    } catch (e) {}
  }

  // ---------- GitHub PR review ----------
  // On a pull request diff a note anchors to file:line (GitHub's own data attributes), not
  // to the DOM — that is what a coding agent needs to open the right place in the worktree.
  function prInfo() {
    if (!isPR()) return null;
    var m = /^\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(location.pathname), o = { repo: m[1], num: m[2], branch: "", base: "" };
    try {
      var ss = document.querySelectorAll('script[type="application/json"]');
      for (var i = 0; i < ss.length; i++) {
        var t = ss[i].textContent, h = /"headBranch":"([^"]+)"/.exec(t), b = /"baseBranch":"([^"]+)"/.exec(t);
        if (h) { o.branch = h[1]; o.base = b ? b[1] : ""; break; }
      }
    } catch (e) {}
    return o;
  }
  function diffCell(node) {
    node = node && node.nodeType === 1 ? node : node && node.parentElement;
    if (!node || !node.closest) return null;
    var td = node.closest("td"), tr = node.closest("tr");
    if (!tr || !tr.closest('table[aria-label^="Diff for: "]')) return null;
    var side = td && td.getAttribute("data-diff-side");
    var cells = tr.querySelectorAll("td.diff-text-cell[data-line-number]"), pick = null;
    for (var i = 0; i < cells.length; i++) if (cells[i] === td || (side && cells[i].getAttribute("data-diff-side") === side)) { pick = cells[i]; break; }
    return pick || cells[cells.length - 1] || null; // default: the new side
  }
  function diffAnchor(node) {
    var c = diffCell(node); if (!c) return null;
    var tb = c.closest("table");
    return {
      file: tb.getAttribute("aria-label").slice(10).replace(/[\u200e\u200f]/g, "").trim(),
      line: Number(c.getAttribute("data-line-number")),
      side: c.getAttribute("data-diff-side") === "left" ? "old" : "new",
      code: (c.textContent || "").replace(/\s+$/, "").slice(0, 400),
      cell: c
    };
  }
  function diffPending(d, r) {
    var a = d.cell.getAttribute("data-line-anchor"); delete d.cell;
    return {
      kind: "diff", diff: d, tag: "td",
      selector: a ? 'td[data-line-anchor="' + a + '"]' : "td",
      rect: { x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height) }
    };
  }
  function diffLabel(d) { return d.file + ":" + d.line + (d.endLine ? "-" + d.endLine : "") + (d.side === "old" ? " (old)" : ""); }
  function openDiffInput(x, y) {
    inSel.textContent = diffLabel(pending.diff);
    inBadge.textContent = "Review"; inBadge.className = "bh-badge c";
    inTa.value = ""; inTa.placeholder = "Review comment for this line…";
    input.style.left = Math.max(8, Math.min(x, innerWidth - 320)) + "px"; input.style.top = Math.max(8, Math.min(y, innerHeight - 170)) + "px"; input.style.display = "block";
    raiseUI();
    setTimeout(function () { inTa.focus(); }, 0);
  }

  var pending = null;
  function captureSelection() {
    var sel = null;
    try { sel = window.getSelection(); } catch (e) {}
    if (!sel || sel.isCollapsed || !sel.rangeCount) return false;
    var range = sel.getRangeAt(0);
    if (isUI(range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement)) return false;
    var qRaw = range.toString();
    if (norm(qRaw).length < 3) return false;
    var r = range.getClientRects()[0] || range.getBoundingClientRect();
    var d0 = diffAnchor(range.startContainer);
    if (d0) {
      var d1 = diffAnchor(range.endContainer);
      if (d1 && d1.file === d0.file && d1.side === d0.side && d1.line > d0.line) {
        d0.endLine = d1.line;
        // rebuild the block from the cells: range.toString() glues line numbers into the text
        var want = d0.cell.getAttribute("data-diff-side"), rows = [];
        Array.prototype.forEach.call(d0.cell.closest("table").querySelectorAll("td.diff-text-cell[data-line-number]"), function (c) {
          var n = Number(c.getAttribute("data-line-number"));
          if (c.getAttribute("data-diff-side") === want && n >= d0.line && n <= d1.line) rows.push((c.textContent || "").replace(/\s+$/, ""));
        });
        d0.code = rows.slice(0, 40).join("\n").slice(0, 3000);
      }
      else if (norm(qRaw) !== norm(d0.code)) d0.sel = norm(qRaw).slice(0, 200);
      pending = diffPending(d0, r);
      openDiffInput(r.right, r.bottom + 8);
      return true;
    }
    var block = blockOf(range);
    var ctx = ctxAround(range, 40);
    pending = {
      kind: "text",
      quote: norm(qRaw).slice(0, 500),
      prefix: ctx.prefix, suffix: ctx.suffix,
      section: headingChain(range),
      selector: selectorFor(block), tag: block.tagName.toLowerCase(),
      html: openTagOf(block.tagName.toLowerCase(), block.id || "", classOf(block), attrsOf(block)),
      inside: modalOf(block),
      rect: { x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height) }
    };
    inSel.textContent = "“" + pending.quote.slice(0, 90) + (pending.quote.length > 90 ? "…" : "") + "”";
    inBadge.textContent = "Content"; inBadge.className = "bh-badge c";
    inTa.value = ""; inTa.placeholder = "Question / note for this text…";
    var x = Math.min(r.right, innerWidth - 320), y = Math.min(r.bottom + 8, innerHeight - 170);
    input.style.left = Math.max(8, x) + "px"; input.style.top = Math.max(8, y) + "px"; input.style.display = "block";
    raiseUI();
    setTimeout(function () { inTa.focus(); }, 0);
    return true;
  }
  function onMouseUp(e) {
    if (_drag) { onDragEnd(); return; }
    if (_resizing) { onResizeEnd(); return; }
    if (!S.mode || isUI(e.target)) return;
    if (input.style.display === "block") return;
    // let the browser finish the selection before reading it
    setTimeout(captureSelection, 0);
  }
  function onClick(e) {
    if (!S.mode || isUI(e.target)) return;
    // a note box is open (element or text note) — a page click cancels it, nothing more
    if (input.style.display === "block") { e.preventDefault(); e.stopPropagation(); cancel(); return; }
    // an active text selection belongs to the mouseup → content-note path
    try { var _s = window.getSelection(); if (_s && !_s.isCollapsed) return; } catch (err) {}
    e.preventDefault(); e.stopPropagation();
    var t = e.target, dd = diffAnchor(t);
    if (dd) { var dc = dd.cell; pending = diffPending(dd, dc.getBoundingClientRect()); openDiffInput(e.clientX, e.clientY); return; }
    var r = t.getBoundingClientRect(), cs = getComputedStyle(t);
    var id = t.id || "", cls = classOf(t), at = attrsOf(t);
    pending = {
      selector: selectorFor(t), tag: t.tagName.toLowerCase(),
      elId: id, cls: cls, attrs: at, html: openTagOf(t.tagName.toLowerCase(), id, cls, at),
      text: (t.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80),
      inside: modalOf(t), label: nearestLabel(t), ord: ordinalOf(t), styles: stylesOf(cs), src: sourceLoc(t),
      rect: { x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height) },
      color: cs.color, bg: cs.backgroundColor
    };
    inSel.textContent = pending.selector; inTa.value = ""; inTa.placeholder = "Note for this element…";
    inBadge.textContent = "Design"; inBadge.className = "bh-badge";
    var x = Math.min(e.clientX, innerWidth - 320), y = Math.min(e.clientY, innerHeight - 150);
    input.style.left = Math.max(8, x) + "px"; input.style.top = Math.max(8, y) + "px"; input.style.display = "block";
    raiseUI();
    setTimeout(function () { inTa.focus(); }, 0);
  }
  function commit() {
    if (!pending) return;
    var note = inTa.value.trim(); if (!note) { cancel(); return; }
    pending.id = ++seq; pending.note = note; pending.ts = Date.now();
    S.items.push(pending); pending = null; input.style.display = "none";
    if (S.items[S.items.length - 1].kind) { try { window.getSelection().removeAllRanges(); } catch (e) {} }
    save(); render();
  }
  function cancel() { pending = null; input.style.display = "none"; }

  // ---------- render ----------
  function render() {
    if (!list || !pTitle) return;
    pTitle.textContent = "Annotations (" + S.items.length + ")";
    list.innerHTML = "";
    if (!S.items.length) {
      var em = el("div", { class: "empty" });
      ["1 · Click an element — or select text", "2 · Type the change / question → Save", "3 · Copy → paste to Claude / Cursor / Codex"].forEach(function (line, i) {
        if (i) em.appendChild(document.createElement("br"));
        em.appendChild(document.createTextNode(line));
      });
      list.appendChild(em);
    }
    // Connected to a session → newest first: notes leave the list on Apply, so the top is "now".
    (tSel.value ? S.items.slice().reverse() : S.items).forEach(function (a) {
      var it = el("div", { class: "it" + (a.sent ? " sent" : "") });
      var n = el("span", { class: "n" }); n.textContent = a.id;
      var b = el("div", { class: "b" });
      var note = document.createElement("div"); note.textContent = a.note;
      if (a.sent) { var tg = el("span", { class: "tag" }); tg.textContent = "sent"; note.appendChild(tg); }
      var s = el("div", { class: "s" });
      s.textContent = a.kind === "diff" ? diffLabel(a.diff) : a.kind === "text" ? "“" + a.quote.slice(0, 70) + (a.quote.length > 70 ? "…" : "") + "”" : a.selector;
      b.appendChild(note); b.appendChild(s);
      var x = el("span", { class: "x" }); x.textContent = "✕";
      x.onclick = function () { S.items = S.items.filter(function (q) { return q.id !== a.id; }); save(); render(); };
      it.appendChild(n); it.appendChild(b); it.appendChild(x);
      list.appendChild(it);
    });
    resolveTextRanges();
    layoutPins();
  }
  function layoutPins() {
    if (!pinLayer) return;
    pinLayer.innerHTML = "";
    S.items.forEach(function (a) {
      var pin = el("div", { class: "bh-pin" + (a.sent ? " sent" : "") }); pin.textContent = a.id; pin.title = a.note;
      var r = null;
      if (a.kind === "text") {
        var tr = _textRanges[a.id];
        // first client rect = start of the quote (bounding rect of a wrapped range spans the whole block)
        if (tr) { try { r = tr.getClientRects()[0] || tr.getBoundingClientRect(); } catch (e) {} }
      } else {
        var node = null; try { node = document.querySelector(a.selector); } catch (e) {}
        if (node) r = node.getBoundingClientRect();
      }
      if (r) { pin.style.left = (r.left + scrollX - 6) + "px"; pin.style.top = (r.top + scrollY - 6) + "px"; }
      else { pin.style.left = ((a.rect || {}).x - 6) + "px"; pin.style.top = ((a.rect || {}).y - 6) + "px"; pin.style.opacity = ".5"; }
      pinLayer.appendChild(pin);
    });
  }

  // coalesce pin relayout to one rAF per frame (scroll/resize fire far faster than paint)
  var _pinRAF = 0;
  function scheduleLayout() { if (_pinRAF) return; _pinRAF = requestAnimationFrame(function () { _pinRAF = 0; layoutPins(); }); }

  // ---------- wiring ----------
  document.addEventListener("mousemove", onMove, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("mouseup", onMouseUp, true);
  function onKey(e) {
    if (onPickKey(e)) return;
    if (e.target === tipLink && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openShortcuts(); }
    if (e.key === "Escape" && input.style.display === "block") cancel();
    // Alt+Shift+X clears all notes (confirms first). Physical key so layouts/macOS don't break it.
    if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === "KeyX" && input.style.display !== "block") { e.preventDefault(); clearAll(); }
    if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === "KeyP" && input.style.display !== "block") { e.preventDefault(); pickSession(); }
    // Fallback for when Chrome could not assign the Alt+Shift+C command (another extension held
    // the key at install). If the command is assigned, Chrome consumes the key and this never runs.
    if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === "KeyC" && input.style.display !== "block") { e.preventDefault(); copyMarkdown(); }
    if (input.style.display === "block" && (e.metaKey || e.ctrlKey) && e.key === "Enter") commit();
    // Alt+Shift+Enter applies the unsent notes to the terminal session.
    else if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.key === "Enter" && input.style.display !== "block") { e.preventDefault(); applyToTerminal(); }
  }
  // The page must not see input aimed at our UI: its hotkeys would swallow the typing and its
  // focus traps would pull focus out of the note box. Window capture runs ahead of the page.
  var SHIELD = ["keydown", "keyup", "keypress", "beforeinput", "input", "paste", "cut", "copy", "focusin", "focusout", "focus", "blur"];
  function shield(e) { if (isUI(e.target) || isUI(e.relatedTarget)) e.stopImmediatePropagation(); }
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("input", onPickInput, true);
  SHIELD.forEach(function (t) { window.addEventListener(t, shield, true); });
  document.addEventListener("close", onDialogClose, true);
  // Bubble phase, so our own handlers run first: "click outside" logic must not dismiss the
  // page's modal or menu when you click inside the note box.
  function stopBubble(e) { e.stopPropagation(); }
  [input, panel].forEach(function (n) {
    ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "touchstart", "touchend"].forEach(function (t) { n.addEventListener(t, stopBubble); });
  });
  window.addEventListener("scroll", scheduleLayout, true);
  window.addEventListener("resize", scheduleLayout);

  // ---------- SPA route awareness ----------
  // On client-side navigation, re-key to the new route: load its notes + re-pin,
  // so notes never vanish or save under the wrong path in React/Vue/Next apps.
  function reloadForPath() {
    try { var s = localStorage.getItem(getKey()); S.items = s ? (JSON.parse(s) || []) : []; }
    catch (e) { S.items = []; }
    seq = S.items.reduce(function (m, a) { return Math.max(m, a.id || 0); }, 0);
    if (pending) cancel();
    render();
  }
  var _routeT = null;
  function onRoute() { clearTimeout(_routeT); _routeT = setTimeout(reloadForPath, 150); }
  var _histWrapped = [];
  ["pushState", "replaceState"].forEach(function (name) {
    var orig = history[name];
    if (typeof orig !== "function") return;
    history[name] = function () { var r = orig.apply(this, arguments); try { onRoute(); } catch (e) {} return r; };
    _histWrapped.push([name, orig]);
  });
  window.addEventListener("popstate", onRoute);
  window.addEventListener("hashchange", onRoute);

  // ---------- markdown / json export ----------
  // The single best way to locate this element in source (P1 source map → P3 stable anchors).
  function findBy(a) {
    var s = a.src;
    if (s) {
      if (s.file) return "source: " + s.file + (s.line ? ":" + s.line : "") + (s.comp ? "  <" + s.comp + ">" : "");
      if (s.comp) return "component: <" + s.comp + ">  (" + s.fw + " — open its file)";
    }
    var at = a.attrs || {};
    for (var i = 0; i < _ANCHOR_ATTRS.length; i++) { var k = _ANCHOR_ATTRS[i]; if (at[k]) return "find by: " + k + '="' + at[k] + '"'; }
    if (a.elId && !isHashClass(a.elId)) return "find by: id=" + a.elId;
    if (a.label) return 'find by: label/text "' + a.label + '"';
    if (a.text) return 'find by: text "' + a.text.slice(0, 60) + '"';
    var sc = stableClasses(a.cls); if (sc.length) return "find by: class ." + sc[0];
    return "find by: the opening tag below";
  }
  // One-line strategy hint for the agent, derived from what we actually captured.
  function envBanner(items) {
    var fws = {}, withSrc = 0, textN = 0;
    items.forEach(function (a) { if (a.kind === "text") { textN++; return; } if (a.src) { if (a.src.fw) fws[a.src.fw] = 1; if (a.src.file || a.src.comp) withSrc++; } });
    var names = Object.keys(fws), line;
    if (withSrc) line = "App: " + names.join("/") + " (dev build — each note carries a source file:line/<Component>; grep by data-testid / id / visible text, ignore hashed class names and the positional dom-path).";
    else if (names.length) line = "App: " + names.join("/") + " (component framework — grep by data-testid / id / visible text / aria-label; class names may be build-hashed; dom-path is positional, not source).";
    else line = "No component framework detected — id, class and attributes usually appear literally in source; grep the opening tag, id or text. Visible text can also come from JS, translations or stored data.";
    if (textN) line += "\nContent notes (quoted text): review notes about the content itself — grep the quote in the content source, then answer / verify / fix / expand as the note asks.";
    return line;
  }
  var VISUAL_NOTE = /colou?r|size|font|bold|padding|margin|spac|width|height|align|border|radius|shadow|bigger|smaller|larger|wider|narrow|layout|position|move|center|centre|left|right|style|css|farb|veľk|väčš|menš|písm|tučn|medzer|okraj|šírk|výšk|zarovn|posun|štýl/i;
  function MODAL_HINT(a) { return "inside modal: `" + a.inside + "` — its content may be filled by JS; if the text is not in a template, grep JS, translations and stored data"; }
  function toMarkdown(items) {
    items = items || S.items;
    var nDiff = items.filter(function (a) { return a.kind === "diff"; }).length, pr = nDiff ? prInfo() : null;
    var L = [(nDiff === items.length && nDiff ? "# PR review — " + items.length + " comment(s)" : "# Web annotations — " + items.length + " item(s)"), ""];
    if (pr) L.push("PR: " + pr.repo + "#" + pr.num + (pr.branch ? " · branch `" + pr.branch + "`" + (pr.base ? " → `" + pr.base + "`" : "") : ""));
    L.push("Source: " + location.href.split("#")[0], "");
    if (nDiff !== items.length) L.push(envBanner(items), "");
    items.forEach(function (a) {
      var r = a.rect || {};
      if (a.kind === "diff") {
        var d = a.diff;
        L.push("## [#" + a.id + "] " + (a.note || ""));
        L.push("file: " + diffLabel(d));
        if (d.sel) L.push('about: "' + d.sel + '"');
        L.push("```", d.code, "```", "");
        return;
      }
      if (a.kind === "text") {
        L.push("## [#" + a.id + "] " + (a.note || ""));
        L.push('> "' + a.quote + '"');
        if (a.section) L.push("section: " + a.section);
        if (a.inside) L.push(MODAL_HINT(a));
        if (a.prefix || a.suffix) L.push("context: …" + (a.prefix || "") + "«quote»" + (a.suffix || "") + "…");
        L.push("block: `" + (a.html || ("<" + a.tag + ">")) + "` · dom-path: `" + a.selector + "`");
        L.push("");
        return;
      }
      L.push("## [#" + a.id + "] " + (a.note || ""));
      var by = findBy(a);
      if (a.text && by.indexOf(a.text.slice(0, 60)) === -1) by += ' · text: "' + a.text.slice(0, 80) + '"';
      L.push(by);
      L.push("`" + (a.html || ("<" + a.tag + ">")) + "`");
      if (a.inside) L.push(MODAL_HINT(a));
      if (a.label) L.push('label: "' + a.label + '"');
      if (a.ord) L.push("instance: " + a.ord);
      var m = [];
      if (a.selector !== "#" + a.elId) m.push("dom-path (positional fallback): `" + a.selector + "`");
      // Layout numbers only help a visual change; for a wording fix they are noise.
      var vis = VISUAL_NOTE.test(a.note || "");
      if (vis && r.w != null) m.push("box " + r.w + "x" + r.h + " @" + r.x + "," + r.y);
      if (vis && a.color) m.push("color " + a.color);
      if (vis && a.bg && a.bg !== "rgba(0, 0, 0, 0)" && a.bg !== "transparent") m.push("bg " + a.bg);
      if (vis && a.styles) { var sl = []; for (var sk in a.styles) sl.push(sk + ":" + a.styles[sk]); if (sl.length) m.push("css " + sl.join(" ")); }
      if (m.length) L.push(m.join(" · "));
      L.push("");
    });
    return L.join("\n");
  }
  function flashCopy(label) { var o = bCopy.textContent; bCopy.textContent = label; setTimeout(function () { bCopy.textContent = o; }, 1200); }
  function copyText(text) {
    var fallback = function () {
      try {
        var ta = el("textarea", {}); ta.value = text; ta.style.cssText = "position:fixed;opacity:0;left:-9999px";
        (document.body || document.documentElement).appendChild(ta); ta.focus(); ta.select();
        document.execCommand("copy"); ta.remove(); flashCopy("✓ Copied");
      } catch (e) { flashCopy("✗ failed"); }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { flashCopy("✓ Copied"); }, fallback);
    } else { fallback(); }
  }
  var PROMPT_PRE = "For each annotation below: locate the element in my source, make the described change, then re-check it in the browser. Prefer the `source:`/`component:` hint when present; otherwise grep by data-testid / id / visible text / aria-label. Ignore build-hashed class names and the positional dom-path. Any captured css is the before-state. Notes with a quoted `> \"...\"` block are CONTENT notes: find the quote in the content source and answer / verify / fix / expand it as the note asks — reply per note.";
  var PR_PRE = "These are my review comments on a GitHub pull request diff. Check that this worktree is on the PR branch. For each comment: open `file:line` (line numbers are the PR head version; `(old)` means the base version / a removed line), then fix the code or answer the question as the comment asks. Reply per comment. Do not post anything to GitHub unless I ask.";
  function promptPre(items) { return items.some(function (a) { return a.kind === "diff"; }) ? PR_PRE : PROMPT_PRE; }
  // ---------- terminal bridge ----------
  // The background talks to bridge/bh-bridge.mjs; it finds the tmux pane that printed this
  // URL (where you clicked the link) and pastes the notes there as a submitted prompt.
  var PANE_KEY = "bh-anno-pane"; // per-tab manual pick (sessionStorage survives reloads)
  function bridgeCall(op, body, cb) {
    try {
      chrome.runtime.sendMessage({ type: "bh-bridge", op: op, body: body }, function (r) {
        void chrome.runtime.lastError; cb(r || { error: "offline" });
      });
    } catch (e) { cb({ error: "offline" }); }
  }
  function paneLabel(p) {
    return (p.status === "busy" ? "⏳ " : "") + (p.name || p.pane) + " · " + (p.group ? p.group + " " + p.tab : p.target);
  }
  function resolveOrigin() {
    if (!_isExt) return;
    term.style.display = "flex";
    bridgeCall("origin", { url: location.href, pr: prInfo() }, function (r) {
      var online = !r.error;
      tBtn.style.display = online ? "" : "none";
      if (!online) closePick();
      bApply.style.display = online ? "" : "none";
      tOff.style.display = online ? "none" : "";
      if (!online) return;
      var stored = ""; try { stored = sessionStorage.getItem(PANE_KEY) || ""; } catch (e) {}
      // the bridge sends panes in tab-bar order (nested tabs in place of their wrapper)
      var panes = (r.panes || []).slice();
      tPanes = panes; tMatched = r.matches || [];
      tSel.innerHTML = "";
      var ph0 = document.createElement("option"); ph0.value = ""; ph0.textContent = "Pick a Claude session…";
      tSel.appendChild(ph0);
      panes.forEach(function (p) {
        var o = document.createElement("option"); o.value = p.pane; o.textContent = paneLabel(p);
        o.title = p.cwd; tSel.appendChild(o);
      });
      var want = stored && panes.some(function (p) { return p.pane === stored; }) ? stored : (r.best ? r.best.pane : "");
      tSel.value = want;
      syncBtn(); if (pick.style.display === "flex") drawPick();
      render();
      tGlyph.title = r.best && r.best.via === "branch" ? "On the PR branch " + r.branch + ": " + paneLabel(r.best) + " — " + r.best.cwd : r.best ? "Opened from " + paneLabel(r.best) + " — " + r.best.cwd : "Origin not found — pick the session";
    });
  }
  tSel.onchange = function () { try { sessionStorage.setItem(PANE_KEY, tSel.value); } catch (e) {} syncBtn(); render(); };
  var tPanes = [], tMatched = [], pAct = 0, pShown = [];
  function paneByID(id) { for (var i = 0; i < tPanes.length; i++) if (tPanes[i].pane === id) return tPanes[i]; return null; }
  function syncBtn() {
    var p = paneByID(tSel.value);
    tBtn.textContent = p ? paneLabel(p) : "Pick a Claude session…";
    tBtn.title = (p ? p.cwd + "\n" : "") + "Claude session to apply the notes to (Alt+Shift+P)";
  }
  // Every word must match somewhere in name, tab, tmux target, group or folder.
  function pickMatch(p, words) {
    var hay = [p.name, p.group, p.tab, p.target, p.cwd, p.status === "busy" ? "busy" : ""].join(" ").toLowerCase();
    return words.every(function (w) { return hay.indexOf(w) >= 0; });
  }
  function drawPick() {
    var words = pQ.value.toLowerCase().split(/\s+/).filter(Boolean);
    pShown = tPanes.filter(function (p) { return pickMatch(p, words); });
    if (pAct >= pShown.length) pAct = Math.max(0, pShown.length - 1);
    pList.innerHTML = "";
    if (!pShown.length) { var n = document.createElement("div"); n.className = "none"; n.textContent = tPanes.length ? "No session matches" : "No Claude sessions in tmux"; pList.appendChild(n); return; }
    var group = null;
    pShown.forEach(function (p, i) {
      if (p.group !== group) { group = p.group; var g = document.createElement("div"); g.className = "gr"; g.textContent = group || "tmux"; pList.appendChild(g); }
      var it = document.createElement("div");
      it.className = "it" + (p.pane === tSel.value ? " sel" : "") + (i === pAct ? " act" : "");
      it.title = p.target + " — " + p.cwd;
      var tb = document.createElement("span"); tb.className = "tb"; tb.textContent = p.tab != null ? String(p.tab) : p.target;
      var nm = document.createElement("span"); nm.className = "nm";
      nm.textContent = (p.status === "busy" ? "⏳ " : "") + (tMatched.indexOf(p.pane) >= 0 ? "↩ " : "") + (p.name || p.pane);
      it.appendChild(tb); it.appendChild(nm);
      it.onmousemove = function () { if (pAct !== i) { pAct = i; markAct(); } };
      it.onclick = function () { choosePane(p.pane); };
      pList.appendChild(it);
    });
  }
  function markAct() {
    var its = pList.querySelectorAll(".it");
    for (var i = 0; i < its.length; i++) its[i].classList.toggle("act", i === pAct);
    // Scroll only the list: scrollIntoView would also scroll the overflow:hidden panel.
    var it = its[pAct]; if (!it) return;
    var top = it.offsetTop - pList.offsetTop, bot = top + it.offsetHeight;
    if (top < pList.scrollTop + 22) pList.scrollTop = Math.max(0, top - 22); // keep the group header visible
    else if (bot > pList.scrollTop + pList.clientHeight) pList.scrollTop = bot - pList.clientHeight;
  }
  function choosePane(id) { tSel.value = id; tSel.onchange(); closePick(); }
  function openPick() {
    pQ.value = ""; pick.style.display = "flex"; tBtn.classList.add("open");
    pAct = 0; drawPick();
    for (var i = 0; i < pShown.length; i++) if (pShown[i].pane === tSel.value) { pAct = i; break; }
    markAct(); pQ.focus();
  }
  function closePick() { pick.style.display = "none"; tBtn.classList.remove("open"); }
  tBtn.onclick = function () { if (pick.style.display === "flex") closePick(); else openPick(); };
  // Called from the window-capture handlers: the shield stops key/input events from reaching
  // our own elements' listeners, so pQ.onkeydown/oninput would never run.
  function onPickInput(e) { if (e.target === pQ) { pAct = 0; drawPick(); } }
  function onPickKey(e) {
    if (e.target !== pQ) return false;
    if (e.key === "ArrowDown") { e.preventDefault(); if (pAct < pShown.length - 1) { pAct++; markAct(); } }
    else if (e.key === "ArrowUp") { e.preventDefault(); if (pAct > 0) { pAct--; markAct(); } }
    else if (e.key === "Enter" && !e.altKey) { e.preventDefault(); if (pShown[pAct]) choosePane(pShown[pAct].pane); }
    else if (e.key === "Escape") { e.preventDefault(); closePick(); tBtn.focus(); }
    else return false;
    return true;
  }
  function pickSession() { if (!_isExt || tBtn.style.display === "none") return; openPick(); }
  tOff.onclick = resolveOrigin;
  function flashApply(label) { var o = "Apply"; bApply.textContent = label; setTimeout(function () { bApply.textContent = o; }, 1600); }
  // Applied notes leave the list (the terminal session owns them now). The last batch is kept
  // aside so a send to the wrong session can be undone from the footer.
  var LAST_SENT = "bh-anno-last-sent", FOOT_LEFT = "Copy → paste to your agent";
  function lastSent() {
    try { var o = JSON.parse(localStorage.getItem(LAST_SENT)); if (o && o.key === getKey() && o.items.length) return o.items; } catch (e) {}
    return null;
  }
  function showRestore() {
    var ls = lastSent();
    fLeft.className = ls ? "lk" : "";
    fLeft.textContent = ls ? "↶ restore " + ls.length + " sent" : FOOT_LEFT;
  }
  fLeft.onclick = function () {
    var ls = lastSent(); if (!ls) return;
    ls.forEach(function (a) { delete a.sent; if (!S.items.some(function (q) { return q.id === a.id; })) S.items.push(a); });
    S.items.sort(function (a, b) { return a.id - b.id; });
    try { localStorage.removeItem(LAST_SENT); } catch (e) {}
    save(); render(); showRestore();
  };
  function applyToTerminal() {
    if (!_isExt) return;
    var fresh = S.items.filter(function (a) { return !a.sent; });
    if (!fresh.length) { flashApply("empty"); return; }
    if (!tSel.value) { flashApply("pick session"); openPick(); return; }
    bApply.textContent = "…";
    bridgeCall("send", { pane: tSel.value, text: promptPre(fresh) + "\n\n" + toMarkdown(fresh) }, function (r) {
      if (r.error) { flashApply("✗ " + r.error.slice(0, 24)); bApply.title = r.error; return; }
      try { localStorage.setItem(LAST_SENT, JSON.stringify({ key: getKey(), items: fresh })); } catch (e) {}
      S.items = S.items.filter(function (a) { return !a.sent && fresh.indexOf(a) === -1; });
      save(); render(); showRestore();
      flashApply(r.state === "queued" ? "✓ Queued" : r.state === "running" ? "✓ Running" : "✓ Sent");
    });
  }
  bApply.onclick = applyToTerminal;
  showRestore();

  function copyMarkdown() { if (!S.items.length) { flashCopy("empty"); return; } copyText(toMarkdown()); }
  function copyJson() { if (!S.items.length) { flashCopy("empty"); return; } copyText(JSON.stringify(S.items, null, 2)); }
  function copyPrompt() { if (!S.items.length) { flashCopy("empty"); return; } copyText(promptPre(S.items) + "\n\n" + toMarkdown()); }

  function clearAll() { if (S.items.length && confirm("Clear all annotations on this page?")) S.clear(); }
  // The footer "? shortcuts" link swaps the list for the cheatsheet (and back).
  function toggleHelp(force) {
    var on = typeof force === "boolean" ? force : help.style.display !== "block";
    help.style.display = on ? "block" : "none";
    list.style.display = on ? "none" : "block";
    fRight.textContent = on ? "✕ close shortcuts" : FOOT_HINT;
    fRight.style.color = on ? ACCENT : "";
  }
  bSave.onclick = commit; bCancel.onclick = cancel;
  bCopy.onclick = copyMarkdown;
  bClear.onclick = clearAll;
  fRight.onclick = function () { toggleHelp(); };
  // chrome:// can't be navigated from page JS — ask the background to open it; standalone copies it.
  function openShortcuts() {
    try {
      if (_isExt && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage({ type: "bh-open-shortcuts" }, function () { void chrome.runtime.lastError; });
        return;
      }
    } catch (e) {}
    try { if (navigator.clipboard) navigator.clipboard.writeText("chrome://extensions/shortcuts"); } catch (e) {}
    var o = tipLink.textContent; tipLink.textContent = "copied — paste in the address bar";
    setTimeout(function () { tipLink.textContent = o; }, 1600);
  }
  tipLink.onclick = openShortcuts;

  // ---------- public API ----------
  S.show = function () { if (panel) panel.style.display = "flex"; };
  S.dump = function () { return S.items; };
  S.markdown = toMarkdown;
  S.json = function () { return S.items.slice(); };
  S.copy = copyMarkdown;      // background (Alt+Shift+C) calls this public method, not the closure
  S.copyJson = copyJson;      // console: window.__bhAnno.copyJson()
  S.copyPrompt = copyPrompt;
  S.apply = applyToTerminal;  // paste unsent notes into the origin terminal session
  S.clear = function () { S.items = []; save(); render(); };
  // Flip from passive display to interactive capture.
  S.activate = function () { S.mode = true; render(); };
  // Full teardown — clean removal (drop all nodes + listeners + restore history) for any caller.
  S.destroy = function () {
    try {
      document.removeEventListener("mousemove", onMove, true);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("mouseup", onMouseUp, true);
      try { if (window.CSS && CSS.highlights) CSS.highlights.delete("bh-anno-text"); } catch (e) {}
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("input", onPickInput, true);
      SHIELD.forEach(function (t) { window.removeEventListener(t, shield, true); });
      document.removeEventListener("close", onDialogClose, true);
      window.removeEventListener("scroll", scheduleLayout, true);
      window.removeEventListener("resize", scheduleLayout);
      if (_pinRAF) { cancelAnimationFrame(_pinRAF); _pinRAF = 0; }
      window.removeEventListener("popstate", onRoute);
      window.removeEventListener("hashchange", onRoute);
      clearTimeout(_routeT);
      _histWrapped.forEach(function (w) { try { history[w[0]] = w[1]; } catch (e) {} });
      [st, hl, input, panel, pinLayer].forEach(function (n) { if (n && n.parentNode) n.parentNode.removeChild(n); });
    } catch (e) {}
    S.ready = false;
    try { delete window[NS]; } catch (e) { window[NS] = undefined; }
    return "browser-annotations: removed";
  };

  S.ready = true;
  if (document.body) mount(); else document.addEventListener("DOMContentLoaded", mount);
  resolveOrigin();
  return "browser-annotations: loaded (" + S.items.length + " existing)";
})();
