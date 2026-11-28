// Game Jam Idea Board frontend.
// All data comes from the Flask REST API via fetch() (AJAX). The graph is
// drawn by vis-network from two DataSets: nodes (ideas) and edges (links).

const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// --- State -------------------------------------------------------------------

const ideasById = new Map();          // id -> idea object from the API
const nodes = new vis.DataSet();      // vis-network re-draws when these change
const edges = new vis.DataSet();
let selectedId = null;
let busy = false;                     // true while a request is in flight
let historyState = { undo: null, redo: null }; // labels from GET /api/history

// One color per theme style. Used for card borders, badges AND pie slices,
// so the pie doubles as a color legend for the graph.
const STYLE_COLORS = {
  mood: "#c2413a",
  gimmick: "#3b6fd8",
  world: "#2f9e6b",
  concept: "#7b4fc9",
  twist: "#b7791f",
};
const ROOT_COLOR = "#23211d";
const NO_STYLE_COLOR = "#9a948a";
const styleColor = (style) => STYLE_COLORS[style] || NO_STYLE_COLOR;

// --- API helper --------------------------------------------------------------

// Wraps fetch: sends/receives JSON and turns HTTP errors into thrown Errors
// carrying the server's message, so callers can just try/catch.
// Any successful non-GET request changed the database, so show the toast.
async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  if (method !== "GET") showToast();
  return data;
}

// --- Feedback: status bar + "Saved to MongoDB" toast ------------------------

let statusTimer;
function showStatus(text, { loading = false, error = false } = {}) {
  clearTimeout(statusTimer);
  $("status-text").textContent = text;
  $("status").classList.toggle("error", error);
  $("status").querySelector(".spinner").hidden = !loading;
  $("status").hidden = false;
  if (!loading) statusTimer = setTimeout(() => ($("status").hidden = true), error ? 6000 : 2500);
}

let toastTimer;
function showToast() {
  const toast = $("toast");
  clearTimeout(toastTimer);
  toast.hidden = false;
  // Restart the slide-in animation even if the toast is already showing.
  toast.style.animation = "none";
  void toast.offsetHeight; // reading layout forces the browser to apply "none" first
  toast.style.animation = "";
  toastTimer = setTimeout(() => (toast.hidden = true), 1800);
}

// Runs an async task with a loading message and all buttons disabled,
// so the user can't double-submit while the AI is thinking.
async function withLoading(message, task) {
  if (busy) return;
  busy = true;
  document.querySelectorAll("button").forEach((b) => (b.disabled = true));
  showStatus(message, { loading: true });
  try {
    await task();
  } catch (err) {
    showStatus(err.message, { error: true });
  } finally {
    busy = false;
    document.querySelectorAll("button").forEach((b) => (b.disabled = false));
    applyHistoryButtons(); // re-disable Undo/Redo if there's nothing to do
  }
}

// --- Graph -------------------------------------------------------------------

function toNode(idea) {
  const isRoot = !idea.parent_id;
  return {
    id: idea.id,
    label: idea.phrase,
    color: {
      // Black = a theme you typed; its border shows its style.
      background: isRoot ? ROOT_COLOR : "#fffdf7",
      border: styleColor(idea.style),
      // Selected node: yellow fill so it stands out from every style color.
      highlight: { background: "#ffe58a", border: styleColor(idea.style) },
    },
    font: { color: isRoot ? "#ffffff" : "#23211d", size: isRoot ? 20 : 16 },
    chosen: { label: (values) => { values.color = "#23211d"; } }, // dark text when selected
    borderWidth: isRoot ? 4 : 2,
  };
}

function addIdeas(list) {
  for (const idea of list) {
    ideasById.set(idea.id, idea);
    nodes.update(toNode(idea)); // update = add or replace
    // Solid edge: parent -> child. Its id is the child's id.
    if (idea.parent_id) edges.update({ id: idea.id, from: idea.parent_id, to: idea.id });
    // Dashed edge: theme <-> related theme (similar embeddings).
    for (const rid of idea.related_ids) {
      edges.update({
        id: `rel-${idea.id}-${rid}`, from: idea.id, to: rid,
        dashes: true, width: 2, color: ROOT_COLOR, length: 350,
      });
    }
  }
  $("empty").hidden = ideasById.size > 0;
}

// READ: make the graph match the database exactly. Used on page load,
// after undo/redo, and by "Reload from database".
async function syncBoard() {
  const list = await api("GET", "/api/ideas");
  const keep = new Set(list.map((i) => i.id));
  const gone = [...ideasById.keys()].filter((id) => !keep.has(id));
  gone.forEach((id) => ideasById.delete(id));
  nodes.remove(gone);   // nodes that stay keep their position on screen
  edges.clear();        // edges are cheap: rebuild them all
  addIdeas(list);
  if (selectedId && keep.has(selectedId)) openPanel(selectedId); // refresh its text
  else closePanel();
}

const network = new vis.Network($("graph"), { nodes, edges }, {
  nodes: { shape: "box", margin: 12, widthConstraint: { maximum: 200 } },
  edges: { color: "#c9c2b5", smooth: false },
  physics: {
    solver: "forceAtlas2Based",
    forceAtlas2Based: {
      gravitationalConstant: -120,   // stronger push between nodes
      springLength: 160,             // longer edges = more room per card
      avoidOverlap: 1,               // treat each box's size as solid
    },
    stabilization: { iterations: 200 },
  },
});

network.on("click", (e) => {
  if (e.nodes.length) openPanel(e.nodes[0]);
  else closePanel();
});

// --- Resizable boxes -----------------------------------------------------------
// Each box stores one size. Its font-size is set in proportion, and the CSS
// inside uses `em`, so the contents scale with the box.

const DEFAULT_LAYOUT = { topbar: 20, stats: 300, panelW: 400, panelH: null };
let layout = { ...DEFAULT_LAYOUT };
try { Object.assign(layout, JSON.parse(localStorage.getItem("layout")) || {}); } catch { /* keep defaults */ }

function applyLayout() {
  $("topbar").style.fontSize = `${layout.topbar}px`;

  $("stats").style.width = `${layout.stats}px`;
  $("stats").style.fontSize = `${16 * layout.stats / 300}px`;
  // Chart.js draws on a canvas, so its legend text needs a px size, not em.
  statsChart.options.plugins.legend.labels.font = { size: Math.round(13 * layout.stats / 300) };
  statsChart.update("none");

  $("panel").style.width = `${layout.panelW}px`;
  $("panel").style.fontSize = `${17 * layout.panelW / 400}px`;
  $("panel").style.height = layout.panelH ? `${layout.panelH}px` : "";
  $("panel").style.bottom = layout.panelH ? "auto" : "";
}

function saveLayout() {
  try { localStorage.setItem("layout", JSON.stringify(layout)); } catch { /* storage blocked: fine */ }
}

// Generic drag-to-resize. setPointerCapture keeps sending us pointer events
// even when the cursor slips off the handle, so you never "lose" the drag.
// start() snapshots the size when the drag begins; move() gets the distance
// dragged (dx, dy) from that starting point.
function makeResizable(handle, { start, move, end }) {
  let drag = null;
  handle.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, from: start() };
    document.body.classList.add("resizing");
  });
  handle.addEventListener("pointermove", (e) => {
    if (!drag) return;
    move(drag.from, e.clientX - drag.x, e.clientY - drag.y);
    applyLayout();
  });
  const stop = () => {
    if (!drag) return;
    drag = null;
    document.body.classList.remove("resizing");
    saveLayout();
    if (end) end();
  };
  handle.addEventListener("pointerup", stop);
  handle.addEventListener("pointercancel", stop);
}

// Top bar: pull the bottom edge down to grow. The bar is ~3x its font-size
// tall, so dividing by 3 keeps the edge roughly under your cursor.
makeResizable($("topbar-handle"), {
  start: () => layout.topbar,
  move: (from, dx, dy) => { layout.topbar = clamp(from + dy / 3, 14, 40); },
  end: () => network.redraw(), // graph area changed height
});

// Pie box sits bottom-left, handle at its top-right corner: right or up = bigger.
makeResizable($("stats-handle"), {
  start: () => layout.stats,
  move: (from, dx, dy) => { layout.stats = clamp(from + (dx - dy) / 2, 200, 700); },
});

// Side panel sits top-right, handle at its bottom-left corner: left = wider, down = taller.
makeResizable($("panel-handle"), {
  start: () => ({ w: $("panel").offsetWidth, h: $("panel").offsetHeight }),
  move: (from, dx, dy) => {
    const mainH = document.querySelector("main").clientHeight;
    layout.panelW = clamp(from.w - dx, 280, 900);
    layout.panelH = clamp(from.h + dy, 250, mainH - 32);
  },
});

// --- Pie chart ---------------------------------------------------------------

const statsChart = new Chart($("stats-chart"), {
  type: "pie",
  data: { labels: [], datasets: [{ data: [], backgroundColor: [] }] },
  options: { animation: { duration: 300 }, plugins: { legend: { position: "bottom", labels: { boxWidth: 12 } } } },
});

// READ: GET /api/stats counts the themes you typed, grouped by style.
async function refreshStats() {
  const { counts, untagged, total } = await api("GET", "/api/stats");
  const labels = Object.keys(counts);
  const values = Object.values(counts);
  const colors = labels.map(styleColor);
  if (untagged) { labels.push("untagged"); values.push(untagged); colors.push(NO_STYLE_COLOR); }

  statsChart.data.labels = labels;
  statsChart.data.datasets[0].data = values;
  statsChart.data.datasets[0].backgroundColor = colors;
  statsChart.update();
  $("stats-empty").hidden = total > 0;
  document.querySelector("#stats .chart-box").hidden = total === 0;
}

// --- Undo / redo ---------------------------------------------------------------

function applyHistoryButtons() {
  $("btn-undo").disabled = busy || !historyState.undo;
  $("btn-redo").disabled = busy || !historyState.redo;
  $("btn-undo").textContent = historyState.undo ? `Undo ${historyState.undo}` : "Undo";
  $("btn-redo").textContent = historyState.redo ? `Redo ${historyState.redo}` : "Redo";
}

// READ: what would Undo / Redo do right now?
async function refreshHistory() {
  historyState = await api("GET", "/api/history");
  applyHistoryButtons();
}

function undoRedo(which) {
  withLoading(which === "undo" ? "Undoing..." : "Redoing...", async () => {
    const r = await api("POST", `/api/history/${which}`);
    historyState = { undo: r.undo, redo: r.redo };
    await syncBoard();
    refreshStats();
    showStatus(`${which === "undo" ? "Undid" : "Redid"}: ${r.done}`);
  });
}

// Every change to the board also changes what Undo/Redo can do.
function afterChange() {
  refreshStats();
  refreshHistory();
}

// --- Menu ----------------------------------------------------------------------

function setMenu(open) {
  $("menu-list").hidden = !open;
  $("menu-btn").setAttribute("aria-expanded", String(open));
}
$("menu-btn").addEventListener("click", () => setMenu($("menu-list").hidden));
document.addEventListener("click", (e) => { if (!e.target.closest(".menu")) setMenu(false); });
$("menu-list").addEventListener("click", (e) => { if (e.target.closest("button")) setMenu(false); });

$("btn-undo").addEventListener("click", () => undoRedo("undo"));
$("btn-redo").addEventListener("click", () => undoRedo("redo"));
$("btn-reload").addEventListener("click", () =>
  withLoading("Reloading...", async () => {
    await syncBoard();
    await Promise.all([refreshStats(), refreshHistory()]);
    showStatus("Board reloaded from MongoDB.");
  }));
$("btn-fit").addEventListener("click", () => network.fit({ animation: true }));
$("btn-reset-layout").addEventListener("click", () => {
  layout = { ...DEFAULT_LAYOUT };
  applyLayout();
  saveLayout();
  network.redraw();
});

// DELETE all: wipe the board (undoable, so a simple confirm is enough).
$("btn-delete-all").addEventListener("click", () => {
  if (!ideasById.size) return showStatus("The board is already empty.");
  if (!confirm(`Delete all ${ideasById.size} cards? You can undo this from the menu.`)) return;
  withLoading("Deleting everything...", async () => {
    const data = await api("DELETE", "/api/ideas");
    ideasById.clear();
    nodes.clear();
    edges.clear();
    $("empty").hidden = false;
    closePanel();
    afterChange();
    showStatus(`Deleted ${data.deleted} cards. Undo is in the menu.`);
  });
});

// Keyboard shortcuts: Ctrl+Z undo, Ctrl+Y or Ctrl+Shift+Z redo.
// Skipped while typing, so Ctrl+Z still undoes text in an input box.
document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.target.closest("input, textarea")) return;
  const key = e.key.toLowerCase();
  if (key === "z" && !e.shiftKey && historyState.undo) { e.preventDefault(); undoRedo("undo"); }
  if ((key === "y" || (key === "z" && e.shiftKey)) && historyState.redo) { e.preventDefault(); undoRedo("redo"); }
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") setMenu(false); });

// --- Side panel / notecard ---------------------------------------------------

function openPanel(id) {
  selectedId = id;
  const idea = ideasById.get(id);
  $("card-phrase").textContent = idea.phrase;
  const style = idea.style || "untagged";
  $("card-style").textContent = idea.parent_id ? style : `your theme · ${style}`;
  $("card-style").style.background = styleColor(idea.style);
  $("card-description").textContent = idea.description || "No description yet. Click Edit to write one.";
  $("card").classList.remove("flipped");
  showEditForm(false);
  $("panel").hidden = false;
  network.selectNodes([id]);
}

function closePanel() {
  selectedId = null;
  $("panel").hidden = true;
  network.unselectAll();
}

function showEditForm(show) {
  $("edit-form").hidden = !show;
  $("card-actions").hidden = show;
  $("edit-error").hidden = true;
  if (show) {
    const idea = ideasById.get(selectedId);
    $("edit-phrase").value = idea.phrase;
    $("edit-description").value = idea.description;
    $("edit-phrase").focus();
  }
}

$("card").addEventListener("click", () => $("card").classList.toggle("flipped"));
$("panel-close").addEventListener("click", closePanel);
$("btn-edit").addEventListener("click", () => showEditForm(true));
$("edit-cancel").addEventListener("click", () => showEditForm(false));

// --- Card actions (each one is a REST call) ----------------------------------

// CREATE: type a theme -> server tags it, links related themes, spawns suggestions.
$("theme-form").addEventListener("submit", (e) => {
  e.preventDefault(); // stop the browser's normal page-reloading form submit
  const phrase = $("theme-input").value.trim();
  if (!phrase) {
    $("form-error").textContent = "Type a theme first.";
    $("form-error").hidden = false;
    return;
  }
  $("form-error").hidden = true;

  withLoading(`Growing themes from "${phrase}"...`, async () => {
    const data = await api("POST", "/api/ideas", { phrase });
    addIdeas(data.created);
    $("theme-input").value = "";
    const root = data.created[0];
    network.once("stabilized", () => network.fit({ animation: true }));
    openPanel(root.id);
    afterChange();
    const links = root.related_ids.length;
    if (data.ai_error) showStatus(`Saved your theme, but the AI had trouble: ${data.ai_error}. Try Expand.`, { error: true });
    else showStatus(`Added ${data.created.length - 1} themes${links ? `, linked to ${links} related theme${links === 1 ? "" : "s"}` : ""}.`);
  });
});

// CREATE (more): branch new suggestions off the selected idea.
$("btn-expand").addEventListener("click", () => {
  const id = selectedId;
  withLoading("Thinking up more themes...", async () => {
    const data = await api("POST", `/api/ideas/${id}/expand`);
    addIdeas(data.created);
    network.focus(id, { scale: 1, animation: true });
    afterChange();
    showStatus(`Added ${data.created.length} themes.`);
  });
});

// UPDATE: save edits to phrase/description.
$("edit-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const phrase = $("edit-phrase").value.trim();
  const description = $("edit-description").value.trim();
  if (!phrase) {
    $("edit-error").textContent = "Phrase can't be empty.";
    $("edit-error").hidden = false;
    return;
  }
  const id = selectedId;
  withLoading("Saving...", async () => {
    const updated = await api("PATCH", `/api/ideas/${id}`, { phrase, description });
    addIdeas([updated]);
    openPanel(id);
    afterChange();
    showStatus("Saved.");
  });
});

// DELETE: remove the idea and everything branching off it.
$("btn-delete").addEventListener("click", () => {
  const id = selectedId;
  const idea = ideasById.get(id);
  if (!confirm(`Delete "${idea.phrase}" and every theme branching off it?`)) return;
  withLoading("Deleting...", async () => {
    const data = await api("DELETE", `/api/ideas/${id}`);
    const gone = new Set(data.deleted);
    for (const g of gone) ideasById.delete(g);
    nodes.remove(data.deleted);
    // Remove every edge touching a deleted node (parent links and dashed links).
    edges.remove(edges.getIds({ filter: (e) => gone.has(e.from) || gone.has(e.to) }));
    // Survivors that pointed at a deleted theme: the server already removed
    // those ids, so mirror that locally.
    for (const other of ideasById.values()) {
      other.related_ids = other.related_ids.filter((r) => !gone.has(r));
    }
    $("empty").hidden = ideasById.size > 0;
    closePanel();
    afterChange();
    showStatus(`Deleted ${data.deleted.length} card${data.deleted.length === 1 ? "" : "s"}.`);
  });
});

// --- Start up ----------------------------------------------------------------

applyLayout();
withLoading("Loading your board...", async () => {
  await syncBoard();
  await Promise.all([refreshStats(), refreshHistory()]);
  $("status").hidden = true;
  network.once("stabilized", () => network.fit());
});
