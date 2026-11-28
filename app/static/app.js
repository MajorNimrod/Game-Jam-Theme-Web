// Game Jam Idea Board frontend.
// All data comes from the Flask REST API via fetch() (AJAX). The graph is
// drawn by vis-network from two DataSets: nodes (ideas) and edges (links).

const $ = (id) => document.getElementById(id);

// --- State -------------------------------------------------------------------

const ideasById = new Map();          // id -> idea object from the API
const nodes = new vis.DataSet();      // vis-network re-draws when these change
const edges = new vis.DataSet();
let selectedId = null;
let busy = false;                     // true while a request is in flight
let uiScale = 1.2;                    // set by the "UI size" slider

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
async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// --- Status bar (loading + feedback) ----------------------------------------

let statusTimer;
function showStatus(text, { loading = false, error = false } = {}) {
  clearTimeout(statusTimer);
  $("status-text").textContent = text;
  $("status").classList.toggle("error", error);
  $("status").querySelector(".spinner").hidden = !loading;
  $("status").hidden = false;
  if (!loading) statusTimer = setTimeout(() => ($("status").hidden = true), error ? 6000 : 2500);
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
    font: { color: isRoot ? "#ffffff" : "#23211d", size: Math.round((isRoot ? 18 : 14) * uiScale) },
    chosen: { label: (values) => { values.color = "#23211d"; } }, // dark text when selected
    borderWidth: isRoot ? 4 : 2,
    widthConstraint: { maximum: Math.round(180 * uiScale) },     // wrap long phrases
  };
}

function addIdeas(list) {
  for (const idea of list) {
    ideasById.set(idea.id, idea);
    nodes.update(toNode(idea)); // update = add or replace
    // Solid edge: parent -> child. Its id is the child's id.
    if (idea.parent_id) edges.update({ id: idea.id, from: idea.parent_id, to: idea.id });
    // Dashed edge: theme <-> related theme (the AI judged them related).
    for (const rid of idea.related_ids) {
      edges.update({
        id: `rel-${idea.id}-${rid}`, from: idea.id, to: rid,
        dashes: true, width: 2, color: ROOT_COLOR, length: 350,
      });
    }
  }
  $("empty").hidden = ideasById.size > 0;
}

const network = new vis.Network($("graph"), { nodes, edges }, {
  nodes: { shape: "box", margin: 12 },   // boxes look like little notecards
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

// --- UI size slider ------------------------------------------------------------

function applyScale(value) {
  uiScale = value;
  // Every CSS size is in rem, so changing the root font size scales the UI.
  document.documentElement.style.fontSize = `${16 * value}px`;
  // The graph draws on a canvas (not CSS), so re-style the nodes too.
  nodes.update([...ideasById.values()].map(toNode));
  try { localStorage.setItem("uiScale", value); } catch { /* storage blocked: fine */ }
}

$("ui-scale").addEventListener("input", (e) => applyScale(Number(e.target.value)));
try {
  const saved = Number(localStorage.getItem("uiScale"));
  if (saved) $("ui-scale").value = saved;
} catch { /* storage blocked: use the default */ }
applyScale(Number($("ui-scale").value));

// --- Pie chart ---------------------------------------------------------------

const statsChart = new Chart($("stats-chart"), {
  type: "pie",
  data: { labels: [], datasets: [{ data: [], backgroundColor: [] }] },
  options: { plugins: { legend: { position: "bottom", labels: { boxWidth: 12 } } } },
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
  $("stats-chart").hidden = total === 0;
}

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

// --- Actions (each one is a REST call) ---------------------------------------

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
    refreshStats();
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
    refreshStats();
    showStatus(`Deleted ${data.deleted.length} card${data.deleted.length === 1 ? "" : "s"}.`);
  });
});

// READ: load everything saved in MongoDB when the page opens.
withLoading("Loading your board...", async () => {
  addIdeas(await api("GET", "/api/ideas"));
  await refreshStats();
  $("status").hidden = true;
  network.once("stabilized", () => network.fit());
});
