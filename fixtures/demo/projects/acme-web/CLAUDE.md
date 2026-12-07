# acme-web

Customer dashboard for Acme. React 19 + Vite + TanStack Query.

## Conventions
- Components live in `src/components`, one component per file.
- Server state goes through TanStack Query hooks in `src/api`. No fetch calls in components.
- No `any` in TypeScript. Use `unknown` and narrow it.
- Tailwind utility classes only; no CSS modules.
