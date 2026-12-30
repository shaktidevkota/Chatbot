# Setup

Requirements: Node.js 20.19+, npm, and optionally Ollama.

```powershell
npm install
npm install --prefix client
npm install --prefix server
Copy-Item server\.env.example server\.env
Copy-Item client\.env.example client\.env
npm run dev
```

Legal document administration is disabled unless `LEGAL_ADMIN_CREDENTIALS` is configured in `server\.env`. Generate three independent 32-byte tokens locally (one admin and two reviewers), for example:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Place the generated token strings in the server-only JSON environment variable, with unique actor IDs and roles, for example:

```text
LEGAL_ADMIN_CREDENTIALS=[{"token":"<admin-token>","actorId":"local-admin","role":"admin"},{"token":"<reviewer-one-token>","actorId":"reviewer-one","role":"legal_reviewer"},{"token":"<reviewer-two-token>","actorId":"reviewer-two","role":"legal_reviewer"}]
```

Do not commit the real values, put them in a frontend `VITE_` variable, or paste them into support logs. Mutating API endpoints return `503` until configured. Authenticated reviewers can submit evidence; two distinct reviewers are required for `verified`, and an admin must separately activate the document. See [SECURITY.md](./SECURITY.md) and [LEGAL_SOURCES.md](./LEGAL_SOURCES.md).

Ollama setup:

```powershell
ollama pull llama3.2
ollama pull nomic-embed-text
```

Start Ollama locally. A hosted backend cannot reach a developer's local Ollama unless explicitly network-configured.
