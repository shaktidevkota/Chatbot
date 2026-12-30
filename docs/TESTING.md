# Testing

```powershell
npm test --prefix server
npm run lint --prefix client
npm run build --prefix client
npm audit
npm audit --prefix client
npm audit --prefix server
```

Backend tests cover configuration, startup, security headers, CORS, validation, provider errors, rate limiting, retrieval, source exclusion, chunking, and persistence.

Lifecycle tests also cover fail-closed authorization, structured review evidence, distinct reviewer approval, active-only retrieval, soft withdrawal, audit records, and backup-first repeatable migration.
