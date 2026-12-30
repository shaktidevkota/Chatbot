# Architecture

- `client/`: React 19 + Vite browser application.
- `server/`: Node.js + Express API.
- Browser storage: IndexedDB for conversations, PDFs, cases, and saved research.
- Legal library: Git-ignored JSON containing imported extracted text, chunks, and embeddings in `server/data/legal-library.json`.
- Legal lifecycle: document lifecycle and verification state are separate. Retrieval requires `active`, `verified`, and two distinct current approvals.
- Administration: optional bearer credentials configured server-side; document mutations fail closed when no administrator credentials are configured.
- AI: Ollama chat default; OpenRouter is explicitly selected and server-configured.

The frontend never receives the OpenRouter key. Uploaded PDF files are processed in the browser and are not sent to the backend; only selected page excerpts are sent with an explicit chat request.

The current local JSON store is not a tamper-evident audit database. Review history is append-only through the API, but an operator with filesystem access can edit it. No authentication or multi-user case storage is provided for general users.
