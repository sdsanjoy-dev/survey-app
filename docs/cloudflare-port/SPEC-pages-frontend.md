# Spec: pages-frontend

## Objective
Deploy the existing React/Vite survey UI on Cloudflare Pages (free tier) as static assets, while keeping local Node dev working. This module covers frontend build/deploy shape and API base-URL configuration needed for a Pages (frontend) + Worker (API) split.

## Assumptions
- Option 2 approved: Neon Postgres remains the database; DB work is not in this module.
- Cloudflare free tier Pages is acceptable (static assets only).
- API will run on a separate Worker origin in production; local dev may still use same-origin `/api` proxy.
- Feature parity is required; this module must not change survey behavior.

## Tech Stack
- Existing: React 18, Vite 5, plain JS/JSX.
- Deploy target: Cloudflare Pages static site build output `dist/`.

## Commands
- Install: `npm install`
- Dev (existing): `npm run dev`
- Build: `npm run build`
- Preview: `npx vite preview --config client/vite.config.js`
- Test: `npm test` and `npm run e2e` (existing; e2e still uses Node server until later modules)

## Project Structure
- `client/` SPA source
- `client/src/components/*` UI
- `client/src/config.js` (new) API base URL helper
- `dist/` build output (generated, ignored)
- `docs/cloudflare-port/` port specs

## Code Style
Use small explicit helpers; no new framework.

```js
export const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
export const apiUrl = (path) => `${API_BASE}${path}`;
```

## Scope / Changes
- Add `VITE_API_BASE_URL` support. Default `''` so existing same-origin `/api` works.
- Replace hardcoded fetch URL strings in client components with `apiUrl('/api/...')` (or equivalent wrapper) while preserving `credentials: 'same-origin'`/current behavior.
- Ensure SPA routing works on Pages (all non-asset routes serve `index.html`).
- Add Pages config/docs note in this module only if needed for frontend artifact (`_redirects` or Pages config); full deploy runbook is `deploy-docs`.

## Boundaries
- Always: keep current UI behavior/routes unchanged; keep `npm run build` green.
- Ask first: changing auth cookie strategy, adding new frontend dependencies, rewriting UI flows.
- Never: commit secrets; hardcode production Worker URL in source.

## Testing Strategy
- Build verification: `npm run build`.
- Unit: `npm test` (no regressions).
- Manual/DevTools smoke: load built app locally, confirm config/auth/report/respond requests hit expected base URL.

## Success Criteria
- `npm run build` produces Pages-ready static assets in `dist/`.
- Frontend API calls use configurable base URL and default to same-origin `/api` when unset.
- Existing local dev/proxy workflow still works.
- SPA deep links (`/surveys/:id/respond`, `/surveys/:id/report`, `/reset`) render via Pages fallback rule.

## Open Questions
- Production Worker origin name (e.g. `https://survey-api.<subdomain>.workers.dev`) — needed for `VITE_API_BASE_URL` at deploy time, not for code.
- Should preview/staging use a separate Worker URL? (default yes via env var.)
