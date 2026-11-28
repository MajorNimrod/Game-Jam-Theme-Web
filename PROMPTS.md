# Prompt log

Exact prompts used to build this project (needed for README question 2).
Paste each new prompt under the right section as you go.

## Planning chat (Claude, 2026-11-28)
<!-- TODO (Jake): paste your prompts from the planning chat here -->
Build something cool with AI! Alternative formats
Due Sunday by 8pm Points 50 Submitting a text entry box, a website url, a media recording, or a file upload
(1) Build an MVP web app that demonstrates a meaningful feature powered by the student’s chosen AI tool(s). The stack must include:

Docker: App runs via Docker (single docker-compose.yml or multi-container setup).
Flask: Backend API server using Flask.
Javascript + AJAX: Frontend uses vanilla JS (or minimal framework) to call API endpoints asynchronously.
MongoDB: Persist application data (users, items, logs, results, etc.).
REST: Design a clear REST API for the app (CRUD operations at minimum).
UX: Deliver a simple, usable UI -- think flow, clarity, feedback, loading states, validation.
(2) Suggested AI tool choices (pick one)
Students may use any AI tool(s) they prefer for idea generation, prototyping, code-assist, or model hosting. Non-exhaustive examples:
OpenAI (ChatGPT, GPT-4o family) -- code generation, debugging, natural language for prompts.
Claude (Anthropic) -- reasoning and coding help.
GitHub Copilot -- in-editor code completion.
Hugging Face Inference & Spaces -- host or call models for NLP / image tasks.
Replicate -- run existing models (e.g., image, audio).
LangChain / LlamaIndex -- connect models to external data.
Stable Diffusion / Midjourney -- image assets / illustrations for UX.
Google Vertex AI -- managed model deployment (if available).
Any open-source model you can run locally (Llama, Mistral, etc.) -- optional.
Students should state which AI tool(s) they used and exactly how in the README.

(3) Submission instructions (exact)
Bitbucket repo
Upload entire project code to Bitbucket.

Share the repository URL by the deadline (same pattern used for prior projects).

DO NOT include any real credentials (no credential.ini with secrets). A sample credentials file with placeholders is fine.

README file -- must answer the questions listed under (4) below.

Video demo

Record a short video (2-3 minutes max.) demonstrating the app.

Upload the video to Canvas and include the Canvas link in the repo's README.
(4) README -- required contents and questions

The README must be well-written and include the following sections:
Project title and one-sentence summary.

Tech stack (explicit: Docker, Flask version, MongoDB version, JS libs).

How to run locally (exact commands; e.g., docker-compose up --build, ports used).

How to run tests (if any).

Bitbucket URL (top of README).

Canvas video link.

Answer these questions in plain text (required):
What is cool about your project? (Be concrete: what makes it unique or interesting?)
What AI tool(s) did you use, and for what specific tasks (e.g., prompt generation, code completion, text generation, model inference)? Include exact prompts or model endpoints you used (if not secret).
What did you learn by applying the code / building the project?
What were the main technical challenges? How did you solve them?
(5) Suggested project ideas (pick one or invent your own)

Pick something small but polished that showcases AI integration + good UX. Here are some "examples." Please free to pick one from these examples or build you own (and note that you need not have AI in the software).

AI FAQ assistant builder -- input a product doc, query via natural language, store Q/A pairs.
Smart idea board -- user submits an idea, AI expands into a 1-paragraph pitch + tags; save/query ideas.
Image prompt optimizer -- user types a free prompt, AI suggests improved prompts; results saved.
Code snippet explainer -- paste code, AI returns an explanation & TODOs; store history.
Recipe recommender -- input ingredients, AI suggests recipes and stores favorites.
News summarizer -- supply article links, AI summarises and stores summaries with tags.
Chat with stored context -- simple chat UI where AI has access to a small MongoDB knowledge base for context.
Sentiment-driven task prioritizer -- upload tasks, AI tags sentiment and suggests next actions.

Okay this is the assignment I need to do. Put this into memory for this project. I'm going to need to follow all of this. Then we can brainstorm my project idea. I want to keep the scope low and simple and easy to test

I ilke the game jam idea board. I basically want to throw a game jam idea, and then it makes a little web graphic (like obsidian graph) that populates some nearby suggested ideas.

Docker is being installed on my laptop (its on my desktop and im not home until tonight at 8pm). For the runtime AI, up to you. My pc is powerful enough for it, just dont want to spend $.

## Build session (Claude Code, Claude Opus 5.5, 2026-11-28)
1. "This is for a project im working on. We're using github. This folder has the repo. Remember, keep the scope small but fulfill all the requirements"
2. "A node should hode a short theme phrase and a description on the backside like a notecard. This is the demo machine the one with the laptop 4090. I can put in maybe 8 hours total. We can use AI as much as we want"
3. "I had to install wsl and ubuntu and fix docker. all good now. try again where you left off"
4. "Commit to step 1 first then write step 2"
5. "Yes lets do that" (commit Step 2, build Step 3 frontend)
6. "it works. Lets test step 4"
7. "it works. Although those suggestions shouldn't be game suggestions, they should be more theme suggestions. Some other changes.
   1. UI scaling needs to be added. The UI bar at the top and panel on the right is too small.
   2. Some cards overlap each other too much.
   3. Black cards should connect to other black cards if they relate. Maybe use A* pathfinding since its simple, or somehting approximate.
   4. I would like a pie chart to visualize what style of theme is popular. Do people want angry games, gimmick games, etc."
   - Follow-up choices: link roots by asking the AI; styles = mood/gimmick/world/concept/twist; pie counts only typed themes.

8. "This all looks good. Lets do a commit. Next I want to go over cleaning this all up. I did some integration testing and I feel like the UI isn't really great to use when you consider the way you scale UI. An AJAX slider is troublesome since the UI scales AS YOU SCALE the slider making you lose control of it. I think we should just increase the size of the elemets of the top bar as well as the pie chart and have them be rescaleable. The top bar should scale like you can pull it down (and the elements should scale as well). The pie chart should be able to scale diagonally too. Same with the side panel.

   There should be a  menu on the top right with buttons that use the REST calls (such as Delete all. undo, redo, etc. On top of that, I'd like there to be a little notificaiton that pops up when it saves to MongoDB"

9. "This looks solid. Lets commit and do the README."

## Runtime model prompts (Ollama)
Both models run locally in the `ollama` container. The source of truth is [app/ai.py](app/ai.py).

| Job | Model | Endpoint | Settings |
|---|---|---|---|
| Suggest related themes | `llama3.1:8b` | `POST http://ollama:11434/api/chat` | `format` = JSON schema, `temperature: 0.9`, `stream: false`, `keep_alive: "30m"` |
| Tag a typed theme's style | `llama3.1:8b` | `POST http://ollama:11434/api/chat` | `format` = JSON schema, `temperature: 0` |
| Link related typed themes | `nomic-embed-text` | `POST http://ollama:11434/api/embed` | input `"clustering: {phrase}"`; cosine similarity >= 0.76 means related |

`{STYLE_GUIDE}` below stands for:
> mood = a feeling or tone (e.g. 'Rage', 'Cozy apocalypse'); gimmick = a rule or restriction (e.g. 'One button', 'Only one'); world = a place or setting (e.g. 'Under the sea', 'Tiny world'); concept = an abstract idea (e.g. 'Balance', 'Connections'); twist = a reversal or surprise (e.g. 'Roles reversed', 'It's not what it seems').

### Suggest (`SUGGEST_PROMPT`, system message)
> You are a game jam theme brainstorming partner. A game jam theme is a short prompt (1-5 words) that every participant builds a game around, like 'Only one', 'Roles reversed', 'Out of control' or 'Tiny world'. Given a theme, suggest new, related game jam THEMES. Do not pitch games. Each suggestion has a short theme phrase (1-5 words) and a 1-2 sentence description of the ways jam participants could interpret that theme. Give exactly 5 themes, each with a different style: {STYLE_GUIDE} Every suggestion must clearly connect to the given theme. Never use the style name itself in the phrase.

User message template:
```
Theme: {phrase}
Details: {description}                                   (only if the card has one)
Already on the board (do not repeat these): {a}; {b}     (only on Expand)
```
Schema: `{"themes": [{"phrase", "description", "style" (enum)}]}` with `minItems`/`maxItems` = 5.

### Classify (`CLASSIFY_PROMPT`, system message)
> You sort game jam themes. Pick the one style that best fits the theme: {STYLE_GUIDE}

User message: `Theme: {phrase}`. Schema: `{"style": enum}`.

### Prompt and design iteration (README question 4 material)
1. **Off-theme game ideas.** v1 asked for "game ideas" with directions (mechanic/setting/twist/character/tone). Testing "Only one" gave off-theme results ("Dystopian Blues") and label reuse ("Mechanical Singularity Unleashed"). Added "must clearly connect" and "never use the direction name".
2. **Games instead of themes.** Jake wanted jam *themes*, not game pitches. Rewrote the prompt to define a jam theme with examples, plus "Do not pitch games". Switched directions to theme styles.
3. **Too few suggestions.** "Only one" once returned 2 themes. Added `minItems`/`maxItems` to the schema, and it now returns exactly 5.
4. **Linking themes with the chat model failed.** v1 gave the chat model a numbered list of existing themes and asked which were related. It over-linked ("Under the sea" -> Rage, rage, anger). Temperature 0 plus a worked example still linked "Under the sea" -> "Only one". Asking for a 0-10 score per theme was worse. **Fix:** switched to embeddings (`nomic-embed-text`) and cosine similarity. Measured scores: same-meaning pairs 0.77-0.92 (Rage/Fury 0.83, Under the sea/Deep ocean 0.83, Lonely/Alone in the dark 0.81), unrelated pairs <= 0.72. The threshold was set at 0.76. The chat model now only tags the style.
