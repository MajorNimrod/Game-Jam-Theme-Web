// Game Jam Idea Board frontend.
// All data comes from the Flask REST API via fetch() (AJAX). The graph is
// drawn by vis-network from two DataSets: nodes (ideas) and edges (parent links).

const $ = (id) => document.getElementById(id);

// --- State -------------------------------------------------------------------

const ideasById = new Map();          // id -> idea object from the API
const nodes = new vis.DataSet();      // vis-network re-draws when these change
const edges = new vis.DataSet();
let selectedId = null;
let busy = false;                     // true while a request is in flight

// Colors per suggestion direction; themes you typed (roots) are dark.
const COLORS = {
  root: "#23211d",
  mechanic: "#3b6fd8",
  setting: "#2f9e6b",
  twist: "#c2413a",
  character: "#b7791f",
  tone: "#7b4fc9",
};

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
      background: isRoot ? COLORS.root : "#fffdf7",
      border: COLORS[isRoot ? "root" : idea.direction] || COLORS.root,
      highlight: { background: "#e9eef8", border: COLORS.mechanic },
    },
    font: { color: isRoot ? "#ffffff" : "#23211d", size: isRoot ? 18 : 14 },
    borderWidth: 2,
  };
}

function addIdeas(list) {
  for (const idea of list) {
    ideasById.set(idea.id, idea);
    nodes.update(toNode(idea)); // update = add or replace
    if (idea.parent_id) edges.update({ id: idea.id, from: idea.parent_id, to: idea.id });
  }
  $("empty").hidden = ideasById.size > 0;
}

const network = new vis.Network($("graph"), { nodes, edges }, {
  nodes: {
    shape: "box",                        // boxes look like little notecards
    margin: 10,
    widthConstraint: { maximum: 180 },   // wrap long phrases
  },
  edges: { color: "#c9c2b5", smooth: false },
  physics: { solver: "forceAtlas2Based", stabilization: { iterations: 150 } },
});

network.on("click", (e) => {
  if (e.nodes.length) openPanel(e.nodes[0]);
  else closePanel();
});

// --- Side panel / notecard ---------------------------------------------------

function openPanel(id) {
  selectedId = id;
  const idea = ideasById.get(id);
  $("card-phrase").textContent = idea.phrase;
  $("card-direction").textContent = idea.parent_id ? idea.direction || "idea" : "your theme";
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

// CREATE: type a theme -> server saves it and spawns connected suggestions.
$("theme-form").addEventListener("submit", (e) => {
  e.preventDefault(); // stop the browser's normal page-reloading form submit
  const phrase = $("theme-input").value.trim();
  if (!phrase) {
    $("form-error").textContent = "Type a theme first.";
    $("form-error").hidden = false;
    return;
  }
  $("form-error").hidden = true;

  withLoading(`Growing ideas from "${phrase}"...`, async () => {
    const data = await api("POST", "/api/ideas", { phrase });
    addIdeas(data.created);
    $("theme-input").value = "";
    const root = data.created[0];
    network.once("stabilized", () => network.fit({ animation: true }));
    openPanel(root.id);
    if (data.ai_error) showStatus(`Saved your theme, but suggestions failed: ${data.ai_error}. Try Expand.`, { error: true });
    else showStatus(`Added ${data.created.length - 1} ideas.`);
  });
});

// CREATE (more): branch new suggestions off the selected idea.
$("btn-expand").addEventListener("click", () => {
  const id = selectedId;
  withLoading("Thinking up more ideas...", async () => {
    const data = await api("POST", `/api/ideas/${id}/expand`);
    addIdeas(data.created);
    network.focus(id, { scale: 1, animation: true });
    showStatus(`Added ${data.created.length} ideas.`);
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
  if (!confirm(`Delete "${idea.phrase}" and every idea branching off it?`)) return;
  withLoading("Deleting...", async () => {
    const data = await api("DELETE", `/api/ideas/${id}`);
    for (const gone of data.deleted) ideasById.delete(gone);
    nodes.remove(data.deleted);
    edges.remove(data.deleted); // edge ids match child ids (see addIdeas)
    $("empty").hidden = ideasById.size > 0;
    closePanel();
    showStatus(`Deleted ${data.deleted.length} idea${data.deleted.length === 1 ? "" : "s"}.`);
  });
});

// READ: load everything saved in MongoDB when the page opens.
withLoading("Loading your board...", async () => {
  addIdeas(await api("GET", "/api/ideas"));
  $("status").hidden = true;
  network.once("stabilized", () => network.fit());
});
