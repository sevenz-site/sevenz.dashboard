<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Para cualquier asistente de IA, no solo Claude

**Las reglas de este proyecto están en `CLAUDE.md`.** El nombre es histórico: valen igual para
Codex, Cursor, Gemini, Copilot o cualquier otro. Antes de cualquier trabajo, léelo entero, y
también `DESIGN-SYSTEM.md`. Decisión del dueño del 2026-11-30: *«nada debe depender de claude,
todo se debe poder abrir desde otro proveedor de AI, incluyendo los skills»*. Este archivo
existe porque la mayoría de esas herramientas cargan `AGENTS.md` solas y no `CLAUDE.md`.

**Las skills son Markdown**, en `.claude/skills/<nombre>/SKILL.md`, con su `name` y su
`description` arriba. Cuando la tarea encaje con una `description`, lee esa skill entera y
síguela. Son cinco aquí (`release`, `qa-regression-checklist`, `help-center-sync`,
`new-api-risk-review`, `analytics-event`) y dos fuera del repo (`sevenz-ds` en `../.claude/skills/` y
`sevenz-brand-voice`, en el paquete de arranque). Lo que dice cuándo correr cada una está en
`CLAUDE.md`, «Skills that apply automatically».

**Los documentos privados** (`PENDIENTES.md`, `LIBERACIONES.md`, planes) están en `../docs`,
una carpeta hermana. Cómo montarlo todo desde cero: `../docs/arranque/LEEME-PRIMERO.md`.

**Lo que solo existe en Claude**, dicho para que no se suponga: las reglas que nombran un modelo
(Fable 5.2 para el `qa-regression-checklist`, Opus 5.5 para lo demás), los nombres de
herramientas `mcp__…` y las tareas programadas de la app de Claude. Con otro proveedor, el
checklist corre con **el modelo más capaz de ese proveedor** (decisión del dueño del 2026-11-30,
*«El más capaz»*), con la misma parada para confirmarlo; el detalle está al principio de la
skill. Las herramientas `mcp__…` son
servidores MCP (Figma, Drive) que otros clientes también conectan.
