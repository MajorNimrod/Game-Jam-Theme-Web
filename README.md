# Game Jam Idea Board

**Repository:** [Github Repo](https://github.com/MajorNimrod/Game-Jam-Theme-Web)
**Video demo (Canvas):** [Demo](https://uoregon-my.sharepoint.com/:v:/g/personal/jhouse_uoregon_edu/IQB_L39GJBG2Sr-4pyFOCxpNAXhNPiApkN-IxXBPN7aBjy4?nav=eyJyZWZlcnJhbEluZm8iOnsicmVmZXJyYWxBcHAiOiJPbmVEcml2ZUZvckJ1c2luZXNzIiwicmVmZXJyYWxBcHBQbGF0Zm9ybSI6IldlYiIsInJlZmVycmFsTW9kZSI6InZpZXciLCJyZWZlcnJhbFZpZXciOiJNeUZpbGVzTGlua0NvcHkifX0&amp;e=ZibHSV)

Type a game jam theme and a local AI grows a web of related themes around it as flippable notecards. Themes you type are tagged by style, linked to similar themes and charted on a pie.

![Graph of themes branching from typed themes, with a notecard side panel and a style pie chart](docs/screenshot.png)
<!-- TODO: add docs/screenshot.png, or delete this line -->

---

## Features

- **Add a  game jam theme** (such as "Only one"). The app saves it, then the AI spawns 5 related jam themes linked to it in the graph.
- **Notecards:** click any card to open it in the side panel. The front shows the theme phrase, and flipping it shows how jammers could interpret it. Edit, delete, or **Expand** to branch 5 more themes off any card.
- **Style tags:** every theme is tagged as one of *mood*, *gimmick*, *world*, *concept* or *twist*, and its border color shows which.
- **Related themes link up:** themes you type are compared by meaning, using embeddings. Related ones get a dashed line (Rage ↔ Fury, Under the sea ↔ Deep ocean).
- **Pie chart:** shows what styles of theme you've been asking for, using a MongoDB aggregation.
- **Undo / redo** (menu or Ctrl+Z / Ctrl+Y) for every change, stored in MongoDB, so it survives a refresh. **Delete all** can be undone too.
- **UX:** loading spinner while the AI works, validation messages, a "Saved to MongoDB" toast after every write, and resizable top bar, pie box and side panel.
- **Runs offline and free:** both AI models run locally in Docker on the GPU. There are no API keys or credentials.

## Tech stack

| Layer | Technology |
|---|---|
| Containers | Docker Compose (4 services: `web`, `mongo`, `ollama`, `ollama-pull`) |
| Backend | Python 3.12, **Flask 3.1.2**, pymongo 4.15.0, requests 2.32.5 |
| Database | **MongoDB 8.0** (official `mongo:8.0` image) |
| Frontend | Vanilla JavaScript (`fetch` AJAX), HTML, CSS |
| JS libraries | **vis-network 9.1.9** (graph), **Chart.js 4.4.1** (pie chart), both loaded from a CDN |
| AI runtime | **Ollama 0.12.6** with `llama3.1:8b` (chat) and `nomic-embed-text` (embeddings) |
| Tests | pytest 8.4.2 |

## How to run locally

**Requirements:** Docker Desktop and an NVIDIA GPU with about 6 GB of free VRAM (developed on an RTX 4090 Laptop GPU, Windows 11 + WSL 2). See [Running without a GPU](#running-without-a-gpu) if you don't have one.

```bash
git clone https://github.com/MajorNimrod/Game-Jam-Theme-Web
cd <repo-folder>
cp .env.example .env          # Windows PowerShell: Copy-Item .env.example .env
docker compose up --build
```

Then open **http://localhost:5000**.

- **First run:** the `ollama-pull` container downloads both models (about 5 GB), and Ollama keeps them in a volume. Wait until `docker compose logs ollama-pull` shows `success` twice.
- **First theme after startup:** it takes about 30 s while the model loads into VRAM. After that, each theme takes about 5 s.
- **Stopping:** `docker compose down` keeps your data. `docker compose down -v` also deletes the database and models.

| Port | Service |
|---|---|
| 5000 | Flask app (web UI + REST API) |
| 27017 | MongoDB (optional, for MongoDB Compass) |
| 11434 | Ollama (optional, to call the models directly) |

### Running without a GPU

Set `AI_MODE=mock` in `.env`. The app then uses built-in fake suggestions instead of the models. Start only the web app and database:

```bash
docker compose up --build --no-deps web mongo
```

## How to run tests

With the containers running:

```bash
docker compose exec web pytest
```

There are 29 tests: 19 cover the REST API (CRUD, validation, subtree delete, links, stats, undo/redo), and 10 cover cleaning up the AI output and the similarity math. They run in mock mode against a separate `idea_board_test` database, so they need no GPU and never touch your board.

## REST API

All JSON. Ideas are stored in one `ideas` collection. A typed theme has `parent_id: null`, and a suggestion points at the card it branched from.

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/ideas` | List every card (the frontend builds the graph from `parent_id` and `related_ids`) |
| GET | `/api/ideas/<id>` | Get one card |
| POST | `/api/ideas` `{"phrase": "..."}` | Create a typed theme. The AI tags its style, links related themes and spawns 5 suggestions |
| POST | `/api/ideas/<id>/expand` | Spawn 5 more suggestions from a card |
| PATCH | `/api/ideas/<id>` `{"phrase"?, "description"?}` | Edit a card |
| DELETE | `/api/ideas/<id>` | Delete a card and everything branching off it |
| DELETE | `/api/ideas` | Delete all cards |
| GET | `/api/stats` | Count typed themes by style (pie chart) |
| GET | `/api/history` | What Undo / Redo would do: `{"undo": label, "redo": label}` |
| POST | `/api/history/undo` · `/api/history/redo` | Undo / redo the last change (`409` if there is nothing to do) |
| GET | `/api/health` | Flask + MongoDB health check |

Validation errors return `400` with `{"error": "..."}`. If the AI fails while creating a theme, the theme is still saved and the response includes `ai_error`, so the UI can offer Expand as a retry.

## Project layout

```
docker-compose.yml     4 services; GPU passed to ollama
.env.example           sample settings (no secrets needed)
PROMPTS.md             every prompt used to build and run the project
app/
  Dockerfile
  app.py               Flask routes + MongoDB
  ai.py                prompts, JSON schemas, Ollama calls, output validation
  history.py           undo/redo via before/after snapshots
  static/              index.html, style.css, app.js
  tests/               pytest suites
```

---

## Questions

### 1. What is cool about your project?

It turns a single word into a map of ideas you can explore. I run the game development club, and it can sometimes be a challenge to come up with games that branch off of a single theme. I recommend using this as a way to branch of sub-themes for the game jam, rather than as cognitive offloading for your game idea. 

I have two AI models doing different jobs. A chat model writes the themes and sorts them into styles. A separate smaller embedding model judges whether two themes mean the same thing, which is how "Rage" and "Fury" get linked even though they share no words. Both models run locally on my GPU, so the app costs nothing to run and works without internet. Given that we are self-funded, low cost a was a high priority.

The data side goes beyond basic CRUD. The pie chart is a MongoDB aggregation pipeline, and undo/redo is stored in MongoDB as before/after snapshots, so you can undo even after refreshing the page.

### 2. What AI tools did you use, and for what?

**While building (development):**

- **Claude Code** (Anthropic, model Claude Opus 5.5) in VS Code: code generation, explanations, debugging, writing tests, testing the models and drafting this README. I reviewed and tested each step in the browser and asked for changes (theme suggestions instead of game pitches, resizable panels instead of a slider, undo/redo). I primarily used it to make boilerplate easy as well as writing tests. I had some similar code I wrote for a previous project in C#, so I had it reverse engineer it and rewrite it into the backend flask.
- Every prompt I gave is recorded word for word in [PROMPTS.md](PROMPTS.md).

**Inside the app (runtime model inference, all local through Ollama):**

| Task | Model | Endpoint |
|---|---|---|
| Generate 5 related themes | `llama3.1:8b`, temperature 0.9 | `POST http://ollama:11434/api/chat` |
| Tag a typed theme's style | `llama3.1:8b`, temperature 0 | `POST http://ollama:11434/api/chat` |
| Find related typed themes | `nomic-embed-text` | `POST http://ollama:11434/api/embed` |

Chat requests send a JSON schema in Ollama's `format` field, so the model must answer with valid JSON (for example, exactly 5 `{phrase, description, style}` objects). Flask still validates every field before saving. The suggestion system prompt begins:

> You are a game jam theme brainstorming partner. A game jam theme is a short prompt (1-5 words) that every participant builds a game around, like 'Only one', 'Roles reversed', 'Out of control' or 'Tiny world'. Given a theme, suggest new, related game jam THEMES. Do not pitch games. …

The full prompts, schemas and how they changed are in [PROMPTS.md](PROMPTS.md) and [app/ai.py](app/ai.py).

### 3. What did you learn?


- **Docker Compose:** services reach each other by name (`mongodb://mongo:27017`).
  - Named volumes keep data between restarts
  - `deploy` block can hand an NVIDIA GPU to a container (this was particularily cool to get working because I normally only scripted in graphics languages).
- **REST design in Flask:** I got everything to validate in one place and followed CRUD as much as I could.  

  - Errors: (`400` bad input, `404` missing, `409` nothing to undo, `502` AI failed).
- **Small local models need guardrails:** Since I was going to be running this on my local machine, my usage didn't matter as much, but I had to consider a few caveats. 
  - Responses have to be within reason and I wanted it to try and avoid repeating ideas when it expanded from a new connected black node.
  - Pathfinding originally was coupled with the data and then I realized how much of an issue that was, and so then I had to separate data from controller from the AI management.
  
- **Embeddings and cosine similarity:** how to measure whether two pieces of text mean the same thing, and how to pick a threshold from real measurements.
- **MongoDB beyond CRUD:** aggregation pipelines (`$match` → `$group`), `$pull` for cleaning up references, and storing snapshots for undo. This was fun. I love making aggregation pipelines, especially when you consider how game data is stored when making bots (I'm looking at you Starcraft II).
- **Frontend UX details:** disabling buttons during requests, pointer capture for drag handles, and sizing in `em` so a whole panel scales from one number.

### 4. What were the main technical challenges, and how did you solve them?

1. **Linking related themes.** I had the AI link themes that were related by definition, but then I realized it struggled to connect implied connotative meanings of game jam themes that might have been obvious to a human.  **Solution:** switch to an embedding model. I measured cosine similarity on real theme pairs: same-meaning pairs scored 0.77–0.92 and unrelated pairs 0.72 or lower, so 0.76 became the cutoff. This was fun to learn, and I'm glad I kept it to 2D instead of 3D.
2. **Getting usable output from an 8B model.** Early results were off-theme, were game pitches instead of themes, or came back with only 2 items instead of 5. They sounded TERRIBLE. **Solution:** define a jam theme with examples in the prompt, and force exactly 5 items with `minItems`/`maxItems` in the JSON schema. Flask also drops blank or duplicate items and trims long text. Since this is a MVP, I didn't need to polish the quailty of the answers too much as its a prototype.
3. **Undo/redo across every kind of change.** Writing a separate "reverse" for add, edit, delete and delete all would have been error-prone. **Solution:** each change stores snapshots of the affected documents before and after, so one swap function undoes or redoes anything. Deletes also snapshot the other themes whose links get removed. I looked into how game engines use snapshots for their crazy complicated software, and I used a whiteboard to figure out the minimum design I'd need to make it work.
4. **The AI failing partway through a request.** **Solution:** the theme is saved first. If the AI fails after that, the response includes `ai_error` instead of losing your input, and Expand works as a retry. If Expand fails, it throws an error. This would be good to "expand" upon past an MVP.
5. **Resizable UI.** A size slider resized the page while you were dragging it, so you lost hold of it. **Solution:** drag handles on each box, using `setPointerCapture` so the drag never slips. Every size inside each box is in `em`, so it scales from one font-size value. **Note:** It is unconventional to design UI through code, even with AI. With tools like Figma, there are much better ways to design a website.
6. **GPU in Docker on Windows.** Docker Desktop needed WSL 2 installed before it would start, and the GPU was checked with a test container before adding Ollama. I was doing this from my laptop, and also had to remotely connect to my desktop.

### Final Note:
This project was fun for me to work on. After I made it, I did some self-reflection and I honestly feel like AI is such a risky tool to use if it is relied on too much. For this project, I used on it **MUCH** more than I normally would have when coding with APIs and frameworks than I am used to. I didn't feel that great about how I used AI to make this. I reviewed every piece of code it generated. I understand that its very well trained in doing full-stack web development, but I think that I had a hard time with this class when I was tasked to work on the first few projects alone without AI.

I mostly make games and do GPU programming, so this felt foriegn to me. My goal with majoring in CS is not to learn how to code, but moreso to learn how to design techincal products and understand how to work with engineers to make them. My goal has always been to work on the business side of tech. I liked this class because it taught me things other than coding. Thank you.