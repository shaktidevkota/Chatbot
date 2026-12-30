# Nepal Legal Intelligence

A local-first legal research workspace for organizing Nepal-law sources, analyzing selectable text in PDFs, and asking source-grounded questions. The application does not ship an authoritative legal corpus and is not a substitute for advice from a qualified Nepal legal professional.

## Architecture

- **Frontend:** React 19 and Vite 8. The active React app is in `client/src`.
- **Backend:** Node.js ES modules and Express 5. Helmet, CORS, bounded JSON requests, validation, and in-memory rate limiting protect the API.
- **AI:** Ollama is the default provider for chat and embeddings. OpenRouter is an optional, explicitly selected provider.
- **Legal library:** Operator-imported JSON sources and embeddings are kept in the Git-ignored `server/data` folder. Retrieval combines keyword matching and local Ollama embeddings when available. Only active documents with two current, independent reviewer approvals are eligible.
- **Browser storage:** Conversations, extracted PDF text, case workspaces, and saved research are stored in IndexedDB for the current browser origin.
- **Tests:** Node's built-in test runner and ESLint.

The verified-source library starts empty. Without an eligible source or user-selected document pages, the API declines to make a legal answer rather than inventing a citation. Human review is an attestation; it does not independently establish current legal force.

## Implemented workspace features

- Local PDF page extraction with direct-text preview and page citations.
- Extractive PDF metadata heuristics for dates, entities, obligations, deadlines, and clause candidates; these are not legal determinations.
- Editable case workspaces with private summaries and research notes.
- Saved research, search history, JSON export, and print-friendly report export.
- Official source registry and structured, two-reviewer verification workflow.
- Separate document lifecycle and verification states, administrator authorization, audit history, and soft withdrawal.
- Backup-first legacy JSON migration; legacy verified labels are demoted pending new review.
- Verified-only keyword/hybrid retrieval with metadata filtering, deduplication, section/chapter hierarchy, citation validation, and insufficient-evidence fallback.
- OCR is not bundled; scanned PDFs are shown as OCR-required and can only be handled after an optional local OCR workflow is added.

## Requirements

- Node.js 20.19 or newer and npm.
- Ollama for local inference (optional if using OpenRouter instead).
- For semantic legal retrieval, the configured Ollama embedding model must be installed as well as the chat model.

## Install

Run these commands from the repository root in PowerShell:

```powershell
npm install
npm install --prefix client
npm install --prefix server
if (-not (Test-Path server\.env)) { Copy-Item server\.env.example server\.env }
if (-not (Test-Path client\.env)) { Copy-Item client\.env.example client\.env }
```

By default, the backend expects Ollama at `http://127.0.0.1:11434`, with `llama3.2:latest` for chat and `nomic-embed-text:latest` for embeddings. Install/start Ollama and make the configured models available locally, for example:

```powershell
ollama pull llama3.2
ollama pull nomic-embed-text
```

No OpenRouter key is needed for the default local provider. To use OpenRouter, put a valid `OPENROUTER_API_KEY` in `server\.env` (or the backend process environment), set `AI_PROVIDER=openrouter`, and configure `OPENROUTER_MODEL`; the server then requires the key at startup. The key must never be placed in a `VITE_` variable or frontend environment file. Do not copy or reuse the previously exposed credential.

### Environment variables

| Variable | Component | Default | Purpose |
| --- | --- | --- | --- |
| `AI_PROVIDER` | Backend | `ollama` | Default provider: `ollama` or `openrouter`. The UI can explicitly select a configured provider per request. |
| `OLLAMA_BASE_URL` | Backend | `http://127.0.0.1:11434` | Ollama HTTP API origin. |
| `OLLAMA_MODEL` | Backend | `llama3.2:latest` | Default local chat model. |
| `OLLAMA_EMBEDDING_MODEL` | Backend | `nomic-embed-text:latest` | Local source/query embedding model. |
| `OPENROUTER_API_KEY` | Backend | unset | Optional server-only provider credential. |
| `OPENROUTER_MODEL` | Backend | `openai/gpt-3.5-turbo` | OpenRouter model identifier. |
| `AI_TIMEOUT_MS` | Backend | `60000` | Provider timeout, from 1,000 to 300,000 ms. |
| `PORT` | Backend | `5000` | HTTP port. |
| `CORS_ORIGINS` | Backend | Existing development/production allow-list | Comma-separated exact browser origins. |
| `VITE_API_BASE_URL` | Frontend | empty (same-origin) | Backend origin; use `http://localhost:5000` for local development. This value is public, not a credential. |

The server loads only `server\.env` and process environment variables. It never loads `server\.e`. The frontend receives no server credential.

Legal document administration is disabled unless `LEGAL_ADMIN_CREDENTIALS` is configured in `server\.env`. Configure unique server-only bearer tokens for an `admin` and two `legal_reviewer` principals; each token must contain at least 32 characters. See [docs/SETUP.md](./docs/SETUP.md) and [docs/SECURITY.md](./docs/SECURITY.md). Do not expose this shared-secret administration mechanism over plain HTTP beyond loopback.

## Run locally

Start the backend and frontend together:

```powershell
npm run dev
```

Or start them in two PowerShell terminals:

```powershell
npm run dev --prefix server
npm run dev --prefix client
```

Vite normally serves `http://localhost:5173`; the API listens on `http://localhost:5000`. Check backend readiness with:

```powershell
Invoke-RestMethod http://localhost:5000/api/health
```

The response is intentionally minimal: `{ "status": "ok" }`. `GET /api/ai/status` reports model availability and whether OpenRouter is configured, without returning provider URLs or secrets.

## Source ingestion and retrieval

Prepare a UTF-8 JSON file for a source you have obtained and personally checked. Required fields are `id` (letters, digits, dot, underscore, or hyphen), `title`, `documentType`, `issuingAuthority`, `sourceUrl` (HTTPS), `language` (`en`, `ne`, or `mixed`), and `text`. Optional metadata includes `publicationDate`, `actIdentifier`, and `version`. The source text limit is 5 MB.

The import command stores chunks and embeddings under ignored `server\data\legal-library.json`:

```powershell
npm run legal:ingest --prefix server -- --file .\source.json
```

Imports begin with lifecycle `imported` and verification `unverified`; the CLI cannot verify records. After an administrator moves an import to `pending_verification`, two distinct authenticated reviewers must submit structured source and text-comparison evidence. A separate administrator activation is required. Only `active` + `verified` documents with two approvals for the current document fingerprint are eligible for legal retrieval. See [docs/LEGAL_SOURCES.md](./docs/LEGAL_SOURCES.md) for lifecycle and migration behavior.

Embeddings are generated in batches by the configured Ollama instance. If Ollama embeddings are unavailable, import continues with keyword-only retrieval and reports that state. Semantic matching is used only when stored embeddings and Ollama are available; retrieval mode is returned with results.

## PDF and workspace behavior

- PDFs are parsed in the browser with PDF.js. The original file is not sent to the backend or stored; extracted page text and filename are stored locally in IndexedDB.
- Limits: 15 MB, 80 pages, 10,000 extracted characters per page, and 350,000 characters total. Up to four selected page excerpts (2,800 characters each) are sent with a question; prior chat history is trimmed to fit the API request-size limit.
- Image-only/scanned PDFs have no selectable text. OCR is not included; the UI reports that limitation instead of pretending the PDF was analyzed.
- Conversations, case-workspace metadata, extracted text, and saved research are local to the browser profile and origin. They are not encrypted by this app and may be removed by clearing browser site data.
- Ollama prompts remain on the configured Ollama host. A non-local `OLLAMA_BASE_URL` sends them to that host. When OpenRouter is selected, the question, selected history, and supplied excerpts are sent to OpenRouter under its service terms. Provider selection is explicit; there is no silent fallback.

## API compatibility and limits

The existing chat endpoint remains `POST /api`; it accepts `{ "prompt": "...", "history": [] }` and returns a `reply` property. Optional request fields include `evidence`, `provider`, `model`, and `language`. Responses may also contain source metadata and retrieval/provider indicators. Prompt, history, evidence, and JSON body sizes are bounded. Rate limiting is in-memory and per process.

## Tests, lint, audits, and build

```powershell
npm test --prefix server
npm run lint --prefix client
npm run build --prefix client
node --check server\index.js
node --check server\app.js
npm audit
npm audit --prefix client
npm audit --prefix server
```

The frontend production output is written to the ignored `client\dist` directory.

## Deployment and privacy limitations

For a separately deployed frontend and backend, set `VITE_API_BASE_URL` in the frontend build environment and set exact `CORS_ORIGINS` on the backend. Set any OpenRouter credential only in the backend deployment environment. No deployment configuration is changed by this repository setup.

There is no general-user authentication or multi-user isolation. Legal administration uses configured shared bearer secrets and is not SSO or identity proofing. The API rate limiter is in-memory, browser IndexedDB is not encrypted, and the JSON audit history is not tamper-evident. Do not expose this prototype publicly with confidential case material. Legal sources are not bundled, review is a human responsibility, and AI output can be incomplete or wrong.

## Exposed credential and Git history

The old `server/.e` credential is not read by the application, and `server/.e` is ignored and removed from the current Git index. Its local copy may remain; do not copy, inspect, or use it. Revoke it through the provider dashboard and check for other deployments or local environment values that may contain it.

Removing the file from the current index does not remove earlier commits. If the credential was pushed, history cleanup is a separate, disruptive operation. After revocation, a repository maintainer should:

1. Coordinate a repository freeze with collaborators and create a protected backup that will not be published.
2. Make a fresh mirror clone and work only on that copy:

   ```powershell
   git clone --mirror <repository-url> chatbot-history-cleanup.git
   Set-Location chatbot-history-cleanup.git
   git filter-repo --path server/.e --invert-paths
   ```

3. Check all refs before any remote update:

   ```powershell
   git log --all --full-history -- server/.e
   git rev-list --objects --all | Select-String 'server/\.e'
   git remote -v
   ```

   The path checks should return no matching history/object. `git-filter-repo` may remove the `origin` remote; inspect the result and restore the expected remote only if necessary.
4. Coordinate the rewritten history with all collaborators, review branch protections, and only then force-update branches and tags according to the repository's approved recovery plan.

Rewriting changes commit IDs, affects clones and forks, and cannot remove copies already made. Do not run these commands until the key is revoked, the backup is verified, and the repository owner approves the rewrite. This project workflow does not rewrite history, change remotes, commit, or push.
