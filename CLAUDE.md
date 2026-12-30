@AGENTS.md

# Sevenz working rules

## Dev-only by default

Every code change, SQL migration, and any git action that touches `main`
only happens when the user explicitly asks for it **in that specific
request**. A prior "go ahead" or a completed launch never carries forward
to the next batch of work — each production-facing action needs its own
explicit green light, no matter how many times it's been given before.

This covers, concretely:
- Writing or editing application code — always on `dev` unless told otherwise.
- Any SQL migration — write it, but do not tell the user to run it against
  production, and do not run it yourself, until they've said to launch.
- `git push` to `main`, or `git push origin dev:main` — never do this
  proactively. Merging `dev` into `main` is a production deploy.
- Anything that touches the production Supabase project directly (SQL
  editor scripts, env vars, dashboard settings).

As of 2026-08-27, dev is a **persistent Supabase branch** of the production
project (branch ref `vzqppwrwnmlbrxizskdh`), not a separate project — this
replaced the old standalone dev project (`ukufbludmpmcgdpqnvtm`, now retired
but left dormant, not deleted). Production is `rabmiyqodnvnrwiartuj`. A
migration still has to be run manually in both the branch and production —
branching only removed "two unrelated projects to remember," not "run every
migration twice."

**Gotcha if another branch is ever created**: branch creation clones
everything in the `public` schema (tables, functions, grants) correctly, but
a trigger defined on `auth.users` does not get cloned, even though the
function it calls does. Concretely, `handle_new_user()` existed on the new
branch but the `on_auth_user_created` trigger firing it didn't, so signups
silently created no `owners` row. A schema check that only verifies the
function exists won't catch this — only one that verifies a real signup
actually produced an owner row will. Fix, if it recurs:

```sql
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
```

**Second gotcha, found 2026-08-28: Storage buckets don't get cloned either.**
Branch creation clones the SQL schema (tables, policies, functions) but not
Storage buckets — the dev branch had zero buckets at all (`logos`,
`attachments` both existed only in production), meaning every logo/attachment
upload would fail outright until this was caught. A schema check that only
verifies `storage.objects` policies exist won't catch this either — the
policies can be perfectly correct while the buckets they apply to don't
exist. Fix, if it recurs (see `supabase/030_dev_storage_buckets.sql` for the
full version matching this project's actual buckets):

```sql
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('<bucket>', '<bucket>', <public bool>, <bytes>, array['<mime>', ...])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
```
Then recreate every policy on `storage.objects` for that bucket — they're
ordinary Postgres policies, droppable/creatable like any other.

## Deploy order, and keeping `dev` and `main` identical

`dev` is where work happens; `main` is production — pushing to it deploys.
Every deploy follows the same four steps, in this order, and step 4 is not
optional bookkeeping: skipping it is what makes step 2 stop working.

**1. Migrations into production first, code second.** Always. The code is
written against the new schema, so shipping it first means every request
hitting the changed function fails. On 2026-09-04, `app/s/[token]/page.tsx`
started passing `p_limit` to `get_shared_balance`; deploying that before
migration 036 would have made *every* share link 404 — Venezuelan as well as
Colombian — instead of fixing the Colombian ones. The reverse order degrades
gracefully instead: the old code's one-argument call still resolved against
the new function and simply defaulted. Prefer the order whose failure mode is
"slightly reduced" over the one whose failure mode is "everyone is down."

**2. Before merging, check for divergence.** Run:

```sh
git diff origin/dev...origin/main
```

Empty means `main` holds no code `dev` lacks, and the merge is safe. **Any
output means stop** — production contains something `dev` doesn't (typically
a hotfix applied straight to `main`), and merging `dev` over it would silently
revert that work. A successful-looking deploy that quietly reinstates a fixed
bug is the failure this check exists to prevent.

Do not substitute `git log origin/dev..origin/main` for this. Counting commits
is not the same question. On 2026-09-04 that log showed 6 commits on `main`
missing from `dev` — which looked alarming and was nothing: all six were
`Merge dev:` commits, the receipts `main` writes each time it takes work from
`dev`, and `dev` never receives back. The file diff was empty. **Commit counts
mislead; the file diff decides.**

**3. Merge with `--no-ff`** so `git log --first-parent origin/main` stays a
clean list of production versions, one line per deploy. That list is the
rollback menu.

**4. Merge `main` back into `dev` immediately after deploying**, so the two
branches are identical again. This changes no code — it only carries the merge
receipt across — and it's what keeps step 2's check meaningful. Without it the
gap grows by one every release, until "6 commits on main" is background noise
nobody reads, and a real hotfix eventually gets overwritten unnoticed.

### Cada versión se congela en `release/vX.Y.Z` y sale de noche

**Decisión del dueño el 2026-11-09**, con clientes nuevos ya usando la app:
*«no quiero hacer deployment durante el día mientras usan la app»*. Eligió una
rama release por versión y quedarse en el plan Hobby de Vercel. **Desde el
2026-12-28 Vercel está en Pro**: lo dijo el dueño ese día, *«vercel está en pro»*.

**Por qué de noche, tal como se decidió.** Vercel cambia de versión sin caída,
pero **Hobby no tiene Skew Protection** (solo Pro y Enterprise, comprobado en su
documentación ese día). Un teléfono que tenía la app abierta durante el despliegue
sigue con el código viejo, y su siguiente acción de servidor falla: la venta que
el tendero tenía armada, con el cliente delante. En Hobby, lo único que lo evita
es desplegar cuando nadie está escribiendo.

**Qué cambia con Pro, y qué no.** Leído en la documentación de Vercel el
2026-12-28. Pro incluye Skew Protection: una pestaña abierta durante el despliegue
sigue hablando con la versión con la que se abrió, también en sus acciones de
servidor.

- **Con el valor por defecto casi no protege a Sevenz.** Solo cubre las pestañas
  abiertas sobre una versión de menos de 12 horas, contadas desde que se creó ese
  despliegue. Sevenz lanza cada varios días: de la `v0.19.0` a la `v0.23.0`, la
  versión anterior tenía entre 19 y 152 horas al salir la siguiente (33 la
  `v0.22.0`). Ninguna de esas pestañas habría estado cubierta. Para que sirva hay
  que subir «Maximum Age» por encima del tiempo entre dos liberaciones, en Vercel →
  proyecto → Settings → Advanced → Skew Protection. Lo cambia el dueño.
- **Parece encendida en producción, sin confirmar.** Ese día los archivos de
  `app.sevenz.site/login` llevaban el identificador del despliegue (`?dpl=`), que
  es lo que Next añade con la protección activa. El dueño no lo ha mirado en el
  panel, ni en cuánto está «Maximum Age».
- **No cubre una acción que termina en `redirect()`**: el destino lo sirve la
  versión nueva y la página se recarga entera (Next 16.2 o más; este repo usa 16.3).
- **No se ha probado** con una pestaña abierta durante un despliegue real.

**«Maximum Age» se queda en 12 horas. Decisión del dueño el 2026-12-28**: *«dejalo
12 horas»*. La tomó con las dos opciones delante. En 12 horas, una venta armada
durante un despliegue de día falla y hay que repetirla: se ve en el momento. Subido
a varios días, esa venta se guarda, pero un teléfono que no cierra la app sigue
todo ese tiempo con la versión vieja, y un arreglo de dinero no le llega sin que
nada avise. Quien proponga subirlo le recuerda esto primero.

**La ventana sigue en pie.** La regla es del dueño y su frase no nombraba el plan:
no quiere desplegar de día mientras usan la app. Y con «Maximum Age» en 12 horas,
la razón técnica tampoco cambió. Solo él la cambia; hasta entonces se lanza de
noche.

**La ventana: 22:00 a 23:00, hora de Venezuela (21:00 en Colombia).** Medido en
producción el 2026-11-09, ventas y movimientos de 30 días por hora: a las 22h hubo
14, el mínimo de la noche (21h: 32, 23h: 22, 0h: 17; de 15h a 17h, entre 78 y 86).
La madrugada está casi vacía, pero a esa hora nadie ve si algo se rompió. **Se
vuelve a medir cuando el número de negocios se duplique**, con esta consulta en
**PRODUCCIÓN** (`rabmiyqodnvnrwiartuj`), de solo lectura:

```sql
select extract(hour from (x.created_at at time zone 'America/Caracas'))::int as hora_venezuela,
       count(*) as registros
from (
  select created_at from public.movements where created_at > now() - interval '30 days'
  union all
  select created_at from public.sales where created_at > now() - interval '30 days'
) x
group by 1
order by 1;
```

**El recorrido.** No cambia los cuatro pasos de arriba: los aplica a la rama
release en vez de a `dev`.

1. **Congelar**, cuando la versión está completa: `git switch -c release/vX.Y.Z
   origin/dev` y su push. Desde ese momento `dev` ya es la versión siguiente.
2. **Cortar la rama release dispara el `qa-regression-checklist`, siempre.**
   Pedido por el dueño el 2026-11-09: *«Se debe ejecutar QA checklist al lanzar a
   la rama release/»*. Corre de día sobre la rama recién cortada, con Fable 5.2 y
   con la misma parada para confirmar el modelo; con `npm run dev` desde esa rama
   y contra la base dev. Su alcance es `git diff origin/main
   origin/release/vX.Y.Z`. Una rama release sin checklist corrido no se mergea a
   `main`. Si después del checklist entra un arreglo a la rama, se vuelven a
   correr las filas que ese arreglo toca antes de la ventana.
3. **Un arreglo que salga del checklist se hace en la rama release** y se mergea a
   `dev` en el acto. Hecho en `dev`, no saldría; hecho solo en la rama, `dev` lo
   rehace o lo pierde.
4. **En la ventana**: migraciones en producción → `git diff
   origin/release/vX.Y.Z...origin/main` vacío → `git merge --no-ff` de la rama en
   `main` → push → comprobación en vivo → etiqueta → back-merge de `main` en `dev`.
   La rama release se borra después; la etiqueta queda.
5. **A la mañana siguiente, antes de las 8:00**, una pasada: el panel de salud de
   `/admin`, y que las ventas del día empiecen a entrar. Los registros de Vercel
   duran un día en Pro, según su documentación (una hora en Hobby, hasta el
   2026-12-28), así que a esa hora todavía enseñan la noche.

#### UNA URL DE VISTA PREVIA SE COMPRUEBA ANTES DE ESCRIBIR NADA EN ELLA

**Regla del dueño el 2026-11-09, para que se cumpla siempre**: *«La URL de vista
previa de la rama release apunta a la base de producción. El checklist
registraría ventas de prueba en negocios reales y nada avisaría. Por eso la regla
dice que, antes de escribir nada en esa URL, se comprueba que apunta a dev. Las
pruebas normales corren en tu computadora y no tienen este riesgo.»*

**Antes de la primera escritura** (una venta, un abono, un cliente, un inicio de
sesión que cree algo) en cualquier URL de Vercel que no sea `localhost`: la de la
rama release, `dev.sevenz.site` o cualquier otra vista previa. **Cómo se
comprueba, sin escribir**: se abre la URL, se leen las peticiones de red, y el
host de Supabase tiene que ser **`vzqppwrwnmlbrxizskdh.supabase.co`**. Si sale
**`rabmiyqodnvnrwiartuj`**, o no se puede ver, **se para ahí**: no se escribe, se
le dice al dueño, y se prueba en `localhost`.

**Por qué no basta con suponerlo**: las variables de una vista previa las decide
Vercel por entorno y por rama, y una rama nueva puede heredar otras distintas de
las de `dev`. El fallo no da error: la venta de prueba se guarda bien, en el
negocio de alguien, y aparece en su historial y en el enlace que ve su cliente. Es
la misma trampa que «Always name the environment», pero en una URL en vez de en
una consulta.

**La comprobación va en el informe de QA** como una fila: URL, host de Supabase
visto y resultado. Una fila que dice «probado en la vista previa» sin esa
comprobación no vale.

**Lo que sale fuera de la ventana:**

- **Un arreglo urgente de algo roto en producción**, a cualquier hora, por el
  camino de los arreglos urgentes. Dejar la app rota hasta la noche cuesta más que
  una pestaña vieja.
- **`Web/`** no tiene acciones de servidor y no sufre este fallo. Solo entra en la
  ventana cuando describe algo de esa versión (ayuda, FAQ), para que no explique
  una pantalla que todavía no existe.

### Cuando la rama de release NO sale de `dev`

A veces hay que desplegar una parte y dejar el resto en `dev` — porque `dev`
lleva trabajo a medias que no puede salir. La forma que funciona es **cortar una
rama de `main`**, poner ahí solo lo que se despliega, y mergearla a `main`. Se
hizo el 2026-10-15 para sacar WhatsApp dejando el catálogo dentro de `dev`, y
salió bien.

Lo que esa forma cuesta se paga **en el paso 4**, y conviene saberlo antes de
llegar: si `dev` ya tenía sus propias copias de ese mismo trabajo —porque se
construyó ahí primero y luego se rehízo en la rama— el back-merge **choca en
todos los archivos tocados**. Ese día fueron nueve a la vez. No es un merge que
traiga algo nuevo: es uno que reconcilia dos copias de lo mismo.

**Cómo resolverlo sin pisar trabajo, y no a ojo.** La tentación es resolver todo
a favor de `main` porque «es lo que está en producción», y normalmente es la
respuesta correcta — pero es una conclusión, no un punto de partida. Antes de
tomar un lado, **compara el código no comentado de los dos**, archivo por
archivo:

```sh
git show :2:<archivo>   # ours   = dev
git show :3:<archivo>   # theirs = main
```

Quitando las líneas de comentario de cada lado, si el resto sale **idéntico**,
quedarse con `main` no descarta ni una línea de lógica. Si sale distinto, `dev`
tiene trabajo que `main` no tiene y hay que mirarlo a mano. El 2026-10-15 los
nueve salieron idénticos y lo único que difería era la prosa: `dev` tenía los
comentarios en español y una cifra que resultó falsa.

**Por qué esto importa más que un conflicto normal**: resolver nueve archivos a
favor de un lado con `--theirs` tarda un segundo y no avisa de nada. Es la forma
exacta de revertir en silencio algo que `dev` tenía y nadie recordaba — que es el
mismo fallo que el paso 2 existe para prevenir, entrando por la puerta de atrás.

### The one exception: never back-merge a revert on autopilot

If production is ever rolled back by **reverting on `main`** (not a Vercel
rollback — see below), stop before step 4 and ask the user what `dev` should
do with it. A revert merged into `dev` removes the feature *there* too, and
because the revert stays in history, rebuilding on top can have a later merge
strip it out again. This is the one case where the routine is wrong.

### Rolling back

Reach for **Vercel first**: promote the previous deployment in the dashboard.
It takes seconds, needs no rebuild, and touches no git history — so nothing
propagates anywhere and step 4 stays safe. Then reconcile git deliberately
(revert or fix forward), because until you do, `main` still claims the broken
version is current and the next push redeploys it.

**Roll back code, keep migrations applied.** Migrations are written so the
previous code still works against them (see step 1). Undoing the database as
well reintroduces whatever the migration fixed — on 2026-09-04 that would have
restored the Colombian 404.

## Always name the environment when handing over a script to run

Every script, SQL query or command given to the user to run states **which
environment it belongs to, and its project ref**, before the code block — not
buried in a sentence after it, and never left to be inferred:

- **dev branch** — `vzqppwrwnmlbrxizskdh`
- **production** — `rabmiyqodnvnrwiartuj`

This applies to **read-only diagnostics too**, not just migrations. A `select`
run against the wrong database returns a perfectly plausible answer about the
wrong system, and the whole diagnosis proceeds from it. That is worse than an
error, because nothing looks wrong.

When something must run in both, say so explicitly **and give the order** —
production first for a fix to a live outage, dev first for anything being
tried out. When it must run in only one, say why, so the choice is checkable
rather than trusted.

Real example, 2026-09-04: `/admin` was failing in production with
`permission denied for table owners`. A grants query was handed over to
diagnose it and run against dev, which answered "service_role has SELECT" —
true of dev, unknown of production, and it sent the diagnosis down the wrong
path entirely. The two databases are not interchangeable even though dev is a
branch of production: `auth.users` triggers and Storage buckets have already
failed to clone between them, so their permissions cannot be assumed identical
either.

The same rule covers `npm run` commands and any CLI: name the directory they
run from. `npm run metrics` reads whichever project `.env.local` points at, so
"run this" without naming the environment can silently report dev's numbers as
if they were the business's.

### Y la consulta tiene que PODER correr donde dice que corre

Nombrar el entorno no basta si lo que se manda no existe allí. El 2026-10-24
se entregó una consulta «para producción» que pedía `movements.transaction_code`,
una columna que crea la migración `147` y que solo existía en la rama dev. En
producción habría fallado con `column does not exist`; se corrió en dev, que
contestó tranquilamente **sobre los datos de dev**, y el resultado se leyó como
si fuera de producción durante dos mensajes.

**Lo que lo delató no fue la consulta: fue que las cifras coincidían al dígito
con una medición que ya se había hecho en dev un rato antes.** Sin esa
casualidad habría pasado entero.

**Antes de mandar una consulta a producción, repasa qué columnas y funciones
toca y si alguna nació en una migración que allí no se ha corrido.** Si la
respuesta es sí, la consulta se reescribe con lo que los dos lados tienen —un
`id` en vez de un código nuevo— o se dice que esa pregunta todavía no se puede
hacer en producción. Las dos salidas son honestas; mandarla igual no.

### Every code block, every time — no back-references

The user is not a developer and does not track which environment a
conversation is "currently in". **Relative references are banned.** Each of
these was used on 2026-09-07 and each caused a real mistake:

- ❌ "confirm it landed, in the same project"
- ❌ "run it wherever you just ran the migration"
- ❌ "then these two, both read-only"
- ❌ "and now the verification"
- ❌ "run the identical block from my previous message"

Every one of them makes the reader reconstruct which database was meant from
earlier context. That is work being pushed onto the person least able to do it,
and getting it wrong is silent.

**The required form, on every single code block, including the second and
third in the same message:**

> Run this in **DEV** (`vzqppwrwnmlbrxizskdh`):
> ```sql
> ...
> ```
> Then run this in **DEV** (`vzqppwrwnmlbrxizskdh`) as well:
> ```sql
> ...
> ```

Repeating "dev" three times in one message is not clutter. It is the whole
point: the label must be readable without scrolling up, and without holding the
previous instruction in mind.

**Never point at a block earlier in the conversation.** If the same SQL needs
running again, paste it again in full, or send it as a file. A long thread with
four near-identical blocks is exactly how the wrong one gets run.

What this cost, 2026-09-07: migration `043` was handed over as "the identical
SQL block from my previous message", followed by a verification "in the same
project". It was run against dev — which already had it, so everything looked
correct — and production stayed unpatched and still leaking for another four
exchanges. Nothing errored. The only reason it surfaced was a count query that
distinguished the two databases by their row counts.

## A migration must survive being re-run

Not a style preference. The moment you need to re-run a migration is right
after correcting it — dev caught something, you fixed the file, you run it
again. If the file only works on a virgin database, the correction is the
run that fails, and in production that happens with the page already broken
and waiting on it.

The trap that is easy to miss is **changing a function's signature**. Postgres
overloads on argument types, so:

- `create or replace function` cannot change a parameter's type, its name, or
  a `returns table(...)` column list. It creates a *second* overload instead
  of replacing anything, and PostgREST then resolves calls to whichever one it
  likes. Use `drop` + `create`.
- A `drop function if exists` names one exact argument list. Dropping only the
  **old** signature makes the file work exactly once: on the second run the
  drop matches nothing and `create function` fails with
  `42723: function "x" already exists with same argument types`.

So drop **both** signatures — the one that exists before the migration and the
one it creates. `supabase/047_admin_metrics_multi_owner.sql` is the worked
example: twelve `drop function if exists` lines for six functions.

This cost a round trip on 2026-09-07, in dev, which is where it was supposed
to cost one.

## Record every dev SQL change in the migration ledger

`public.schema_migrations` (created by `supabase/028_schema_migrations_ledger.sql`)
tracks every schema change ever run against a database — not just numbered
migration files, and not just the one-time data conversions that
`applied_data_migrations` exists for. Its whole purpose is letting a
pre-launch check compare dev's and production's own copies of this table
and catch anything dev has that production doesn't, so a migration never
again gets forgotten before a production deploy.

Any SQL run against the dev branch — a numbered migration file **or** a
two-line manual fix typed directly into the SQL editor — must end with:

```sql
insert into public.schema_migrations (key, description)
values ('<key>', '<one-line description>')
on conflict (key) do nothing;
```

Use the migration file's own name as `<key>` when one exists (e.g.
`028_schema_migrations_ledger`); for an ad hoc fix with no file, use a short
dated slug (e.g. `2026-08-27_fix_stray_null_currency`). No exceptions for
"it's just a small fix" — an unlogged fix is exactly what this table exists
to prevent. When the same SQL is later run against production, insert the
same key there too — that match is what the parity check compares.

### Migraciones que solo existen en un entorno

Casi todas las migraciones corren en los dos lados. Unas pocas no: existen
para que un entorno se parezca al otro, y correrlas en el otro no tiene
sentido. `045_dev_grant_parity` es la primera — alinea los permisos del branch
dev con los que producción ya tiene, así que en producción sería un no-op en
el mejor caso y una caída si las listas se hubieran separado.

El problema es la parada dura del `qa-regression-checklist`: compara las claves
de `schema_migrations` de los dos entornos y bloquea ante cualquier diferencia.
Una migración que legítimamente vive en un solo lado la haría saltar **en todos
los lanzamientos futuros**, y una alarma que suena siempre deja de leerse — que
es peor que no tenerla, porque entrena a pasarla de largo.

**Regla: cuando una migración es de un solo entorno, se registra en el otro
como no-op**, con una descripción que diga exactamente eso y advierta que no
debe ejecutarse:

```sql
insert into public.schema_migrations (key, description)
values (
  '<clave>',
  'DEV-ONLY, registrada aquí como no-op para que la comparación de ledgers del checklist siga significando algo. NUNCA ejecutar este archivo contra producción: <razón en una línea>.'
)
on conflict (key) do nothing;
```

Los ledgers vuelven a coincidir, la parada dura recupera su sentido, y la fila
dice la verdad: no es "esto corrió aquí", es "esto existe y deliberadamente no
corre aquí". La alternativa —enseñarle al skill una lista de excepciones— exige
mantener esa lista, y una lista desactualizada falla en silencio.

Precedente: `033_client_document_id_unique` se registró así en producción el
2026-09-06 y desde entonces la comparación vuelve a ser útil.

## Explicit ownership checks in server actions

Any server action that reads or writes a row identified by an ID that comes
from the browser (`clientId`, `movementId`, etc.) must verify that row
actually belongs to the authenticated owner **explicitly in code** — e.g.
`.eq("owner_id", user.id)`, or a pre-check against `clients` when the table
doesn't carry `owner_id` directly — matching the pattern already used in
`app/(app)/clients/[id]/actions.ts`. RLS is the backstop, not the only line
of defense.

A security audit (2026-08-28) found two functions that had skipped this and
relied on RLS alone — `getOrCreateShareLink` and `confirmImport`. Neither
was actually exploitable (RLS held in both cases), but each was a single
point of failure: if a future migration ever loosened the relevant RLS
policy by mistake, these were the only two places with no second layer of
defense. Both were fixed. Don't reintroduce this pattern in new server
actions — every new one should get the same explicit check from the start.

## Mask raw errors on unauthenticated endpoints

Before shipping any endpoint — a new one, or a change to an existing one —
ask: "who can call this without logging in?" If the answer isn't "nobody,"
its error responses must never leak raw upstream/third-party error text,
database error detail, or anything else internal. Return a generic,
user-facing message instead; log the real detail server-side only
(`console.error`), never in the response body.

Endpoints that *do* require authentication (a session, or a bearer secret
like `CRON_SECRET`) may keep surfacing real error text for debugging
convenience — see `signup/actions.ts`, `/api/extract`,
`/api/cron/exchange-rate`, all deliberate, all gated by auth. That's an
accepted tradeoff for a narrow, authenticated audience, not a gap. The
rule is specifically about endpoints anyone can reach with no account at
all — e.g. `/s/[token]` and its `get_shared_balance()` RPC, or any future
public page or webhook receiver.

## Si lo pide dos veces, es una regla: dilo

**Pedido por el dueño el 2026-10-24**: *«deberás identificar cuando te pida de
manera repetida en más de una vez el mismo requerimiento y sugerirme agregarlo
como regla»*.

Su ejemplo: el día anterior pidió **tres veces** ajustar los paddings laterales
de una pantalla a 16px. A la segunda ya debería haber salido la frase.

**La regla, entera**: cuando un encargo se parece a otro que ya hizo —no
idéntico, *de la misma clase*— se le dice en una línea, con la cita de la vez
anterior, y se le ofrece escribirlo en este archivo. Se sigue haciendo el
trabajo igual; esto es una línea de más en el reporte, no una pausa.

> Esto ya me lo pediste el 2026-10-23 («los paddings laterales van a 16px»).
> Van dos. ¿Lo escribo como regla en `CLAUDE.md` para que no haya una tercera?

**Por qué merece una regla propia, y no es burocracia.** Un encargo repetido no
es el dueño siendo insistente: es la prueba de que el repo no lo sabe. La
primera vez es una petición; la segunda es un patrón que el siguiente que toque
esa pantalla va a romper otra vez, porque no hay nada escrito que se lo impida.
Lo que cuesta no es la repetición — es que **cada vez la tiene que cazar él**,
mirando pantallas, en vez de que el archivo lo impida solo.

**Qué cuenta como «la misma clase»**: el mismo valor de diseño (paddings,
tamaños, colores), la misma decisión de producto (qué manda cuando dos cifras
compiten), el mismo comportamiento (qué se esconde con el teclado, a dónde
vuelve una flecha). No cuenta un bug reportado dos veces en sitios distintos:
eso es una causa común sin arreglar, y lo que toca ahí es buscarla, no escribir
una regla.

**Y se ofrece, no se hace solo.** El archivo es suyo; lo que se hace sin pedir
permiso es notarlo y decirlo.

## Ask before assuming

For product/data-modeling decisions, currency or financial-logic choices,
or anything with more than one reasonable reading, ask a clarifying
question before implementing. Don't guess and bake the guess into code or
a migration — this is doubly true for anything touching real customer
balances or money.

## NUNCA SE ELIMINA UNA FUNCIÓN QUE YA EXISTE, salvo que el dueño lo pida

**Regla de negocio del dueño, 2026-11-15**: *«No debes eliminar funciones ya existentes,
ejemplo en este caso la solicitud fue poder agregar hasta 5 fotos al crear el producto y
al implementarlo eliminaste la opción de tomar foto. Está mal, por ninguna razón debes
eliminar funciones existentes al implementar otras o refactorizarlas o editarlas a menos
que te lo pida explícitamente»*.

**La regla**: al implementar algo nuevo, al refactorizar o al editar, todo lo que la
pantalla o el componente ya hacía **sigue haciéndolo**. Un botón, un camino, una opción
del selector, un atajo: si existía, sigue. Quitar algo es una decisión del dueño, pedida
por él en ese encargo; nunca un efecto secundario de construir otra cosa.

**Cómo se cumple, porque «tener cuidado» no basta:**

1. **Antes de sustituir un componente o reescribir una pantalla**, se lee el que se va
   y se apunta en el reporte **la lista de lo que hace**: cada botón, cada entrada,
   cada atributo que cambia el comportamiento (`capture`, `multiple`, `accept`,
   `inputMode`, un `href`), cada estado.
2. **Al terminar, se repasa esa lista contra lo nuevo**, punto por punto, y se prueba.
   Lo que falte se devuelve antes de entregar.
3. **Si algo de verdad no cabe en lo nuevo**, no se quita: se le pregunta al dueño,
   nombrándolo, antes de construir.
4. **Un frame que no dibuja una función existente no es una orden de quitarla.** Se le
   pregunta al dueño si el frame la omitió o si de verdad la quiere fuera.

**El caso que la motivó.** `CT-171` (v0.6.0) cambió `ProductPhotoInput` —una foto, con
«Adjuntar foto» y «Tomar foto» en el teléfono— por `ProductPhotosInput`, de hasta 5. El
nuevo se construyó desde el frame, que dibuja solo «+ Agregar», y llevaba un único
`<input multiple>`: en Android, `multiple` saca la cámara del selector. La opción de
tomar la foto desapareció sin que nadie lo decidiera, y lo encontró el dueño en su
teléfono, en producción. Se devolvió el 2026-11-15.

**Por qué merece regla propia.** Una función que se pierde no da error: la pantalla nueva
funciona y se ve bien. Lo único que pasa es que el tendero ya no puede hacer algo que hacía
ayer, y eso solo lo descubre él, en mitad de su trabajo.

## Todo encargo se evalúa por sus bordes antes de construirlo

**Pedido por el dueño el 2026-10-22, después de que un encargo suyo llegara
a pantalla roto por un caso que él no había nombrado**: *«todo lo que te pida
debes evaluar los casos bordes, peores escenarios y soluciones»*.

Antes de escribir una línea de cualquier encargo —suyo o salido de una
reseña— hay que contestar tres preguntas **por escrito, en el reporte**:

1. **¿Dónde se rompe?** Los bordes: cero, uno, muchos; el cliente que debe en
   dos monedas; el abono sin dirigir; la fila sin tasa; el negocio colombiano;
   el campo vacío. Los límites de la app ya han costado fallos reales —`CT-124`
   con el pendiente recalculado, la venta mixta del 2026-10-20 sumando dólares
   a euros— y todos eran bordes que nadie enumeró.
2. **¿Cuál es el peor escenario?** No «se ve raro», sino qué pierde el tendero:
   dinero mal anotado, un cliente al que se le cobra de más, un mensaje que no
   sale. Y si el peor caso es silencioso, decirlo: un fallo que no avisa vale
   más atención que uno que revienta.
3. **¿Qué se hace con cada uno?** Cubrirlo, o decir en voz alta que se deja
   fuera y por qué. Un borde identificado y no resuelto es una decisión; uno
   identificado y callado es una trampa.

**El ejemplo que la motivó**: se le quitó a la pantalla de abono su selector de
libro porque el desplegable del monto lo sustituía. El desplegable ofrecía
*el libro actual y bolívares* — suficiente con un cliente que debe en una
moneda, y sin salida para uno que debe en dólares Y en euros, que es justo el
caso que él tenía en pantalla. El borde existía desde el primer minuto; lo que
faltó fue enumerarlo.

**Esto no sustituye a «Ask before assuming», lo alimenta**: la lista de bordes
es de dónde salen las preguntas que merece la pena hacer. Un borde con una
sola lectura razonable se resuelve y se cuenta; uno con dos se pregunta.

## El botón flotante no puede pisar las acciones de una pantalla

**Antes de dar por terminada cualquier pantalla que acabe en botones —una
transacción exitosa, una ficha, un resumen— hay que medir si el botón
flotante «Registrar» cae encima de ellos.** Pedido por el dueño el
2026-10-22 tras encontrárselo sentado sobre «Ver cuenta de…».

**No se comprueba mirando: se mide.** Las dos cifras que hacen falta son el
rectángulo del flotante y el del último botón, y la pregunta es si se
cruzan:

```js
const fab = [...document.querySelectorAll('a,button')]
  .find((b) => /Registrar|Crear producto/.test(b.textContent)
    && getComputedStyle(b).position === 'fixed');
const f = fab.getBoundingClientRect();
const r = ultimoBoton.getBoundingClientRect();
r.bottom > f.top && r.top < f.bottom && r.right > f.left   // ← solapa
```

**Y se mide SIN desplazar la página**, que es donde falla: el flotante es
fijo y el contenido no. Una pantalla larga coloca sus botones fuera de la
pantalla y, al bajar para verlos, quedan despejados; una corta los deja
justo dentro de la banda del flotante y ahí se quedan. El caso roto es
siempre el corto.

**Un `padding` abajo NO lo arregla, y conviene saberlo antes de probarlo.**
`app-main.tsx` reserva 5,5rem en las pantallas que terminan un flujo, y eso
solo sirve cuando la página llega a desplazarse: un relleno por debajo
alarga la página pero no sube contenido que ya está colocado. `mt-auto`
tampoco, si con ese relleno ya no sobra espacio que repartir. Las dos cosas
se probaron el 2026-10-22 y ninguna movió un píxel.

**Cuando no hay arreglo de maquetación, es una decisión del producto, no
tuya**: o el flotante no se dibuja en esa pantalla, o sube. Las dos tienen
coste y las dos son suyas.

**Por qué merece regla propia**: un botón medio tapado se ve como un
descuido estético, y no lo es. El tendero le da a «Compartir» con el
cliente delante y lo que se abre es la hoja de registrar otra venta. El
síntoma —«le di y se abrió otra cosa»— no se parece en nada a la causa.

## Test every requirement before reporting it delivered

Nothing is reported as done, fixed, or verified until it has been **run and
observed**. Understanding why a change works is not evidence that it does.
"I reasoned it through" and "the types check" are not test results.

This is not the same as testing the reported symptom. A fix is delivered when:

1. **The reported case passes** — the exact thing the user described.
2. **Every path the change touches passes** — including the ones that already
   worked. A change that fixes one entry point and breaks its neighbour is not
   a fix. If a shared function, prop, or effect was edited, every caller of it
   is in scope.
3. **The requirement's own sub-cases pass.** If the request had four parts,
   four parts get tested — not the one that was hardest to build.

**Never write an untested claim into a commit message, a report, or a table.**
Saying "the create path had the same race and is fixed with it" when that path
was never run puts a false statement into the permanent record, which is worse
than saying nothing. If it wasn't run, the honest words are "not tested".

**Anything that could not be tested is named explicitly in the report**, with
the reason — no session to sign in with, needs a real inbox, needs a physical
device, needs production data. A requirement quietly missing from a report
reads as passed. State the gap and let the user decide whether it matters.

Real examples from 2026-09-04, all three reported as complete before they were:

- A phone-bar tier was reported as a clean pass after testing repeat taps on
  one of its four items and checking the other three only by their `href`.
- A dialog fix was reported "found, fixed, verified" while the commit sat
  unpushed on a local branch. The user tested production, which had never
  contained the fix, and reported the same bug back.
- That same fix shipped with three untested paths, one of which — whether the
  `?nuevo=1` marker still cleared on a normal close — could have re-broken a
  bug fixed earlier the same day.

### A `qa/` script runs as the service role. The owner does not.

Every script under `qa/` authenticates with `SUPABASE_SERVICE_ROLE_KEY`, which
**bypasses RLS and needs no table grant**. The shopkeeper's session has
neither privilege. So a suite built only on that key cannot see the two things
that most often break a screen: a policy that filters the owner's rows away,
and a missing `grant` that refuses the table outright.

This is not theoretical. On 2026-10-16 migration `108` created
`catalog_orders`, turned RLS on, wrote a correct `owner_id = auth.uid()`
policy — and never granted anything to `authenticated`. Every read the owner
made died with `42501`, the Pedidos screen said *«todavía no te ha llegado
ningún pedido»* with three real orders in the table, and **`qa:pedidos` was
passing 14 of 14 at that exact moment**. It was found by opening the screen in
a browser. Migration `116` is the fix.

**So: any suite covering a table the owner reads or writes directly gets at
least one check that runs as the owner.** The session is free — the magic-link
pattern in `qa/import-libreta.mjs` (`generateLink` + `verifyOtp`, no password
typed), then a client carrying `Authorization: Bearer <access_token>`.
`qa/pedidos.mjs` is the worked example: it reads as the owner, and its "mark
as attended" goes through that session too, because `update` is a separate
grant from `select` and a suite that writes with the service key would pass
with the button broken for everyone.

A table reached **only** through `security definer` functions needs none of
this — that is the deliberate design of `whatsapp_sends`, `usdt_p2p_rate` and
the catalogue's own `create_catalog_order`. The rule is about tables the app
queries directly with the owner's client.

### Una función puede estar redefinida más abajo: lee la ÚLTIMA

En este repo las funciones de Postgres se reescriben con `create or replace`
en migraciones sucesivas, así que **el mismo nombre está escrito varias veces
y solo la última cuenta**. `get_oldest_unpaid_charge` vive en la `017`, en la
`021` y en la `025`, y las tres son definiciones completas y distintas.

El problema es que `grep` las devuelve **en orden de archivo, con la más vieja
arriba**. Leer la primera y dar por hecho que es la que corre es un diagnóstico
que sale perfectamente razonado y perfectamente falso.

**Qué costó, el 2026-10-16**: se escribió la ficha `CT-78` —«el reparto de
abonos no mira la moneda, un fiado en dólares lo puede pagar un abono en
euros»— leyendo la `021`, donde es verdad. La `025` ya lo había arreglado un
año antes. La ficha entró en `PENDIENTES.md` con su explicación en cristiano,
su peor escenario y su «es un defecto de HOY, en producción», pasó a ser el
**paso 2** del orden de despliegues del día siguiente, y de ella colgaba la
dependencia que colocaba el USDT después. Nada de eso era cierto. Se cayó al
ir a construirlo y montar el caso contra dev, que tardó dos minutos.

**La regla, entonces:**

1. Antes de diagnosticar nada sobre una función, `grep` por **todas** sus
   definiciones y leer la de número más alto.
2. Y cuando el diagnóstico va a decidir trabajo —una ficha, un orden de
   despliegues, una migración— **comprobarlo contra la base**, no contra el
   repo. Montar el caso con datos de prueba en dev y mirar qué contesta cuesta
   minutos y es la única prueba que no depende de haber leído el archivo
   correcto. Es la misma regla que ya está más arriba para las suites de `qa/`:
   al menos un control tiene que mirar la realidad exterior.

### Un campo nuevo entra por TODAS las puertas de su acción

Antes de dar por puesto un campo de formulario, hay que buscar **quién más
escribe en la misma acción del servidor**. No «quién más tiene un formulario
parecido»: quién manda su `FormData` a la misma función.

El 2026-10-16 el campo de **cuotas** se añadió a `add-movement-dialog.tsx` y se
reportó el trabajo como terminado. Había un segundo formulario —«Registrar
cliente nuevo», en `client-search-dialog.tsx`— que manda a
`createClientWithMovement`, **y esa acción ya leía `cuotas` desde el primer
día**. O sea que el servidor estaba listo y la pantalla no: un cliente nuevo a
crédito se guardaba **siempre sin cuotas**, en silencio, sin error y sin que
nada se viera raro. Lo descubrió el dueño mirando la pantalla, no una prueba.

**Por qué este fallo no avisa, y por eso merece regla propia**: un campo que
falta no rompe nada. El formulario envía, el servidor acepta, la fila se
guarda. Lo único que pasa es que un dato que el tendero creía haber puesto no
está — y eso se descubre semanas después, cuando la app contradice lo que él
recuerda haber acordado con su cliente.

La comprobación cuesta un `grep` por el nombre de la acción:

```sh
grep -rn "createClientWithMovement\|createMovement" --include=*.tsx components/
```

Y vale igual al revés: **una acción que empieza a leer un campo nuevo tiene que
decir qué formularios se lo van a mandar**, porque los que no lo hagan van a
guardar `null` sin quejarse.

### Un valor visual que sale en más de una pantalla NACE en un componente

**Pedido por el dueño el 2026-10-29**, después de encargar dos barridos del
mismo tipo en un solo día: *«será el ícono que usaremos para todas las partes
del app (…) actualízalo en toda la app»* por la mañana, y *«aplica también para
el catálogo, pedidos, reportes, vista del cliente»* por la tarde.

**La regla**: un chip, un icono, una etiqueta de estado o cualquier cifra con
formato propio que vaya a aparecer en **dos pantallas o más** se escribe UNA vez
—componente para el dibujo, función en `lib/` para la decisión— y las pantallas
lo importan. Nunca se copian sus clases. Si al montarlo en la segunda pantalla
le falta algo, **se le añade al componente**, no a la copia.

**Por qué no basta con «hazlo consistente».** Copiado, cada sitio queda correcto
por separado y el conjunto se desalinea sin que nada avise:

| Qué | Qué costó |
|---|---|
| **`chip-de-estado.tsx`**, 2026-10-21 | «Plazo vencido» salía ROJO en el historial y ÁMBAR en la leyenda. Rojo estaba reservado a «Crítico», así que un fiado de un día de retraso se leía con la misma alarma que uno de mes y medio — en la pantalla donde se decide a quién cobrar primero |
| **Los iconos del dinero**, 2026-10-29 | El mismo glifo `%` marcaba el abono y el fiado. Cambiarlo fue un barrido por cinco pantallas en vez de una línea |
| **El chip «Disponible»**, 2026-10-29 | Ocho pantallas, **dos tonalidades de verde distintas** —cuatro usaban una pastilla rellena fuera de la paleta— y ninguna sabía del umbral. Además, dos enseñaban el dato **dos veces**: la pastilla con la cifra y, debajo, un «Disponible» que no añadía nada. Invisible mientras los dos dibujos eran distintos |

**La señal de que esto está pasando** es un `grep` por el texto de la etiqueta
que devuelve más de un fichero con las clases escritas a mano. Si sale eso,
**antes de tocar nada se recoge en un componente**, y luego se hace el cambio
pedido. Es más trabajo esa vez y menos todas las siguientes.

**Y la decisión va aparte del dibujo.** El componente pinta; la regla de cuándo
pinta cada cosa vive en `lib/` y la comparten las dos caras de la app.
`lib/products/availability.ts` es el ejemplo: el tendero y el cliente gradúan el
mismo producto con la misma función, así que no pueden contradecirse delante del
cliente. Calcularla en SQL para una cara y en TypeScript para la otra es la
trampa de `CT-124`, que estuvo meses acreditando pagos puntuales a fiados que
nadie había pagado.

**Es la hermana de la regla de arriba.** Aquella mira las puertas de ENTRADA de
un dato —qué formularios escriben en la misma acción—; esta mira las de SALIDA
—qué pantallas enseñan el mismo dato—. Las dos fallan igual de callado.

## Quien escribe varios movimientos de golpe, recalcula el saldo

**Toda función que inserte MÁS DE UN movimiento en la misma transacción tiene
que terminar llamando a `recalc_client_running_balance(client_id)`.** No es una
buena práctica: sin eso, el saldo que la app enseña queda mal.

`movements.running_balance` lo pone un disparador BEFORE INSERT que busca la
fila anterior con `order by created_at desc, id desc`. Dentro de una
transacción, `now()` es el instante de la TRANSACCIÓN — así que todas las filas
que se inserten ahí comparten `created_at` y el desempate cae en `id`, que es
un uuid aleatorio. **De la tercera fila en adelante, cada una encadena desde
una hermana cualquiera** en vez de desde la que de verdad le precede.

**Y no se queda en una fila rara.** `client_summary` es una VISTA que lee el
`running_balance` de la ÚLTIMA fila viva de cada moneda: una cadena rota es un
SALDO roto, en la ficha del cliente, en Cartera y en el enlace que el cliente
abre. No falla nada, no se pone nada en rojo — sale un número creíble y falso.

**Qué costó, el 2026-10-23**: `registrar_abono_repartido` (migración `137`)
escribía sus N líneas sin recalcular. Un cliente con cuatro repartos sumaba
0,00 en dólares y la app enseñaba 1,14. Lo arregla la `142`, y no llegó a
producción de milagro: el reparto entero seguía en `dev`.

**La otra mitad de la regla: también hay que recalcular si se inserta con fecha
HACIA ATRÁS.** El disparador toma como anterior la fila más nueva, así que un
movimiento con `created_at` viejo nace con el saldo equivocado y deja sin
actualizar todos los que van después. `import_libreta` lo hace bien desde la
`075` y es el ejemplo a copiar.

**Cómo se comprueba, y está en el `qa-regression-checklist` como parada dura**:
`npm run qa:saldos` en dev recorre todos los clientes y compara el saldo que la
app enseña con la suma de sus movimientos. Para producción hay una consulta de
solo lectura en la sección 4c del checklist. **Se mira aunque el diff no toque
nada de esto**: el síntoma no es un error, es un número creíble, así que la
única forma de saber que no está pasando es preguntarlo.

## Toda fila del historial lleva su pie «Por cobrar», menos «De contado»

**En los DOS historiales: el del dueño y el del cliente.** Pedido por el dueño
el 2026-10-23, y ampliado por él mismo esa misma tarde: *«toda transacción en
el historial de transacciones tanto en el dueño como en el cliente debe tener
ese pie "Por cobrar" a excepción de transacciones "De contado"»*.

Son dos componentes distintos y es justo lo que hace que esto se rompa:
`components/dashboard/movement-history-list.tsx` y
`components/public/movement-history-list.tsx`. **Lo que se toque en uno se
toca en el otro en la misma sesión**, o la pantalla que el cliente abre deja
de parecerse a la que el tendero tiene delante — que es lo único que este
producto promete.

**«De contado» es la única excepción**, y no por capricho: una venta pagada
entera no deja nada debiendo, así que su pie diría siempre cero.

### Qué cifra va ahí: el saldo del libro DESPUÉS de esa transacción

**Es `movements.running_balance`**, y la regla la fijó el dueño el 2026-10-23:
*«"Por cobrar" en el pie de cada card es el monto por cobrar total del libro
de esa moneda, no del fiado ni de otra transacción (…) es para que le diga al
cliente y dueño en cuánto le queda la deuda DESPUÉS DE ESA TRANSACCIÓN»*.

Y el criterio con el que lo cerró, que es el que vale como prueba: *«si el
cliente debe 100 y abonó 50, "Por cobrar" es 50 en la card principal de la
moneda y en la card de la última transacción. **Deben coincidir**»*.

**Esa invariante se cumple por construcción**, y conviene saber por qué:
`client_summary.balance_eur` ES el `running_balance` del último movimiento
vivo en euros. Así que la fila más nueva de un libro y la tarjeta de arriba no
pueden discrepar — no hay nada que sincronizar.

#### Esto DESPLAZA la regla del 2026-10-21, y las dos quedan escritas

`running_balance` estuvo en este pie y **se quitó** ese día porque, con los
abonos escondidos por el filtro, la fila de arriba decía «Por cobrar $89.72»
mientras la tarjeta del mismo cliente decía $68.59, y nada decía cuál cobrar.
**El peor caso es el que la condenó: el tendero le cobra 89,72 a quien debe
68,59.**

Lo que cambió entre una fecha y otra es la fila: el pie lo llevan **todas**,
así que las cifras se leen como una serie que baja y termina en la de la
tarjeta, en vez de como dos números sueltos que se contradicen.

**Lo que sigue costando, dicho para que nadie lo redescubra**: con un filtro
puesto —«Fiado», por ejemplo— la fila más nueva que quede en pantalla puede
ser vieja, y entonces su cifra NO es la de la tarjeta. Es inherente a enseñar
un dato histórico, y el dueño lo eligió avisado de ese caso por su nombre.

#### El chip de al lado habla de otra cosa

No confundirlos: el chip dice cómo va **ese fiado** —su propio plazo, su
propio pendiente— y el pie dice qué debía **el libro** después de esa fila. Un
fiado puede salir «Pagado» con un pie de €55,95: el fiado está saldado y el
libro sigue debiendo.

### Un saldo A FAVOR no se escribe con un menos

Un cliente que pagó de más tiene saldo negativo en la base. Escrito tal cual
bajo un rótulo que dice «por cobrar», sale **«Por cobrar −$178.00»** — que no
se lee como «te sobran 178» sino como un error de la app, o peor, como una
deuda con el signo al revés. Lo reportó el dueño el 2026-10-23 con la captura
de un abono antiguo.

**La cifra va en valor absoluto y lo que explica el signo es el chip «A
favor»**, debajo de la equivalencia en bolívares. El verde se queda: con el
chip al lado dice lo mismo que él, en vez de contradecir al rótulo.

Vale en los dos historiales **y en la ficha de la transacción**, que es donde
se vio. La tarjeta de saldo de `/s/[token]` ya lo hacía así desde antes —
`Math.abs` y «A favor» / «Debe»— y es el precedente que fija la forma.

### «Por cobrar» es UNA cifra, en los tres sitios donde sale

**Regla del dueño, escrita a la segunda vez que la pidió.** El 2026-10-23, para
el pie del historial: *«"Por cobrar" … en la card principal de la moneda y en
la card de la última transacción. Deben coincidir»*. El 2026-11-03, para la
ficha: *«"Total por cobrar" debe ser la deuda total en esa moneda. La misma
deuda que aparece en el card del historial con el label "Por cobrar" y misma
deuda que aparece en el card principal "Por cobrar"»*.

**Los tres sitios, y en todos es el saldo del LIBRO de esa moneda**, nunca lo
que debe un fiado suelto:

| Dónde | Rótulo | Qué cifra |
|---|---|---|
| La tarjeta principal de la ficha del cliente | «Por cobrar» | Lo que se debe hoy (`client_summary`) |
| El pie de cada fila del historial | «Por cobrar» | El libro justo DESPUÉS de esa transacción (`running_balance`) |
| La ficha de la transacción, fiado y abono | «Total por cobrar» | La misma que el pie de SU fila: su `running_balance`. En un abono repartido, el de su última línea, que es la más baja |

En la transacción más reciente las tres coinciden por construcción. En una
vieja, la ficha dice lo mismo que su fila, no lo de hoy: lo eligió el dueño el
2026-11-03, con el caso de un fiado viejo delante.

**Lo que debe un fiado tiene su propio rótulo, «Total»**, bajo sus productos, y
no puede volver a ocupar el sitio de «Total por cobrar». Lo ocupó del
2026-10-20 al 2026-11-03 —con buena razón, la que cuenta el comentario de
`app/(app)/transacciones/[movementId]/page.tsx`— y esa es justo la forma en
que las tres cifras dejaron de coincidir sin que nada avisara.

**Las dos vistas, igual**: la del dueño y la del cliente pasan las mismas dos
cifras al mismo componente (`DetalleDeTransaccion`, `PaymentSummary`, y la fila
común `fila-de-total.tsx`). Una pantalla nueva que enseñe un «por cobrar» se
comprueba contra las otras dos con la misma transacción delante.

## Una deuda antigua no tiene compra: ninguna pantalla le dibuja una

**Pedido por el dueño el 2026-10-31**, a la segunda vez que salió el mismo
asunto: el 2026-10-30 se le preguntó por la fila «+€0,00 al día de la compra»
que aparecía en una deuda antigua, y el 2026-10-31 la mandó quitar con el frame
`1894:15287` delante.

**La regla**: el fiado con que nace un cliente nuevo —la deuda que ya traía
antes de Sevenz— **no es una venta**. No se compró nada en ningún momento que
la app conozca. Así que en ninguna pantalla lleva nada que hable de una compra:

- **ni productos** («Qué se llevó»);
- **ni la tarjeta del pago «al día de la compra»**, que es la primera de
  «Abonos relacionados» en un fiado normal — en una deuda antigua dibujaba
  «+€0,00» por un momento que nunca pasó;
- **ni ninguna otra que se invente después**: un ticket, un «vendido por», un
  margen.

Su tipo es «Deuda antigua», no «Fiado / Crédito», en el detalle. **En el
historial sigue diciendo «Fiado»**, decisión del dueño ese mismo día.

### Cómo se sabe que lo es: la marca, nunca la ausencia de venta

`movements.is_old_debt` (migración `167`). **No vale «un fiado sin
`sale_id`»**: así son también todos los fiados escritos antes del flujo de venta
(2026-10-21) y los que entran por la foto de una libreta. En dev, el día que se
escribió esto, había **191 fiados sin venta y solo 4 eran deudas antiguas**.
Deducirlo de la ausencia de venta rotula como «Deuda antigua» los fiados de
septiembre y les quita sus abonos, en las dos vistas y sin que nada se vea raro.

**Y viaja por las dos caras**: la del dueño la lee de `movements`, la del
cliente de `get_shared_balance`, que construye su JSON campo a campo. Una
pantalla nueva que necesite saberlo del lado del cliente tiene que comprobar que
la función lo devuelve, no suponerlo.

### Lo que esto cuesta, y está aceptado

Los abonos dirigidos a una deuda antigua **no se listan en su detalle**, porque
se quitó la sección entera. Siguen contando —en «Total por cobrar» y en la
columna «Estado» de las cuotas— y el comentario de
`detalle-de-transaccion.tsx` lo dice. Quien quiera devolver la lista tiene que
devolverla **sin** la tarjeta de la compra, no la sección tal cual.

## Todo encargo del app del dueño se pregunta para la vista del cliente

**Pedido por el dueño el 2026-10-23**: *«todo requerimiento que te solicite
dentro del app del dueño debes preguntar si algo de ello se debe implementar
en la vista del cliente, si se implementa tal cual o si debe haber alguna
variante»*.

Son **tres** respuestas posibles, no dos, y por eso se pregunta en vez de
decidirlo solo:

1. **Igual** — el chip «A favor» y el pie «Por cobrar» del historial.
2. **Con variante** — la misma idea, distinta por lo que cada lado sabe o
   puede. El chip por libro va en las dos, pero la vista del cliente no recibe
   `days_since_payment`, así que nunca dice «Crítico».
3. **No aplica** — la pantalla no existe ahí. Registrar una venta, repartir un
   abono o elegir la moneda de un producto son cosas del tendero; el cliente
   no registra nada.

**Se contesta en el reporte, por escrito y antes de construir**, aunque la
respuesta sea «no aplica» en los cuatro puntos. Decirlo cuesta una línea y es
lo que deja constancia de que se miró.

**Por qué merece regla propia.** Las dos pantallas son dos componentes
distintos —`components/dashboard/movement-history-list.tsx` y
`components/public/movement-history-list.tsx`— así que lo que se arregla en
uno NO llega al otro, y nada avisa. El tendero mira su pantalla, la da por
buena, y la contradicción solo aparece cuando un cliente abre su enlace con él
delante. Eso no se lee como un detalle sin terminar: se lee como que la app le
está diciendo a su cliente otra cosa de la que le dice a él, que es lo único
que este producto promete no hacer.

Y el caso de arriba enseña la otra mitad: el chip de estado por libro **sí**
tenía que ir en la vista del cliente, pero su payload llega recortado a 50
movimientos, así que replicarlo «tal cual» habría dado un estado falso en
cualquier historial largo. La pregunta no es solo «¿va?», es «¿va igual?».

## Report QA and verification work as a table

Whenever a round of testing or verification wraps up — a security audit, a
live feature check, a full `qa-regression-checklist` run, anything where
something was actually tested rather than just written — report it as a
table, not prose alone. One row per specific test/check, minimum columns:

| Test | Skill/tool used | Result |
|------|-----------------|--------|

Add a **Notes** column whenever there's a caveat, a partial pass, or a
follow-up worth flagging. The point is to keep the work auditable and let
the user spot at a glance where confidence is real vs. where something
still needs scrutiny, and to give feedback on a specific row instead of
the effort as a whole.

After the table, add a short **Recommendations** section covering every
row that wasn't a clean pass (⚠️/❌/partial) — one line per row, naming the
concrete next action: what was already fixed and how, or what's still
open and the specific step to close it. Skip this section entirely if
every row is a clean pass — don't manufacture a recommendation where
there isn't a real one. This applies to the `qa-regression-checklist`
skill's own final report (see its section 7), to any security-audit pass
(e.g. the 2026-08-28 audit), and to any live verification of a new
feature (build checks, browser testing, etc.) — not just pre-launch runs.

## Follow the UI rules in DESIGN-SYSTEM.md

Any new screen, dialog or form follows `DESIGN-SYSTEM.md` at the repo root:
section titles, card styling, button heights, number and date formatting,
responsive breakpoints, and the specific traps that have already cost this
codebase real bugs (flex/hidden conflicts, unbounded popovers, Radix leaving
dialogs mounted, duplicate tour markers).

Read it before writing UI, and update it when a new rule is established —
it exists so the next screen doesn't have to rediscover the same failures.

## Toda decisión de interfaz queda en Figma, Drive y Trello, o no se lanza

**Pedido por el dueño el 2026-11-04**, al dejar respaldado el documento de las
modales de devolución: *«de ahora en adelante debemos documentar de esta manera
las decisiones de las interfaces. Agrégalo a tus Rules, Debe quedar figma y drive
con documento final de caso por caso. Sin dichos documentos se bloquea el
lanzamiento a producción»*.

**Una interfaz nueva o cambiada lleva tres cosas antes de salir:**

1. **Figma**: un frame por caso, con el copy final. Tiene que coincidir con la app.
2. **Drive de Sevenz**: un documento final, caso por caso, con la captura real de
   cada pantalla, cuándo sale y qué pasa. El modelo es el de las modales de
   devolución: `Modales-de-devolucion-final.pdf`. Desde el 2026-11-04 abre además
   con **su fecha de modificación** y una **descripción breve de la solución, en
   dos partes: el problema planteado y la solución, con la interfaz final**. Pedido
   por el dueño ese día: *«El documento debe incluir fecha de modificación y una
   breve descripción de la solución dividida por el problema planteado y la solución
   con la interfaz final»*. Vale para los documentos nuevos; los cinco generados
   antes de esa frase se quedan como están, decisión suya.
3. **El ticket de Trello de su liberación**: UNO por liberación, no uno por
   interfaz, con la versión en el nombre y dentro todos los enlaces de Drive y de
   Figma que se trabajaron. Pedido por él el 2026-11-04, y desplaza al ticket por
   interfaz que había pedido ese mismo día: *«como en una liberación podemos lanzar
   inumerables ajustes y por ende implicaría crear inumerables tickets, vamos a
   trabajar con un mismo ticket por liberación, el ticket tendrá la versión de la
   liberación y dentro todo los archivos drive y figma que se trabajaron»*. Junto a
   cada enlace va el problema planteado y la solución, para leerlos sin abrir el
   documento.

**Los PDF van en la carpeta `Liberaciones` de Drive, una subcarpeta por
funcionalidad, y esas carpetas se alimentan.** Si la funcionalidad ya tiene carpeta, el
PDF entra ahí; solo se crea una si todavía no tiene. Antes de subir se listan las que
hay. Decisión del dueño el 2026-11-04: *«si la funcionalidad no posee carpeta, se crea
una nueva, pero si ya posee carpeta, el archivo pdf va dentro de la carpeta existente»*.

**El nombre del ticket es `Liberación vX.Y.Z · <de qué trata>`.** La versión sube el
número del medio en una liberación con funciones nuevas y el último en una de
arreglos. Una liberación cubre el dashboard y `Web/` juntos. La primera con este
nombre es la `v0.2.0`, porque `package.json` dice `0.1.0` y nunca se había usado.

**Es una parada dura del `qa-regression-checklist`** (sección 4g). Si falta uno de
los tres, no se lanza esa interfaz, y no se decide a solas que este cambio no lo
necesita: se le pregunta al dueño.

**El registro vive en `../docs/LIBERACIONES.md`**, con el enlace de cada documento
dentro de su liberación, porque este repo es público. Sin estar ahí, el documento no
existe para el checklist. El ticket lo mantiene el dueño:
desde aquí no hay acceso a Trello, así que se le pasa su contenido listo para pegar.

**Y él confirma que lo creó; mientras no lo confirme, se le sigue preguntando.** Pedido
por el dueño el 2026-11-05: *«debo siempre confirmarte que lo creé, sino lo confirmo lo
sigues preguntando»*. Un ticket sin confirmar se nombra en el informe de cada liberación
y al planificar la siguiente, hasta que él diga que existe. Solo entonces su fila de
`LIBERACIONES.md` pasa a «creado por el dueño» con la fecha. No se da por creado porque
se le haya pasado el texto.

**La app, Figma y el documento dicen lo mismo, y eso se comprueba.** El documento se
genera con capturas de la app, después del último cambio de copy. El 2026-11-04 se
compararon los textos de los frames contra los de la app; si el copy cambia después
de generarlo, hay que generarlo de nuevo.

**Por qué merece regla propia**: ese día el mismo flujo pasó por tres versiones de
copy en horas, y el dueño corrigió dos cifras de sus frames y una palabra que podía
hacer perder dinero. Solo se vio porque estaban los casos uno al lado del otro. Sin
ese documento, cada caso se revisa por separado y nadie compara los demás.

### LOS FRAMES DE FIGMA SE CONSTRUYEN EDITABLES. NUNCA CON CAPTURAS

**Regla del dueño, 2026-11-15**: *«En figma estás creando los frames con
captures/screenshots, está mal, debe ser 100% editable para poder realizar ajustes
manuales»*.

**La regla**: cada frame que se deja en Figma se arma con capas de Figma. Los textos son
nodos de texto, con el copy final; los botones, campos, tarjetas y chips son formas o
componentes del propio archivo; los iconos, vectores. **Una imagen solo entra donde la
pantalla enseña una imagen**: la foto de un producto, una portada, un logo. Un frame cuyo
contenido es una sola captura con relleno de imagen no cuenta como frame, aunque se vea
igual.

**Dónde va cada cosa, entonces**:

- **Figma** es donde el dueño ajusta a mano. Tiene que poder cambiar un rótulo, mover un
  botón o probar otro color sin redibujar la pantalla.
- **El PDF de Drive** es la foto fija de lo que salió, y ahí sí van las capturas reales de
  la app. Son dos piezas distintas: una no sustituye a la otra.

**Cómo se comprueba antes de entregar**: se recorre cada frame y se cuentan sus nodos de
texto. Un frame sin texto, o cuyo único hijo tiene un relleno `IMAGE` del tamaño del frame,
es una captura y se rehace.

**Qué pasó.** Las secciones de la `v0.7.0` y la `v0.7.2` se entregaron así, como capturas
de la app pegadas en frames vacíos, y la primera de la `v0.8.0` igual. Esas dos ya
aprobadas se quedan como están; la de la `v0.8.0` se rehizo editable.

### TODOS LOS FRAMES USAN AUTOLAYOUT

**Regla del dueño, 2026-11-25**: *«Nueva regla para los diseños en figma, todos los
frames deben usar autolayout. Agrégalo a la norma»*.

**La regla**: todo frame que se deja en Figma usa autolayout, el de la pantalla y cada
uno de los que lleva dentro: cabecera, contenido, fila, campo, tarjeta, botón, barra de
abajo, nota. Nada se coloca con coordenadas sueltas. Los espacios son `itemSpacing` y
paddings, y lo que ocupa el ancho va en «Fill», no con un ancho fijo copiado del padre.

**Por qué importa, además de ser suya**: con coordenadas sueltas, cambiar un rótulo o
meter un botón obliga a mover a mano todo lo de abajo. Con autolayout la pantalla se
reacomoda sola, que es para lo que él quiere los frames editables.

**Lo que no cuenta**: una sección, un vector, un icono o un grupo clonado de otro frame
del archivo, y una capa que de verdad flota sobre la pantalla (un botón flotante, el velo
de una hoja), que va con posición absoluta dentro de un padre con autolayout.

**Cómo se comprueba antes de entregar**: se recorre cada frame y se buscan los
`layoutMode === 'NONE'` que tengan hijos. Uno solo, fuera de lo de arriba, y se rehace.

**Lo anterior se queda como está.** Un frame viejo se convierte cuando haya que tocarlo
por otra razón. Los de esta regla para adelante nacen así.

### AL ENTREGAR FRAMES, SE DA EL NOMBRE DE LA SECCIÓN

**Regla del dueño, 2026-12-12**: *«Nueva regla siempre debes darme el nombre de la sección para revisar
los frames»*.

**La regla**: cada vez que se crean o se cambian frames en Figma, el mensaje que lo cuenta da, escritos tal
cual, **el nombre exacto de la sección**, la página y el archivo, y el nombre de cada frame tocado. Es lo que
él busca en Figma; un id (`2636:42150`) o «la sección de los avisos» no le sirven para encontrarla.

**Por qué merece regla propia.** El 2026-12-12 se le entregaron los frames del push diciendo solo «la
sección de los avisos», movida además a otro sitio de la página, y tuvo que pedir el nombre para poder
revisarlos.

### LO QUE SE DEJA EN FIGMA SE VE Y NO PISA NADA

**Regla del dueño, 2026-12-12**: *«Esto frames están fuera de mi rango visual en figma (…) No puedo
verlos, agrégalos en el espacio visual que se puedan visualizar en figma, hay secciones ocultas y
bloqueadas, verifica que al moverlos o crear nuevos frames no se solapen, agrégalo como nueva regla»*.

**La regla**: toda sección o frame que se crea o se mueve en Figma queda:

1. **Dentro de la vista que el dueño tiene abierta en Figma**, leída del propio Figma con
   `figma.viewport.bounds` justo antes de mover: no se adivina. «Junto a las secciones recientes» no
   basta, y se comprobó: el 2026-12-12 la sección se puso a la derecha de la última reciente
   (x = 148.931) y seguía fuera de su vista, que iba de x = 67.392 a 131.072. Dentro de esa vista se
   busca el hueco libre más cercano a su centro, con 200 px de aire por cada lado. **Si no cabe
   entera** (pasó ese mismo día: la sección mide 11.071 px de alto), va al hueco libre más cercano a
   ese centro, y después se lleva su pantalla hasta ella con
   `figma.viewport.scrollAndZoomIntoView([seccion])`. Se da por hecho solo cuando, leída otra vez,
   `figma.viewport.bounds` contiene la sección entera.
2. **Visible y desbloqueada.** Una sección bloqueada no se puede seleccionar ni ajustar, que es
   para lo que existen los frames editables.
3. **Sin tocar ningún otro nodo de primer nivel de la página, CONTANDO LOS OCULTOS Y LOS
   BLOQUEADOS.** Una sección oculta vuelve a aparecer el día que el dueño la muestra, y entonces
   las dos quedan una encima de la otra. Una bloqueada no se aparta sola para hacer sitio.

**Cómo se comprueba antes de entregar**, con el puente de escritorio, y no mirando: se cruzan las
cajas de la sección contra todos los hijos de la página, ocultos incluidos.

```js
const s = await figma.getNodeByIdAsync('<id de la sección>');
const otros = s.parent.children.filter((n) => n.id !== s.id);
const solapa = otros.filter((n) => n.x < s.x + s.width && n.x + n.width > s.x
  && n.y < s.y + s.height && n.y + n.height > s.y);
// solapa tiene que salir vacío, y s.visible === true && s.locked === false
```

**El hueco se busca FUERA del plugin.** Se leen una sola vez las cajas de los hijos de la página y la
vista, y la búsqueda se hace con esos números en local. Recorrerla dentro de `figma_execute` leyendo
`n.x` o `n.width` en cada paso colgó el plugin de escritorio el 2026-12-12: cada lectura de una
propiedad de un nodo es lenta, y miles de ellas no terminan.

Después, una captura de la sección, y en el mensaje: su nombre exacto (regla de arriba) y, si se
movió, a dónde.

**Qué pasó.** La sección «Empleados y permisos · fase 1 (PL-52)» se entregó el 2026-12-11 en
x = 117.485, **bloqueada** y fuera del grupo de secciones recientes (de x = 122.000 a 148.700). Al
dueño le llegó el nombre y el enlace, pero no pudo verla. El 2026-12-12 se movió a x = 148.931, a la
derecha de las recientes, y el dueño siguió sin verla: estaba fuera de la vista que él tenía abierta. Se
movió otra vez, a x = 107.622, y = 22.584, dentro de su vista leída de Figma, desbloqueada y sin solapar
con nada. Además, su enlace en los documentos apuntaba a un id que ya no
existía (`2626-31030`): **el enlace que se entrega se lee de Figma ese día, no se copia de un
mensaje anterior.**

## SI HAY FRAME, SE ABRE EL FRAME. SIEMPRE.

**Un enlace a un frame de Figma es una instrucción de leerlo, no una
referencia decorativa.** Nada de la pantalla se deduce, se recuerda de una
captura, ni se copia de una pantalla parecida: se replica **al detalle** desde
el frame — rótulo por rótulo, fila por fila, en el orden en que están.

Exigido por el dueño el 2026-10-20, literalmente: *«SIEMPRE DEBES LEER LOS
FRAMES Y REPLICARLOS AL DETALLE. SI TE LOS PASO ES PARA QUE LOS LEAS NO PARA
QUE LOS IGNORES»*.

**Cómo se leen**, porque «mirar la captura» no cuenta: los servidores de Figma
que responden en este proyecto son los de `mcp__plugin_figma_figma__*`.
`get_screenshot` da la imagen y **`get_design_context` da la estructura con los
textos exactos y los `data-node-id`**, que es lo único que distingue «Monto» de
«Abonó» o «#» de «N°». Si un servidor de Figma contesta que no puede acceder al
recurso, se prueba otro antes de darse por vencido — el 2026-10-20 uno fallaba
y otro respondía al mismo nodo.

**Qué pasó por no hacerlo.** El detalle de transacción se construyó deduciendo
la pantalla. Resultado, en una sola entrega: un campo inventado («Abonos a este
fiado», que en el frame es «Abonó»), un estado vacío inventado («Todavía sin
abonos», que en el frame es un importe), dos campos que no existen («Se llevó»
y «Tasa del día»), las cuotas sin su recuadro «Próximas cuotas» y con «#» en vez
de «N°», y una frase escrita por mí que nadie pidió. El dueño tuvo que pasar los
frames y enumerarlo.

**Y lo que de verdad cuesta no es el retrabajo**: es que cada invento se entrega
con la misma seguridad que lo que sí está en el frame, así que quien lo recibe no
puede distinguirlos sin abrir Figma él mismo. Eso convierte cada entrega en algo
que hay que auditar entero.

### ACCEDER a Figma no es leer el enlace. Y si no se puede, se dice

**Pedido por el dueño el 2026-10-23**: *«siempre que te entregue un frame debes
acceder al figma, no solo leerlo. Si no puedes acceder al figma debes
mencionarlo»*.

**Acceder** quiere decir una llamada a `get_design_context` sobre ese nodo, que
devuelve la estructura con los textos exactos, los tamaños y los `data-node-id`.
No cuenta nada de esto:

- deducir la pantalla del nombre del frame o de lo que diga el mensaje;
- mirar solo `get_screenshot`, que da la imagen pero no los rótulos;
- reutilizar lo que se leyó de un frame parecido en otra sesión.

**Y si no se puede acceder, se dice en la respuesta, antes de construir nada.**
No se construye «con lo que se entiende del enlace» y se avisa después: quien
recibe la entrega no puede distinguir lo replicado de lo inventado sin abrir
Figma él mismo, que es justo lo que esta sección entera existe para evitar.

**Los servidores de Figma de este proyecto fallan por separado**, así que
«no responde» casi nunca es «no hay acceso»: el 2026-10-23 el servidor `figma`
devolvía `ECONNREFUSED` durante toda la sesión mientras
`mcp__plugin_figma_figma__*` contestaba a los mismos nodos sin un fallo. Se
prueban los otros antes de decir que no se puede — y solo si ninguno responde
se dice, nombrando el error.

**La regla práctica, entonces:**

1. **Antes de escribir una línea de UI para la que hay frame, se abre el frame**
   con `get_design_context`, no solo la captura.
2. **Si algo del frame no se entiende** —un rótulo ambiguo, un estado que no se
   ve dibujado— se **pregunta**, y no se rellena con lo que parezca razonable.
   Una pregunta cuesta un mensaje; un invento cuesta la confianza en todo lo
   demás.
3. **Si hay frames de varios estados, se abren TODOS** antes de empezar. El
   2026-10-20 había uno del fiado sin abonos y otro con abonos, y el estado
   vacío inventado salió de no abrir el primero.
4. **Lo que se entregue y no esté en el frame se dice en voz alta** en el
   reporte, marcado como tal.

### UN SITEMAP SON FLECHAS, NO CAJAS

**Pedido por el dueño el 2026-10-24**, al preguntar por qué un botón dibujado
en su sitemap se entregó sin saber a dónde iba: *«debes leer los frames siempre
que te los entrego, debes leer las flechas para poder entender el flujo
completo, cada flecha dirige a un nuevo frame o una instrucción precisa, en el
recorrido de una flecha también puedes encontrar instrucciones»*.

**Las dos mitades hacen falta y son distintas:**

- **Los frames** dicen cómo se ve cada pantalla. Eso ya lo cubre todo lo de
  arriba, y vale **siempre que el dueño entregue un frame**, sin excepción.
- **Las flechas** dicen qué hace cada botón. Y son nodos **hermanos sueltos en
  la página, fuera de todos los frames**, así que `get_design_context` sobre un
  frame no las devuelve nunca — por muchos frames que se lean.

**Una flecha lleva dos cosas, y la segunda es la que se pierde**: a dónde va, y
**su rótulo**, que a veces es la instrucción entera. *«Al seleccionar producto
abre detalle en componente sheet»* no está dibujado en ninguna pantalla: está
escrito encima de una flecha.

**Cómo se leen**, con el puente de escritorio (`mcp__figma-console__figma_execute`),
y se hace **antes** de construir, sobre el contenedor del flujo:

```js
await figma.loadAllPagesAsync();
const page = figma.root.children.find((p) => p.name === '<página>');
const conectores = page.findAllWithCriteria({ types: ['CONNECTOR'] });
// Por cada uno: connectorStart.endpointNodeId, connectorEnd.endpointNodeId
// y text.characters — el rótulo, que es donde vive la instrucción.
```

**Qué costó, el 2026-10-24.** El botón «Registrar» de cada producto se entregó
sin construir, con la pregunta «¿a dónde lleva?» puesta al dueño — y la flecha
existía, rotulada, desde el primer día. Se leyeron los cinco frames y ni un
conector. Peor: «Editar» sí se construyó, apuntando a la ficha del catálogo,
cuando su flecha dice que lleva al mismo asistente en su paso de editar. O sea
que **no leer las flechas no solo deja trabajo sin hacer: entrega trabajo mal
hecho con la misma seguridad que el bien hecho.**

**Y la trampa de ese día, que conviene no redescubrir**: las flechas no salían
del frame que el dueño pasó. Había **cuatro frames con el nombre idéntico**
(«De contado V7») en la misma página, y las flechas salían de otro. Por eso los
conectores se enumeran **del contenedor del flujo entero** y no del frame suelto
que se esté mirando: así da igual de cuál de los gemelos salgan.

## CON EL TECLADO ARRIBA NO QUEDA NADA PEGADO AL BORDE DE ABAJO

**Botón, aviso, casilla, barra: si el teclado está arriba, se esconde.** El
dueño lo ha pedido TRES veces —2026-10-18, 2026-10-20 y 2026-10-21— y la
tercera fue así: *«te dije que ese comportamiento es invasivo... cómo debo
decírtelo... te lo he dicho mil veces»*. Tenía razón.

**Y lo que lo hace repetible es que cada vez falló por un motivo distinto**,
así que arreglar el caso no bastó ninguna de las dos primeras:

1. **No había componente.** Nació `StickyActions`.
2. **Una pantalla tenía sus clases COPIADAS a mano** en vez de montarlo. Eran
   casi idénticas —`gap-3` contra `gap-4`— así que a la vista no se
   distinguían, pero la copia no heredaba lo único que el original añade.
3. **El componente estaba bien montado y el DETECTOR se quedó ciego.**
   `useKeyboardOpen` calibraba una referencia al montar y solo la subía: una
   pantalla que nace con el teclado arriba, o con el viewport sin estabilizar
   tras una navegación, graba esa referencia mal y ya no detecta nada el resto
   de su vida.

**Las tres cosas que hay que hacer, y las tres hacen falta:**

1. **Montar `StickyActions`.** Nunca copiar sus clases; si le falta algo, se le
   añade a él.
2. **Meter dentro TODO lo que va pegado abajo** — el botón, el aviso de
   WhatsApp, la casilla del permiso, el error que los acompaña. La captura del
   2026-10-21 tenía el aviso tapando tanto como el botón.
3. **Probarlo entrando por CADA puerta con el teclado abierto.** La del
   2026-10-21 entró por una navegación (`Pagar` desde el detalle de un fiado),
   no por un cambio de paso, y esa diferencia fue justo la que rompió el
   detector.

**El detector mira dos señales y no es redundancia**: la referencia histórica
—que funciona en los Android que redimensionan la ventana— y la superposición
`documentElement.clientHeight − visualViewport.height`, que es la de iOS y **no
tiene memoria**, así que salva el caso de nacer mal calibrado. Basta con que
una diga que hay teclado.

**No se comprueba en el panel del navegador**: su emulador desenfoca el campo
al cambiar de tamaño, o sea que apaga justo la condición que se quiere medir.
La única prueba válida es un teléfono real, y hasta entonces la fila de QA dice
«no probado», no «pasa». El detalle entero está en `DESIGN-SYSTEM.md`.

## VOLVER REGRESA A DONDE SE ENTRÓ, Y NUNCA SACA DE UN FLUJO A MEDIAS

**Regla del dueño, 2026-12-11**, a la segunda vez que lo pidió el mismo día. Primero, la flecha
del detalle de transacción: *«debe regresarlo es a donde accedió desde reporte o desde clientes,
o inicio según sea el caso desde donde haya accedido»*. Después, el atrás del teléfono en la
venta: *«debería regresarlo al paso anterior pero no sacarlo del flujo»*. A la segunda: *«Sí,
escríbelo como regla»*.

**La regla, en dos mitades:**

1. **Una pantalla a la que se llega desde varios sitios vuelve al sitio desde el que se abrió**,
   no a uno fijo. Si se abrió desde un cierre de Reportes, vuelve a ese cierre, al mismo nivel;
   desde Inicio, a Inicio; desde un cliente, a ese cliente. El origen viaja con la navegación
   (`?volver=`, `lib/transaction-origin.ts` es el ejemplo) y lo que no se reconoce cae en el
   destino de siempre.
2. **Dentro de un flujo de varios pasos, atrás retrocede UN paso**: la flecha de la pantalla y el
   atrás del teléfono, los dos. Salir del flujo entero es un botón propio («Cancelar») que
   pregunta antes. `components/dashboard/nueva-venta.tsx` es el ejemplo: cada paso deja su
   entrada en el historial del navegador.

**Cómo se comprueba**: entrando por CADA puerta de la pantalla y tocando la flecha, y en un flujo,
con `history.back()` paso a paso hasta salir. Una pantalla nueva con pasos en `useState` nace con
el fallo, porque para el navegador es una sola página.

**Un flujo nuevo con pasos en `useState` monta `useStepHistory`** (`hooks/use-step-history.ts`), y
una hoja abierta cuenta como un paso: atrás la cierra. El fallo salió pantalla por pantalla: la
venta el 2026-12-11, el producto el 2026-12-13, «Nuevo cliente» y «Crear promoción» el 2026-12-19.
Su recorrido va en `steps`, dentro de `qa/back-after-finish-flows.mjs`.

### Las puertas de una pantalla SE CUENTAN, no se recuerdan

**Añadido a petición del dueño el 2026-12-27**, al encontrar que la ficha de un producto abierta
desde el detalle de una transacción lo devolvía al catálogo: *«debería retornarlo desde donde
entró»*, y después: *«agrégalo a la regla y arregla las otras seis puertas»*.

**Una pantalla a la que se llega desde más de un sitio nace con el fallo de la mitad 1**, y nadie
lo nota, porque con una sola puerta la flecha fija y la de verdad hacen lo mismo. El día que
aparece la segunda, la flecha empieza a mentir sin que nada cambie en esa pantalla.

**Antes de dar por terminada una pantalla, se cuentan sus puertas con un `grep` por su ruta**, no
de memoria:

```sh
grep -rn "/productos/\${" --include=*.tsx --include=*.ts app components lib
```

La ficha del producto decía en un comentario *«hoy la única puerta es la tarjeta del catálogo»*.
El día que el dueño lo reportó eran **siete**: el catálogo, el detalle de una transacción, la
pantalla de notificaciones, la campana de la cabecera, las dos hojas de Reportes y el push de
inventario. La frase envejeció sola. **Un comentario que afirma quién llama a algo no es una
fuente: el `grep` sí.**

**Cada puerta pasa su origen**, con el mismo molde que ya usan `lib/transaction-origin.ts`,
`lib/client-origin.ts`, `lib/payment-origin.ts` y `lib/product-origin.ts`: una tabla fija de
destinos, validada, leída por el servidor al dibujar, y lo que no se reconoce cae en el destino de
siempre. **Nunca un `router.back()`** —a estas pantallas se llega desde una notificación o un push,
donde no hay historial— **y nunca una ruta libre en la URL**, que es un redirect abierto esperando.

**Y el origen de la pantalla anterior viaja con él.** Si un fiado se abrió desde el cierre del día,
la ficha del producto tiene que devolver a ese fiado **con su propio origen puesto**, o la segunda
flecha saca al tendero de Reportes. Es la mitad 1 aplicada dos veces seguidas; se rompe sola si solo
se guarda un salto.

**Una puerta que viene de FUERA de la app no tiene a dónde volver**: un push abre el teléfono en una
pantalla sin nada detrás. Ahí no hay respuesta por defecto, es una decisión del producto, y se
pregunta.

### Un registro terminado NUNCA se reabre con «<»

**Regla del dueño, 2026-12-19**: *«cuando el usuario termina un registro (Venta, cliente, abono o
creación de producto), y luego presiona el botón "<" (regresar) desde el widget nativo, el sistema
vuelve a abrir en la última pantalla el flujo que acaba de finalizar en usuario, eso está mal, es
grave, eso nunca debe pasar (agregar a la regla que nunca debe reabrirse un flujo de registro o
creación al regresar con el botón "<" del widget nativo)»*.

**La regla**: guardado un registro o una creación, atrás va a la pantalla desde la que se entró al
flujo. Nunca a uno de sus pasos, ni vacío, ni por un instante. Mientras el flujo está abierto no
cambia nada: atrás sigue retrocediendo un paso, que es la mitad 2 de arriba.

**Cómo se cumple en un flujo nuevo, y son dos líneas**: sus rutas en
`FLOW_ROUTES` (`lib/navigation/finished-flows.ts`), y `finishFlow("<tipo>", destino)`
justo antes del `router.push` que sale al guardar. Y su recorrido en
`qa/back-after-finish-flows.mjs`. **`router.replace` no basta**: quita una entrada del historial, y
una venta deja hasta cinco.

**Se comprueba con `npm run qa:atras-tras-registrar`**, que termina cada flujo en un navegador de
verdad y pulsa atrás hasta el principio, a 375 y a 1280.

**Por qué es grave y no una molestia.** Sin esto, de «Abono registrado» se volvía a la pantalla de
cobrar ese mismo fiado. Pedro abona $20, el tendero toca atrás, la ve abierta otra vez, cree que no
se guardó y lo registra otra vez: a Pedro se le descuentan $40 y nada avisa.

**Por qué merece regla propia.** Un atrás que lleva a otro sitio no da error: el tendero aterriza
en una pantalla que funciona, solo que no es la suya, y en un flujo pierde el carrito y los pagos
que ya había anotado con el cliente delante.

## UN CAMPO OBLIGATORIO QUE FALTA, LA PANTALLA VA HASTA ÉL

**Regla del dueño, 2026-12-27**, a la segunda vez que lo pidió. La primera, el 2026-11-26: el
«Método de pago» vacío enseña «Selecciona el método de pago.» y lleva al campo. La segunda, el
2026-12-27, con «Si el cliente cancela» vacío en el apartado: *«el sistema debe hacer scroll down
hasta ese input, actualmente no lo hace y parece que es que el botón "Continuar" no sirve»*. A la
segunda: *«Sí, escríbelo como regla»*.

**La regla**: si al tocar el botón de guardar o de seguir falta un campo obligatorio, la pantalla
se desplaza hasta él, lo deja a la vista por encima del pie fijo y enseña su error. No basta con
marcarlo en rojo donde esté.

1. **Si faltan varios, va al primero de arriba abajo**, en el orden en que el tendero los ve.
2. **Se desplaza con `mostrarCampo(id)`** (`lib/payments/required-method.ts`), que lo deja
   centrado: así el pie fijo con el botón no lo tapa. No se copia el `scrollIntoView` a mano.
3. **Cada campo obligatorio nuevo entra en esa cadena el mismo día que nace.** Un campo que se
   valida y no se desplaza vuelve a abrir el fallo.

**Cómo se comprueba**: con la pantalla arriba del todo, se toca el botón con el campo vacío y se
mide que el campo queda entre el borde de arriba y el pie (`getBoundingClientRect`), a 375 y a
1280. En una pantalla corta el fallo no se ve: la prueba es la larga, donde el campo arranca
debajo del pie.

**Por qué merece regla propia.** Un error que sale fuera de la pantalla no se lee como un error:
se lee como un botón roto. El tendero lo toca otra vez, y otra, con el cliente delante, y nada le
dice qué falta. El 2026-12-27 el campo estaba en y = 707 con el pie empezando en y = 639: el aviso
existía, solo que debajo del botón.

## TODA FOTO SE ABRE COMPLETA AL TOCARLA

**Regla del dueño, 2026-12-28**, a la segunda vez que lo pidió el mismo día. La primera, en el
formulario de la venta del asistente (D84, frame B10b): tocar una foto subida la abre completa. La
segunda, en el chat: *«la foto en el chat al seleccionarla debe abrirse completa en la pantalla»*. A
la segunda: *«Sí, escríbelo como regla»*.

**La regla**: toda foto que la app enseña en miniatura (en un chat, un formulario, una ficha, un
comprobante) se abre completa al tocarla, sobre fondo oscuro, en las dos caras de la app. Se cierra
con × y con el atrás del teléfono, y se vuelve a la pantalla de antes, en el mismo sitio.

1. **Se monta `FotoCompleta`** (`components/dashboard/foto-completa.tsx`). No se copia su
   dibujo: si le falta algo en la pantalla nueva, se le añade a él (regla «Un valor visual que sale
   en más de una pantalla NACE en un componente»).
2. **La miniatura es un botón** con `aria-label` («Ver la foto 1 completa»), no una imagen suelta.
3. **Abrirla cuenta como un paso del historial**: atrás la cierra y no saca de la pantalla (regla
   «VOLVER REGRESA A DONDE SE ENTRÓ»). En el chat se hace con `useStepHistory`.

**Cómo se comprueba**: se toca cada miniatura de la pantalla y se mide que la foto ocupa la
pantalla; después se cierra con × y, en otra pasada, con `history.back()`, y se comprueba que se
sigue en la misma pantalla. A 375 y a 1280.

**Por qué merece regla propia.** Una foto es la prueba de lo que la app leyó: el monto de una
captura, el producto y lo escrito encima. En miniatura no se lee, así que el tendero registra sin
poder comprobarlo, o sale de la pantalla para buscar la foto en su galería con el cliente delante.

## TODA RESPUESTA DEL ASISTENTE LLEVA EL BOTÓN A SU FUENTE

**Regla dura del dueño, 2026-12-29**, al preguntarle al asistente *«¿Cuántos clientes tienen más de 30
días sin pagar?»* y recibir cinco nombres, «y 33 más, en Clientes», y nada que tocar: *«rompió la regla
dura que debe tener (escríbelo en claude e implementala en el asistente del chat para que no se la
salte) de que debe enviar el botón, en este caso podría ser un único botón con CTA "Ver lista
completa" y al seleccionarlo abre sheet para mostrar esos clientes con el filtro aplicado»*. Ya lo
había dicho en D85, caso 4 («toda respuesta lleva el botón a su fuente»), y nada lo hacía cumplir.

**La regla**: cada respuesta del asistente sobre el negocio, en la app y por WhatsApp, sale con **un
botón** que lleva a donde está esa misma cifra.

1. **Una lista** (quién debe más, plazos vencidos, días sin pagar) lleva **«Ver lista completa»**, que
   abre una hoja con todos, con el mismo filtro de la pregunta, leída con la misma función que la
   respuesta (`clientesDeLaLista`, `lib/sales-chat/business.ts`). Así la hoja y el mensaje no pueden
   contradecirse. Si la lista está vacía, el botón lleva a Clientes, no a una hoja vacía.
2. **Lo demás lleva a su pantalla**: el cierre del periodo, Por cobrar, la ficha del cliente o del
   producto (que vuelven al asistente), Pedidos, Apartados, Proveedores, Inventario, la Ayuda.
   **Desde el 2026-12-30 esa pantalla se abre en la hoja del chat**, no fuera de él (regla
   siguiente).
3. **Solo dos respuestas van sin botón**: un fallo («No pude…») y la falta de un permiso. Ninguna de
   las dos enseña nada del negocio.
4. **El texto del botón cabe en 20 letras**, el límite de WhatsApp, para que las dos puertas digan lo
   mismo.

**Cómo está hecho para que no se la salte**: `answerBusinessQuestion`
(`lib/sales-chat/business-answer.ts`) devuelve `{ texto, fuente }`, y una respuesta solo se construye
con `con(texto, fuente)`, donde la fuente es obligatoria. Un tipo de pregunta nuevo no compila sin
elegir la suya. Y `qa:chat-ventas` (fila `1bb`) contesta todos los tipos de `BUSINESS_TYPES` con datos
fijos y falla si alguno sale sin botón.

**Por qué merece regla propia.** Una respuesta que corta en cinco y dice «y 33 más» sin botón obliga al
tendero a salir del chat, buscar la pantalla y rehacer el filtro a mano. El asistente existe para
ahorrarle eso, y sin el botón la respuesta se queda a medias justo cuando la lista es larga, que es
cuando más importa.

## TODO LO QUE EL ASISTENTE ABRE SE ABRE EN UNA HOJA DENTRO DEL CHAT

**Regla del dueño, 2026-12-30**: *«Regla: todo se abre dentro del chat en sheet, nada saca al usuario
del chat»*. Y lo que pasa dentro de la hoja, decidido ese mismo día: *«Sigue en la hoja»*.

**La regla**: cada botón o enlace de una respuesta del asistente (Ver venta, Ver ficha, Crear
producto, Ver cierre del día, Ver cliente, Ver lista completa, Ver en la Ayuda y los demás) abre su
pantalla en una hoja encima del chat. El chat sigue debajo, con lo que se estaba escribiendo.

1. **Dentro de la hoja se sigue en la hoja.** Si desde la venta se toca el cliente, la hoja cambia
   al cliente; su flecha vuelve a la venta, y el atrás del teléfono retrocede una pantalla cada vez
   hasta el chat. La × cierra todas de una vez.
2. **Cómo está hecho**: rutas interceptadas de Next en `app/(app)/asistente/@hoja/`, una por pantalla,
   dibujadas en `HojaDelChat` (`components/dashboard/hoja-del-chat.tsx`). Abierta por su dirección (al
   recargar, o desde fuera) la misma pantalla sale entera, como siempre.
3. **Una pantalla nueva a la que el asistente lleve entra en `@hoja/` el mismo día**, con la capa que
   tenga su ruta (`layout.tsx`): una página interceptada no recibe el layout de la ruta que representa.
   Lo que no está ahí sale del chat al tocarlo, y es justo lo que la regla prohíbe.
4. **La Ayuda** (sevenz.site) se lee en la misma hoja, en un `iframe` sin navegación de la ventana
   de arriba ni ventanas nuevas.
5. **Lo que SÍ saca del chat, porque el tendero eligió irse**: la flecha del propio chat y el menú
   lateral. Desde el chat una navegación normal a Inicio o Clientes también la intercepta Next, así
   que esas dos salen con una carga completa (`leaveChat`, `lib/navigation/chat-sheet.ts`).
6. **El marco de la app mira `useScreenPathname`**, no `usePathname`: con una hoja arriba la dirección
   es la de la pantalla de la hoja, y la cabecera, la barra de abajo y el botón flotante se dibujarían
   alrededor del chat como si fuera esa pantalla.

**Cómo se comprueba**: desde el chat, a 375 y a 1280, se toca cada botón y se mide que la pantalla
sale en la hoja (`[data-hoja-del-chat]`) con la dirección cambiada; dentro, un enlace a otra pantalla
sigue en la hoja; atrás retrocede un paso; la × vuelve al chat con la tarjeta intacta; y la flecha del
chat y el menú lateral salen del chat sin hoja.

**Por qué merece regla propia.** Cada salida del chat obliga a volver a entrar, buscar la tarjeta y
recordar qué faltaba, con el cliente delante. Y la intercepción tiene un filo que no avisa: una
pantalla que falte en `@hoja/` funciona, solo que saca al tendero del chat.

## LA BÚSQUEDA DE PRODUCTOS SE HACE EN EL TELÉFONO, NUNCA EN EL SERVIDOR

**Regla dura del dueño, 2026-12-22**, a la vista de una venta lenta: *«La búsqueda de productos
en el search bar en todo el flujo de ventas tanto dueño de negocio como cliente del negocio no
debe ser en el servidor sino del lado del cliente/fronted»*, y *«Al cargar el app por primera vez
se debe cargar el flujo de ventas en segundo plano incluso si el usuario no lo abre, se deben
guardar en caché los productos cargados, cada nuevo producto debe actualizar la caché revisando
primero la caché y luego yendo al servidor para actualizar»*.

**La regla, para todo buscador de productos, del dueño y del cliente:**

1. **Escribir, cambiar de página o tocar una categoría no va al servidor.** La lista entera ya está
   en el teléfono y se filtra ahí, con `lib/search/forgiving.ts`, la misma búsqueda en las dos caras.
2. **En la app del dueño, los productos vienen de `lib/products/sale-catalog.ts`**: la copia
   guardada se dibuja al instante y una lectura del servidor la reemplaza por detrás
   (`catalogoParaVenta`). La pide `SaleCatalogPrefetch` al abrir la app, sin esperar a que se
   abra la venta, y otra vez al entrar en la venta y al volver a la app. Un producto creado desde
   la venta entra en la copia en el acto (`addToSaleCatalog`) y después se le pregunta al servidor.
2b. **La venta entera se precarga al abrir la app y se mantiene mientras esté abierta**, no solo su
   código: `router.prefetch("/ventas/nueva", { kind: "full" })` en `SaleCatalogPrefetch`, renovado
   con `onInvalidate`, en cada cambio de pantalla (al entrar, Next cambia la copia por una que
   caduca en 0 s, y la segunda venta volvía a esperar) y cada 30 segundos con la app en pantalla
   (`onInvalidate` no avisa cuando caduca; con la copia fresca esa llamada no sale a la red, así que
   cuesta un render de la venta cada vez que caduca: 5 minutos hasta el 2026-12-27, 30 desde entonces,
   ver «LAS PANTALLAS SE GUARDAN TODA LA SESIÓN»). Pedido por el dueño el mismo día, al ver que «Venta» seguía enseñando la
   pantalla de carga: *«debes cargar el flujo completo al abrir la aplicación y mantenerlo hasta
   cerrarla»*. Un `router.prefetch` normal se para en `loading.tsx`, así que la venta seguía
   esperando al servidor (negocio, tasa, promoción y todos los clientes): medido en DEV, 1.321 ms
   con esqueleto antes y 107 ms directa después, a 375 px. Se vigila en `qa:catalogo-en-el-telefono`
   (con `--esperar-caducidad` también pasados los 5 minutos que vive la precarga).
   **La regla sigue; cambia cómo se pide, desde el 2026-12-28 (`v0.23.1`)**: se pide otra vez al
   salir de la venta y cuando le falta un minuto para caducar, nunca a la vez que otra lectura de
   pantalla, y si su precarga falla no se repite sola: espera a que el tendero cambie de pantalla o
   vuelva a la app. Condiciones del dueño ese día, en «LAS PANTALLAS SE GUARDAN TODA LA SESIÓN».
3. **En la vista del cliente**, el catálogo llega entero con la página (`get_shared_catalog`) y
   `catalog-search-grid.tsx` lo filtra en el navegador. Ya era así; no se cambia.
4. **Un precio cambiado en otro aparato se actualiza y SE AVISA** (decisión del dueño del
   2026-12-22, *«Actualiza y avisa»*): al llegar la copia nueva, cada línea del carrito toma su
   producto nuevo y sale «El precio de Arroz cambió a $2,50». La decisión vive en
   `lib/products/price-changes.ts`.
5. **La tasa guardada vale hasta que llega la nueva** (decisión del dueño del 2026-12-22, *«La
   última que haya»*), sabiendo que sin señal un lunes los bolívares en pantalla son los del viernes.
6. **El precio del teléfono nunca cobra.** `registrarVenta` y `create_catalog_order` vuelven a
   leer cada precio al guardar. La copia es una comodidad: iOS puede borrarla y la app sigue
   funcionando, solo que la primera lista tarda lo que tarda el servidor.

**Un buscador nuevo de productos** filtra la copia del teléfono. Nunca una acción de servidor por
letra. `buscarProductosParaVenta`, la que hacía eso, se quitó ese día, y su comentario en
`app/(app)/ventas/actions.ts` dice por qué.

**Por qué merece regla propia.** Cada letra de la venta esperaba 250 ms y luego un viaje al servidor,
que además leía todos los nombres del negocio para ordenarlos. Con buena señal no se nota. Con la
de una bodega, cada letra es una pausa con el cliente delante, y el tendero lo vive como «la app es
lenta», no como un buscador mal hecho.

## LAS PANTALLAS SE GUARDAN TODA LA SESIÓN Y SE PONEN AL DÍA SOLAS

**Regla del dueño, 2026-12-27**: *«cachea todos los elementos estáticos del app, los elementos
dinámicos como montos, usuarios y sus datos deben cargarse al abrir el app y mantenerse durante la
sesión sin reiniciarse al salir de la página respectiva»*, y lo que cambia en otro aparato: *«las
cifras que cambian desde otro aparato deberían verse de inmediato sin sacrificar velocidad del
sistema»*.

**Cómo está hecho.** Los archivos fijos (el código de la app, los iconos) ya los guardaba el
navegador un año (`/_next/static` sale con `immutable`, comprobado ese día en `app.sevenz.site`);
no había nada que hacer ahí. Lo nuevo son tres piezas:

1. **Las pestañas se guardan 30 minutos, y SOLO ellas** (`staleTimes.static` en `next.config.ts`).
   **Desde el 2026-12-28 (`v0.23.1`), al abrir la app solo se carga la venta**; Inicio, Clientes,
   Catálogo y Reportes se cargan la primera vez que se abren y se guardan desde entonces
   (`lib/live/tabs.ts`, `components/dashboard/sale-catalog-prefetch.tsx`). Un guardado propio las
   vacía, y no vuelven solas: la próxima visita las carga. Decisión del dueño ese día, después de que
   la cartera de «Mj» (277 clientes) saliera en $0,00 en producción: *«el único que carga el flujo
   completo al abrir el app es el flujo de "Ventas". Vamos con el resto de tus condiciones»*; para
   Catálogo, *«Same as Clientes»*; y tras una venta, *«Loads when she opens it»*. **Desplaza la
   regla del 2026-12-27 de arriba** («deben cargarse al abrir el app»), y la tomó sabiéndolo. La
   razón de la vieja, que queda aquí por si se revierte: medido en DEV ese día a 375 px y 300 ms,
   cada pestaña tardaba de 1,6 a 5,6 s con pantalla de carga, y guardadas de 17 a 71 ms. Eso es lo
   que cuesta ahora la PRIMERA visita a cada una. Lo que la tumbó: cada una de esas pantallas lee el
   saldo de todos los clientes, se pedían casi a la vez al abrir y otra vez tras cada guardado, y la
   base las cortaba a los 8 s. Lo cuenta `../docs/LIBERACIONES.md`, `v0.23.1`.
   **Sus tres condiciones**, del mismo día: una pantalla cuya lectura falló **nunca se guarda ni
   enseña un cero** (sale «No pudimos cargar esta pantalla · Reintentar», `app/(app)/error.tsx`);
   **un fallo nunca se vuelve a pedir solo en bucle**, tampoco la precarga de la venta; y la lectura
   de saldos se arregla en la base (migración `304`, ficha `PL-54` para lo que queda).
   **Y una lectura de fondo nunca va a la vez que otra**: *«Mientras "Ventas" carga, más nada carga
   en paralelo»*. Todo lo que la app pide sola (la venta, la pestaña que se deja, el refresco de
   `LiveSync`) espera a que no haya ninguna lectura de pantalla en curso, la de la carga de la página
   incluida (`lib/live/one-at-a-time.ts`). Lo que el tendero toca no espera. **`staleTimes.dynamic` se queda en 0**:
   es global, y a 1800 guardaba también el enlace del cliente, el catálogo, `/admin` y `/equipo`,
   que no tienen quien los ponga al día. Lo midió Release el 2026-12-27: María volvía de una
   transacción a su saldo y seguía viendo el de antes de su abono.
2. **Un guardado en cualquier aparato avisa a los demás** (migración `294`). Un disparador marca el
   negocio una vez por transacción y lo anuncia por un canal de Realtime con nombre secreto; la app
   abierta comprueba con `change_marker()` y pone al día la pantalla de delante, sin pantalla de
   carga (`components/dashboard/live-sync.tsx`). Las otras pantallas guardadas quedan marcadas y se
   ponen al día al abrirlas.
3. **La nota del asistente del día se guarda en el teléfono** (`lib/reports/assistant/note-cache.ts`):
   la primera visita del día la pide, las demás no.
4. **Lo que guarda el propio aparato no espera al canal.** Tras cada acción de servidor que no
   revalida nada y no es una lectura conocida, `LiveSync` llama a `forgetKeptScreens`, que vacía las
   pestañas guardadas; la próxima visita las pide de nuevo. Y un aparato **ciego** (sin el nombre del
   canal, o sin poder llegar a `change_marker`) pone al día cada pantalla al abrirla. Los dos casos
   los encontró Release el 2026-12-27: Pedro abona, el tendero abre Clientes, lo ve debiendo lo mismo
   y registra el abono otra vez.

**Lo que cuesta romper, y nadie avisaría:**

- **Una acción nueva que SOLO LEE y se dispara sola** (un contador que se pide cada minuto, una
  lista que se carga al volver a la app) va en `lib/live/read-actions.ts`. Si no, cada vez que corre
  vacía las pestañas guardadas y la app vuelve a enseñar la pantalla de carga, sin error. Una acción
  que escribe NUNCA va ahí: el tendero vería la cifra de antes de guardar.
- **`staleTimes.dynamic` no se sube**, por lo de arriba.

- **Una tabla nueva que el dueño ve en pantalla entra en la lista de la `294`.** Sin su disparador,
  lo que se guarda en ella en la tablet no llega al teléfono hasta 30 minutos después. Se añade con
  una migración que vuelva a correr el bloque de disparadores con la tabla en la lista, y su nombre
  en `REQUIRED` de `qa/datos-en-sesion.mjs` si es de dinero.
- **Dentro de un flujo (`FLOW_ROUTES`) la pantalla abierta no se refresca nunca** por un cambio de
  otro aparato. Un flujo nuevo entra en `FLOW_ROUTES` (ya lo exige «VOLVER REGRESA A DONDE SE
  ENTRÓ»), y eso lo protege también de esto.
- **El navegador sigue sin sesión de Supabase** (decisión del 2026-12-08). El canal es secreto, no
  firmado: por él solo viaja «cambió algo» con un número, nunca un monto ni un nombre, y la app no
  refresca nada sin confirmarlo con `change_marker()`.

**Se comprueba con `npm run qa:datos-en-sesion`** (con `--sin-socket` añade el caso del iPhone en
segundo plano, que espera hasta 70 s). Cubre también el enlace del cliente y el catálogo al volver,
el guardado en el propio aparato, el aparato ciego y, con la migración `296` (solo dev), que una
venta, un fiado y un abono se guardan aunque la marca falle.

### En cada liberación, la cuenta de Supabase y de Vercel

**Regla del dueño, 2026-12-27**: *«En cada release a producción audita los costos de supabase de
este nuevo ajuste para que no nos tome por sorpresa el límite de las 500 conexiones y 5 millones
(tenemos plan pro)»*.

Es la sección 4k del `qa-regression-checklist`. En cada liberación, una fila con:

| Qué | Límite del plan | Aviso |
|---|---|---|
| Conexiones de Realtime, pico del mes (Supabase → Organización → Uso) | 500 (Pro) | al 50 %: 250 |
| Mensajes de Realtime del mes (mismo sitio) | 5 millones (Pro) | al 50 %: 2,5 millones, o si la proyección a fin de mes lo pasa |
| Invocaciones, CPU activa y memoria de funciones del mes (Vercel → Uso) | el crédito mensual de Pro: 20 dólares | si la proyección a fin de mes pasa del 80 % del crédito: 16 dólares |

**Vercel entra aunque el dueño nombró solo Supabase**, porque es donde este ajuste cuesta más:
cada guardado hace que los otros aparatos abiertos vuelvan a pintar su pantalla en el servidor, y
el aparato que guarda vuelve a pedir sus pestañas guardadas al quedarse quieto 20 s. Dev y
producción comparten el mismo proyecto de Vercel, en Pro desde el 2026-12-28 (ver la memoria
sobre k6).

**En Vercel el límite ya no es un tope: es una cuenta.** Hasta el 2026-12-28 el plan era Hobby
(4 horas de CPU activa y 1 millón de invocaciones al mes) y pasarse pausaba la app. En Pro el uso
se descuenta de un crédito de 20 dólares al mes y lo que pase se cobra aparte: CPU activa desde
0,128 dólares la hora e invocaciones a 0,60 el millón, leído en su documentación ese día. El 28 de
diciembre el mes iba en 504.803 invocaciones, 5,67 horas de CPU y 38,37 GB-hora: cerca de 1,44
dólares. El 80 % del aviso viene de cuando el plan era Hobby; el dueño no ha fijado otro.

**Las cifras las lee el dueño en los dos paneles**: desde aquí no hay acceso a ninguno. Se le piden
con el enlace de cada uno y se escriben en la fila con su fecha. Si una pasa su aviso, se le dice
con la cuenta de cuándo llegaría al límite y qué hace la app entonces: con las conexiones agotadas,
los aparatos nuevos dejan de oír el canal y se ponen al día con la comprobación de cada minuto; en
Vercel, pasado el crédito, el exceso se cobra y la app sigue. Solo se pausa si hay un presupuesto de
Spend Management con «Pause production deployments» encendido (Vercel → Settings → Billing): si
existe y en cuánto está, lo ve el dueño, y no está comprobado.

## NUNCA añadas la cabecera de la app a una pantalla nueva

**La barra oscura con el menú y el logo de Sevenz NO se pone nunca en una
pantalla nueva, salvo que el dueño la pida.** Si el frame no la dibuja, no va.

**Ha pasado CUATRO veces**: papelera, catálogo, el asistente de venta y el
flujo del abono. La cuarta la reportó el dueño el 2026-10-19 con una captura y
el círculo en rojo: *«agregaste nuevamente un header que no estaba en el frame,
por favor elimina ese header, SIEMPRE lo agregas»*.

**Y lo que la hace tan repetible es que no es un olvido de quien escribe la
pantalla.** La barra no la pone la pantalla: la pone `app-header.tsx`, que
lleva una lista de rutas donde NO debe dibujarse. Quien construye una pantalla
nueva no tiene ninguna razón para abrir ese archivo, así que la barra aparece
sola y solo se ve abriendo la página en un navegador — que es justo lo que
suele quedar para el final.

**La regla, entonces, es de orden y no de criterio:**

1. **Antes de escribir una pantalla nueva, se añade su ruta a la lista de
   `components/dashboard/app-header.tsx`.** Antes, no después de que alguien la
   vea con dos barras.
2. **Y si la pantalla trae su propia fila de volver** —`ScreenBackRow` o una
   flecha propia— hay que mirar las dos listas de ese archivo: la que suprime
   la barra a TODAS las anchuras, y la que solo la suprime en el teléfono. Un
   flujo de pantalla completa va en la primera; si va en la segunda, a partir
   de `sm` salen las dos.
3. **`ScreenBackRow` por defecto solo sale en el teléfono.** En una pantalla
   sin cabecera de app a ninguna anchura hay que pasarle
   `soloEnTelefono={false}`, o desde `sm` no habrá forma de volver.

**Dos cabeceras no se leen como un bug de maquetación**: se leen como que la
app está rota, porque la marca sale dos veces en la misma pantalla.

## Todo evento de analítica documenta su pregunta de negocio

**Un evento sin una pregunta escrita al lado es una columna que nadie va a
mirar.** Pedido por el dueño el 2026-10-16, al encargar el primero que nació
así: *«documenta la business question en el código del evento, agrega como
norma en claude que todos los eventos deben documentar su business question»*.

La regla, entera: **cada `trackServer(...)` y cada `track(...)` nuevo lleva,
pegado en el código, la pregunta de negocio que contesta** — en las palabras
del dueño cuando las haya, entre comillas y con su fecha. No «qué mide», que
se deduce del nombre: **qué decisión cambia según la respuesta.**

El ejemplo es el primero que se escribió así, `Business Contacted On WhatsApp`
en `app/api/share-contact/route.ts`:

> *«¿Con cuál frecuencia los clientes contactan al dueño del negocio a través
> del botón de WhatsApp?»* — y debajo, lo que se hace con cada respuesta: si
> casi todos escriben, la pantalla no está contestando lo que venían a buscar
> y hay que ir a leer qué preguntan; si casi nadie escribe, está haciendo su
> trabajo y el botón es una red de seguridad.

**Por qué esto y no una hoja aparte.** Un documento de eventos envejece sin
avisar: el evento se renombra, se deja de enviar o cambia de propiedades, y la
hoja sigue describiendo el de antes. Pegado al código, lo lee quien lo va a
tocar, sin buscarlo — que es la misma razón que separa un comentario del
mensaje de un commit, más arriba en este archivo.

**Y vale igual para los que ya existen.** No hay que volver atrás a
documentarlos todos de golpe, pero el día que se toque uno —se renombre, se le
añada una propiedad, se mueva de sitio— se le escribe su pregunta entonces.

### Lo que la pregunta tiene que dejar claro, además de sí misma

- **Bajo qué perfil se archiva.** Mixpanel aquí guarda todo bajo el id del
  DUEÑO. Un evento que nace en una pantalla del cliente —`/s/[token]`,
  `/c/[token]`— no tiene a quién atribuirlo sin resolverlo en el servidor, y
  esa resolución es parte de la decisión, no un detalle de implementación.
- **Si se puede perder, y cuánto.** Un evento que manda el navegador del
  cliente es aproximado por diseño: hay un apartado entero más abajo sobre lo
  que iOS se niega a hacer. Decir «este número es un suelo, no un recuento» en
  el código evita que alguien lo presente como exacto en seis meses.

## Todo ajuste se evalúa también en la resolución web

**Pedido por el dueño el 2026-11-09**, al encargar que el paso 2 del tour señalara
el botón «Registrar»: *«también corrígelo en web. Ajusta la regla, todo ajuste debe
considerar también la resolución web, ante la duda o falta de explicidad por mi
parte respecto a web debes preguntarlo»*.

**La regla**: cualquier cambio de interfaz se diseña, se construye y se prueba en
las dos anchuras —teléfono (375px) y web (de `md`, 768px, hacia arriba)—, aunque el
encargo solo nombre una. Y **si el encargo no dice qué pasa en web**, o lo que pasa
en web tiene más de una lectura razonable, **se le pregunta antes de construir**, no
se decide solo.

Va aparte de la regla del iPhone de abajo porque falla al revés: aquella cuida que
lo verificado en el escritorio valga en el teléfono, y esta que lo pedido desde el
teléfono no se quede sin hacer en web. En este repo las dos anchuras montan con
frecuencia **componentes distintos** —el botón flotante «Registrar» del teléfono y
`RegisterButton` de escritorio, la barra de abajo y la lateral—, así que un arreglo
hecho en uno no llega al otro y nada lo avisa.

**En el informe de QA**, cada fila nombra la anchura en que se probó. Una fila sin
anchura se lee como probada en las dos.

## Every requirement must account for iPhone

Sevenz owners work from their phones, and a large share of those are
iPhones. Any requirement, plan or fix has to be evaluated against iOS
before it's considered complete — on two separate fronts, because they
fail in different ways.

**What the browser may refuse to do.** iOS Safari blocks, restricts or
periodically erases things other browsers allow: requests to third-party
domains, `localStorage` and cookies (wiped after a period of inactivity,
which silently changes any ID stored there), background work after a tab
is closed, and notifications. Never make anything that matters depend on
the customer's browser cooperating. If a feature has to record something,
send something, or remember who someone is, the server does it — the
browser is treated as a convenience that may simply not happen.

This is not hypothetical. In September 2026 an owner used the app on eight
of nine days while Mixpanel showed him churned: Supabase held 31 movements
and Mixpanel held zero, because the events were being sent from his device
and never arrived. The instrumentation was correct the whole time. The fix
was moving the events to the server (`lib/mixpanel-server.ts`), which works
regardless of *which* iOS restriction was responsible — a diagnosis we
never actually confirmed, and didn't need to.

**How it looks and behaves.** Safari on iPhone is not Chrome on a laptop:
it zooms in when a font-size under 16px gets focus, `100vh` doesn't account
for the toolbar, safe areas need respecting on notched devices, `:hover`
has no meaning, date and file inputs render their own native UI, and
installed PWAs behave differently again. A layout verified only in the
desktop preview has not been verified.

When a change is previewable, check it at iPhone width before reporting it
done, and say in the QA table which viewport was actually tested — a row
that doesn't name the viewport reads as if it were tested everywhere.

## A change ships in four places, not one

Every release asks one more question before it goes out: **does this make
something we already wrote false?**

Sevenz explains itself in four surfaces outside the app, and all four live in
the `Web/` repo, which deploys separately from the dashboard:

| Surface | Where |
|---|---|
| Preguntas frecuentes | `Web/components/landing/faq.tsx` |
| Soporte | `Web/lib/soporte.ts` |
| Términos y condiciones | `Web/app/terminos-y-condiciones/page.tsx` |
| Política de privacidad | `Web/app/politica-de-privacidad/page.tsx` |

The question is not "should we write a new page for this" — usually no. It is
"is any sentence already published now wrong?" Those are different checks, and
only the second one catches contradictions.

**This is not hypothetical.** On 2026-09-13 the app started asking owners to
install Sevenz on their phone, while the FAQ on the same product's home page
answered *"No tienes que instalar nada"*. Both sentences were written in good
faith, months apart. Nobody had lied; nobody had looked either. It was caught
by accident while adding the new FAQ entry, not by any check.

The legal pair earns its own attention because it fails quietly and costs more:
a feature that starts storing something new, sharing something with a third
party, or keeping data longer makes the Política de Privacidad inaccurate the
day it ships, and nothing in the codebase will complain. Storing client photos
in a public bucket, adding an analytics provider, recording who wrote each
movement — each of those is a paragraph somewhere, or should be.

Two surfaces, two deploys: a dashboard merge does not publish the website. A
release that changes both has to merge both, and the checklist says which.

### Una página legal que cambia lleva la fecha del día en que se PUBLICA

**Regla del dueño del 2026-11-09, pedida dos veces ese mismo día**: primero para la
Política de privacidad (*«Sí, actualízala»*) y después para los Términos (*«Sí,
también»*). A la segunda: *«sí escríbelo»*.

**La regla**: si una liberación cambia cualquier frase de
`Web/app/politica-de-privacidad/page.tsx` o de `Web/app/terminos-y-condiciones/page.tsx`,
su `updated="…"` («Última actualización») pasa en la misma liberación a la fecha
del día en que esa liberación **sale a producción**, no a la del día en que se
escribió la frase. Se cambia sin preguntar: ya está decidido.

- **Si la liberación se retrasa**, la fecha se corrige en la rama release de
  `Web/` antes de publicar. Una fecha anterior a la publicación diría que el texto
  rigió desde un día en que todavía no estaba publicado.
- **Si la liberación no toca una frase de la página**, su fecha no se mueve.
- **Vale igual para un arreglo urgente** que toque una de las dos.
- **El checklist lo comprueba**, sección 4b: cada página legal que el diff de
  `Web/` cambia lleva la fecha del lanzamiento.

**Por qué merece regla propia.** La Política decía «2 noviembre 2026» con el texto
cambiado el 4, el 5 y el 7, y los Términos «3 noviembre» con `CT-103` cambiándolos
el 9. Nadie lo había notado: la fecha está arriba, en pequeño, y no la lee quien
edita un párrafo de más abajo. En un texto legal es la única cifra que dice desde
cuándo rige lo que el usuario está leyendo, y quedarse atrás la convierte en falsa
sin que nada avise.

### `Web/` ships a BUILD, not a branch — build it, then verify the live page

`npx wrangler deploy` uploads whatever is sitting in `Web/out/`. It does not
build. Merging to `main` does not build either. So the sequence is **`npm run
build` and then `npx wrangler deploy`**, in that order, every time.

Skipping the build does not fail. It prints `No updated asset files to upload`
and `✨ Success`, redeploys the previous build, and exits 0 — a deploy that
looks exactly like a correct one and changed nothing. It happened on
2026-10-08: the merge was right, the text was right in git, and the live Ayuda
kept describing the old screen while the log said success. `out/index.html` was
five days old.

**Y `wrangler deploy` no basta: `main` hay que EMPUJARLO.** Medido el 2026-10-09. `npx wrangler deploy` subió 74 archivos y dijo
`✨ Success`; la URL del worker
(`sevenz-web.sevenz-mvp.workers.dev`) enseñaba lo nuevo al instante. **`sevenz.site`
siguió enseñando lo viejo durante más de dos minutos**, incluso pidiéndolo con un
`?cb=<timestamp>` que debería romper cualquier caché. Al empujar `main` —que
estaba 6 commits por detrás, porque el merge se había hecho solo en local— el
dominio se actualizó en menos de un minuto.

**CONFIRMADO EL 2026-10-16**, corriendo la prueba barata que este mismo
apartado proponía. Ya no es una hipótesis con una sola observación:

| Momento | `sevenz-web.sevenz-mvp.workers.dev` | `sevenz.site` |
|---|---|---|
| Tras `npx wrangler deploy` | frase **nueva** | frase **vieja** |
| +0s, +15s, +30s tras `git push origin main` | — | frase **vieja** |
| **+45s** tras el push | — | frase **nueva** |

Las peticiones iban con `Cache-Control: no-store` y un `?cb=<timestamp>`
distinto cada vez, así que **la caché queda descartada**: el dominio no
cambió en todo el rato que medió entre el despliegue y el push, y cambió
dentro de los 45 segundos siguientes al push. O sea que `sevenz.site` lo
sirve una compilación de Cloudflare conectada a la rama `main`, y el
`wrangler deploy` de la línea de comandos publica en el worker.

**Consecuencia práctica, y es la que importa**: `wrangler deploy` NO publica
el dominio. Los tres pasos son obligatorios y el que de verdad lo cambia es el
tercero. Seguir esta regla a medias —construir y desplegar— deja el sitio sin
cambiar con el log diciendo que todo fue bien.

Así que el orden completo es **`npm run build` → `npx wrangler deploy` →
`git push origin main`**, y la comprobación en vivo va después de las tres.

### Y `dev` se sube DESPUÉS de que `sevenz.site` publique, nunca a la vez

Pedido por el dueño el 2026-11-03, tras un lanzamiento que se quedó a medias.

**Qué sirve el dominio, medido ese día**: el worker **`sevenz-site`** (no
`sevenz-web`, que es el de `wrangler deploy`), que Cloudflare compila desde git.
Cada push compila: el de `main` se **despliega** en el dominio y el de `dev`
solo sube una versión de vista previa (alias `dev`). Se ve con
`npx wrangler versions list --name sevenz-site`: las de `main` salen sin alias,
las de `dev` con `"workers/alias":"dev"`.

**Qué pasó**: el back-merge (paso 4 del despliegue) subió `dev` en el MISMO
comando que `main`, con segundos de diferencia, y Cloudflare solo compiló
`dev`. La compilación de `main` no llegó a existir: el dominio siguió sirviendo
la versión anterior más de doce minutos mientras el worker de `wrangler`
enseñaba la nueva. Nada daba error.

**La regla**: push de `main` → esperar a que `sevenz.site` enseñe la frase nueva
(suelen ser unos 9 minutos) → solo entonces el back-merge y el push de `dev`.

**Si vuelve a pasar**, el arreglo es un commit vacío en `main`
(`git commit --allow-empty`) y su push, que dispara la compilación otra vez sin
cambiar código; luego se espera al dominio y después se sube `dev`. Antes de
eso, `wrangler versions list --name sevenz-site` dice si la compilación de
`main` existe: si la última versión sin alias es anterior al push, no existe.

**And the live page is what gets checked, not the log.** Fetch it with
`cache: 'no-store'` and assert on both sides: the new sentence present AND the
old one absent. A normal page load can show a cached copy and send you looking
for a deploy problem that is not there — which also happened the same day,
one minute after the real one.

## Explain bugs in two languages: dev and plain

Whenever explaining a bug, a fix, or a technical finding — by default,
not only when asked — give both:

1. **Dev explanation**: precise, references the actual code/state/logic
   and the exact condition that triggers it.
2. **Plain-language explanation**: no jargon, told as a real, concrete
   scenario with a name — something a non-technical shop owner could
   follow without reading code.

Reason: whoever's reading the report might not be a programmer, and even
when they are, a concrete story makes real-world severity legible faster
than a code trace does.

Real example (the `openForPayment()` currency bug, 2026-08-28):

- **Dev**: `openForPayment()` only corrected `currency` toward `"EUR"`
  (`if (currentDebtUsd <= 0 && currentDebtEur > 0) setCurrency("EUR")`),
  never back toward `"USD"`. If `currency` was already `"EUR"` from a
  prior interaction while `currentDebtUsd > 0` and `currentDebtEur <= 0`,
  `type` got set to `"payment"` but the existing
  `type === "payment" && !canPay` guard (computed against the stale
  `"EUR"` selection) immediately reverted it to `"charge"` before paint.
- **Plain**: imagine a Venezuelan owner who was just looking at a
  different client's account in euros. They open Pedro's page — Pedro
  owes $50 in dollars, nothing in euros — and tap "Agregar abono" to log
  that Pedro just paid. Because the app still remembered "euros" from
  moments ago, it quietly flips the screen back to "register a new
  charge" instead, with zero explanation. The owner tapped a button that
  said "record a payment" and landed on "add a debt" instead.

## Toda pregunta al dueño lleva un caso con nombre, sin jerga

**Regla del dueño, 2026-12-03**, a la tercera vez que lo pidió en la misma sesión:
*«dame contexto de tu pregunta, no logro ubicarme respecto a cuáles opciones te
refieres»*, *«Dame contexto para entenderte mejor con caso de uso y lenguaje no dev»* y
*«Explícame mejor… con caso y lenguaje no dev»*. A la tercera: *«Sí anótalo en la regla»*.

**La regla**: cada pregunta de producto que se le hace al dueño (por escrito o en un
diálogo de opciones) se entiende sola y lleva:

1. **Un caso concreto con nombre y cifras**: «María aparta unos zapatos de $60 y abona
   $20», no «un apartado con abono parcial».
2. **Cada opción contada como lo que vería el tendero o el cliente en pantalla**, no
   como lo que cambia en el código. Ni nombres de columnas, ni funciones, ni «frame 1b»
   sin decir qué pantalla es.
3. **El peor escenario de cada opción**, en el mismo caso, cuando lo hay.
4. **La recomendación**, marcada como tal.

**Por qué merece regla propia.** Es la hermana de «Explain bugs in two languages», que
cubre los fallos y no las preguntas. Un diálogo de opciones se lee sin el resto de la
conversación delante, así que una opción con jerga obliga al dueño a reconstruir de qué
se habla, y una respuesta dada sin entender la pregunta acaba en código como si fuera
una decisión.

## En el apartado, todo monto va con su porcentaje

**Regla del dueño, 2026-12-03**: *«en todas las interfaces del sistema de apartado/plan
separe, deben mostrarse siempre monto y porcentaje en los abonos del sistema de
apartado»*, y su alcance, ese mismo día: *«Retención y abono»*.

**La regla**: en cualquier pantalla, comprobante o mensaje del apartado, de las dos caras
(dueño y cliente), **la retención y cada abono** se escriben con su monto y su porcentaje
del total de su moneda:

- Retención: «Retienes $6,00 (10 %)».
- Abono: «Abonó $20,00 · 33 % del total».
- Lo mismo para «Abonado» y lo que falta.

**El porcentaje sale de una sola función en `lib/`**, igual en las dos caras. Nunca se
calcula a mano en una pantalla. El monto es el guardado, y en bolívares el tecleado (la
regla «SIEMPRE MANDA EL MONTO QUE TECLEÓ EL TENDERO»).

**La base es el total de esa moneda en el apartado**, no lo abonado: es la decisión B del
2026-12-03 para la retención (`CT-187`), y el abono usa la misma base para que los dos
porcentajes se lean en la misma escala.

**Por qué merece regla propia.** Un tendero y su cliente pueden hablar del mismo dinero
en las dos unidades («ya llevas un tercio», «te quedo con 6 dólares»). Si una pantalla
enseña solo una, la conversación se hace con la calculadora, delante del cliente.

## SIEMPRE MANDA EL MONTO QUE TECLEÓ EL TENDERO

**Regla crítica, pedida por el dueño el 2026-10-24 después de ver Bs. 100.001,87
donde él había escrito Bs. 100.000**: *«siempre deben mandar los montos
tecleados en toda la app»*. Sus palabras sobre el fallo: *«Eso es crítico y
escandalosamente mal»*.

**La cifra que el tendero escribió se guarda tal cual y se vuelve a enseñar tal
cual. Nunca se recalcula.** Si hace falta la misma cantidad en otra moneda, esa
conversión va DEBAJO y en pequeño, nunca en lugar de la suya.

### Por qué una reconversión no devuelve lo mismo

No es un fallo de redondeo que se pueda apretar: es aritmética.

```
Bs. 100.000 ÷ 886,2271 = $112,8381…   → el libro guarda céntimos → $112,84
$112,84 × 886,2271      = Bs. 100.001,87
```

Los 0,0019 $ que el redondeo añade valen 1,87 Bs. **Da igual cuántos decimales
se guarden**: mientras el libro tenga una precisión finita, la vuelta cae en
otro sitio. Por eso la única forma de que la pantalla repita la cifra del
tendero es **guardarla**, no recalcularla.

### Lo que costó, medido en dev el 2026-10-24

- Un reparto de **Bs. 200.000** entre dos libros guardaba 100.004,00 +
  100.001,87 = **Bs. 200.005,87**. Casi seis bolívares salidos de la nada.
- De **13** abonos tecleados en bolívares, **7 enseñaban una cifra distinta**
  en la fila del historial y en la tarjeta dentro del fiado. El peor, Bs. 3,48.
- **Nada de esto rompe nada.** No hay error, no hay rojo, el saldo del fiado es
  correcto. Lo único que pasa es que la app le enseña al tendero —y al cliente,
  con el teléfono en la mano— una cifra que nadie escribió.

### Qué hay que hacer, en concreto

1. **Guardar lo tecleado junto a lo convertido.** `movements.entry_currency` y
   `entry_amount` existen para eso. Un reparto necesita además la cifra POR
   LÍNEA: `aManoBs` en `lib/abonos/borrador.ts` es el precedente.
2. **Cuando un billete se reparte, las partes SUMAN el billete.** Se reparten
   proporcionalmente y **la última absorbe el resto**. Nunca se convierte cada
   parte por su cuenta: las conversiones no suman.
3. **Una parada dura donde se guarda**, no solo en la pantalla. En
   `registrarAbonoRepartido` hay una: si las partes no suman lo tecleado, se
   rechaza. Un descuadre de céntimos en dinero de gente no puede volver a pasar
   en silencio durante un día entero.
4. **Y la trampa que esto ya pisó**: cuando dos pantallas escriben el mismo
   borrador, la que no es dueña de un campo **tiene que arrastrarlo**. La
   pantalla del reparto guarda el borrador entero en cada render y borraba el
   `aManoBs` que la del monto acababa de escribir. La cifra se guardaba bien y
   se perdía un instante después.

### La auditoría se hace por TABLA, no por pantalla

El 2026-10-24, el mismo día que se escribió esta regla, se auditó la app
«entera» recorriendo pantallas: el reparto, las filas del historial, la venta
de contado. Se arreglaron las tres. Y el dueño encontró una cuarta a la media
hora —el abono del momento de la compra, que salía como Bs. 1.003,02 por unos
Bs. 1.000 tecleados—, porque **no era ninguna de las pantallas de la lista**:
ese pago no vive en `movements` sino en `sale_payments`, y se dibuja como la
primera fila de «Abonos relacionados» dentro de la ficha de un fiado.

**Una lista de pantallas nunca está completa**: la misma cifra se enseña en
sitios que no se parecen entre sí. Una lista de columnas sí lo está.

Son dos, y buscar sus lectores es un `grep`:

- `movements.entry_amount`
- `sale_payments.entry_amount`

Y el patrón que delata a un lector que no las usa es `amount * tasa` o
`* exchange_rate_used` / `* rate_used` junto a un `formatBs`. **Esa búsqueda
es la auditoría**; recorrer pantallas de memoria no lo es.

### Dónde aplica, que es en todas partes

Abonos, ventas, fiados, el comprobante PNG, el mensaje de WhatsApp, el enlace
del cliente. **Si una pantalla enseña un importe, la pregunta es siempre la
misma: ¿esto es lo que alguien escribió, o lo que yo calculé a partir de lo que
escribió?** Si es lo segundo y existe lo primero, está mal.

## Un tendero recibe dos mensajes a la semana

**Regla del dueño, 2026-11-06**: *«un mismo tendero solo recibe dos mensajes a la semana,
un tercer mensaje en casos extraordinario»*. Su razón: *«mi temor es que seamos muy
invasivos y caigamos en spam y terminen bloqueándonos o nos convirtamos en invisibles por
tanto mensaje»*.

**La regla, entera:**

1. **Dos citas fijas, y nada más.** Lunes, el resumen. Jueves, lo que requiere atención.
   Una plantilla por cita, y el código elige cuál según el estado de la cuenta.
2. **El tercero es extraordinario, no un cupo mensual.** Solo sale si la cuenta puede
   perder algo por no saberlo. Hoy son dos: `prueba_por_vencer`, y `cierre_mensual` cuando
   ningún jueves antes del día 15 salió callado. El segundo lo declaró el dueño el 2026-11-16
   (*«Sale como tercer mensaje»*), para que el cierre no le quite al dueño su aviso de cobros.
   Antes de declarar otro se le pregunta al dueño.
3. **Lo que no es extraordinario ocupa una cita o espera.** `cierre_mensual` toma un jueves
   que iba a salir callado, y `primera_semana` sustituye a su lunes.
4. **El tope se cuenta por TELÉFONO, no por negocio.** Nada impide que dos negocios
   compartan número, y entonces recibiría el doble.
5. **El jueves nunca se calla si hay deudores.** Sale siempre que haya un plazo vencido o por
   vencer. Decisión del dueño el 2026-11-06, al ver que callarlo dejaba a un negocio pequeño
   sin saber quién le debe: *«puede ser quebrar por no saber quien te debe»*. Solo productos
   y pedidos esperan a que haya novedad.
6. **Toda plantilla nueva dice en su ficha qué cita ocupa.** Si no ocupa ninguna, hay que
   justificar por qué es extraordinaria.

**Dos es el tope, no la meta.** Una cuenta sin ventas ni por cobrar recibe uno o ninguno. Si
ya cargó clientes o productos, recibe `negocio_estado` el lunes, máximo tres semanas seguidas.

**No cuentan para el tope**: el código de acceso, el aviso de aparato nuevo y el de cambio
de número o correo. Los pide el propio dueño o protegen su cuenta, y no pueden esperar.

### La excepción: el chat de ventas por WhatsApp

**Regla del dueño, 2026-12-28**: *«Escribe la regla de los dos mensajes en claude a excepción
del chat»*. El chat de ventas (`MS-58`, `../docs/WHATSAPP-CHAT-VENTAS-PLAN.md`) **no cuenta para
el tope de dos**, ni sus mensajes ocupan el lunes o el jueves.

**Lo que queda fuera del tope: las respuestas del chat a lo que el dueño o su vendedor le
escriben, y el saludo de las 8:00 de la mañana. Nada más.** Las respuestas las pide quien las
recibe, y salen dentro de la ventana de 24 horas que abre su mensaje, sin plantilla.

**El saludo de las 8:00 (`sales_day_start`) sale todos los días, y es la única cosa que el chat
manda por su cuenta.** Decisión del dueño del 2026-12-28, en dos frases: *«el primer mensaje del día
sí debe ir para registrar ventas a través del botón "Registrar venta", ese permiso lo sigue dando el
usuario al aceptar los términos y condiciones al registrarse»*, y, con el peor escenario delante,
*«Sí, con el botón»*. Siete mensajes a la semana fuera del tope de dos: lo decidió él sabiéndolo.
Tres condiciones que no se negocian sin preguntarle:

1. **Lleva el botón «Detener recordatorio»** (D61, texto del dueño: *«"Detener promociones" no es
   el cta indicado»*), un botón de respuesta propio, no el de Meta. No hay interruptor en Mi negocio
   (D55), así que ese botón es la única salida que no pasa por bloquear el número.
   **Y solo sale como Utility** (D63, *«sino es utility no se usa»*): si Meta la aprueba o la pasa a
   Marketing, el envío no sale, y el aviso es para Sevenz, no para el tendero.
2. **El toque se guarda y se respeta antes de cada envío.** Meta no lo bloquea sola: llega por el
   webhook de Kapso y la app tiene que dejar de mandarlo. Un saludo a quien lo detuvo es justo lo
   que acaba en un reporte.
3. **Ni el cierre parcial ni el cierre del día salen.** Los quitó él esa misma mañana (*«Vamos con tu
   recomendación de solo contestar, la aplicación ya envía notificación push con el cierre del
   día»*) y siguen fuera.

**Por qué importa tanto, para que nadie lo amplíe sin saberlo.** El chat sale del número de los
dueños, `+1 202 915 8501` (D52 del plan), porque sin la verificación del negocio Kapso no deja
añadir un tercero. Es el mismo número que lleva `login_code` y el aviso de aparato nuevo. Si los
dueños se hartan y lo reportan, Meta le baja la calidad al número para todos. Desde el 2026-12-28
los códigos y los avisos de seguridad salen también por correo, así que nadie se queda sin entrar,
pero el número sigue siendo de todos.

**Volver a mandar los cierres, o cualquier otro mensaje del chat, exige un número propio o una
decisión nueva del dueño.** Sus fichas están en espera en `../docs/WHATSAPP-PLANTILLAS.md`.

**No es un cupo nuevo para otras plantillas.** Una plantilla que no sea de este chat sigue la
regla de arriba entera, aunque hable de ventas. Ampliar la excepción a otra se le pregunta al
dueño antes.

### Cada cambio en Reportes se evalúa contra las plantillas

**Regla del dueño, 2026-11-06**: el botón de cada plantilla lleva a la sección de Reportes que
respalda su cifra, y *«cada cambio en la sección reporte debe evaluar como impactará las
plantillas y si se debe crear nueva plantilla»*.

Antes de renombrar, mover o quitar una sección, o de cambiar qué cuenta una cifra, se abre
`lib/whatsapp/destinos.ts` y se contestan dos preguntas **por escrito, en el reporte**:

1. **¿El botón sigue llegando?** Una dirección aprobada por Meta no se edita. Si la sección
   cambia, hace falta plantilla nueva y su espera, y eso se presupuesta antes de tocar nada.
2. **¿La cifra del mensaje sigue siendo la de la pantalla?** Si el mensaje dice 10 y Reportes
   dice 4, se lee como un error de la app, aunque las dos estén bien calculadas.

`qa:destinos-plantillas` falla si un destino deja de existir. La segunda pregunta no la vigila
ninguna máquina.

**Por qué merece regla propia.** Cada mensaje nuevo se justifica solo y el total no lo
mira nadie. Una calificación baja afecta al número entero, así que el que bloquea por
fastidio no se pierde a sí mismo: daña el canal de los que sí lo aprecian.

## Toda notificación push se ve con la app cerrada

**Regla del dueño, 2026-12-18**: *«Todas las notificaciones push deben verse con el app
cerrada, debe ser una regla de las notificaciones»*.

**La regla**: cualquier aviso al teléfono, los de hoy y los que vengan, llega y se muestra con
la app cerrada y el teléfono en reposo. Un aviso que solo se ve al abrir la app no avisa de nada.

1. **Sale por `sendPushToOwner`** (`lib/push/send.ts`), la única puerta, que manda todos con
   urgencia `high`. Ningún tipo de aviso baja a `normal`: Android retiene esos mientras el
   teléfono está en reposo.
2. **Se prueba en un teléfono real con la app cerrada y la pantalla apagada un buen rato**, no
   recién usado. Con el teléfono despierto llegan los dos tipos, y esa prueba no dice nada.
3. **`push_sends` con `sent` no es prueba de que se vio**: quiere decir que Google o Apple lo
   aceptaron, no que el teléfono lo mostró.

`qa:push-urgencia` falla si un aviso sale con otra urgencia o si alguien envía por otra puerta.

**Qué pasó.** El resumen de la mañana y los cierres salían con urgencia `normal` y los pedidos
con `high`. Google aceptó los de las 5:00 p. m. y las 7:00 a. m. en el minuto exacto, las suites
pasaban enteras, y el dueño solo los vio al abrir la app. Salió así en la `v0.20.0`.

## UN DESCUENTO VA CON SU PRODUCTO: LO QUE NO LO TENÍA VA A SU PRECIO

**Regla del dueño, 2026-11-28**, al decidir cómo queda una promoción cuando un pedido se
registra como venta: *«Si un producto tiene descuento se registra con descuento, sino tiene
descuento se registra al precio que tiene. Es una nueva regla importante a agregar para
descuentos»*.

**La regla**: cuando lo que el cliente pidió con un descuento llega a la venta, cada producto
conserva el descuento que tenía, y lo que no lo tenía va a su precio. Lo que el tendero
**agrega** al registrar (un producto nuevo o unidades de más) va a su precio de hoy. Nunca se
reparte un descuento sobre lo que no lo llevaba, ni se le quita a lo que sí.

**«Su precio de hoy» lleva la promoción si sigue activa y el producto pertenece a ella.** Lo
dejó claro el dueño el 2026-11-28, al preguntarle si el arroz que se sube de 2 a 3 al registrar
un pedido va rebajado con la promoción todavía activa: *«¿Según las reglas de descuentos y como
se aplican a los productos que ya te he dicho qué debería suceder?»*. El descuento es del
producto, no del pedido: la venta directa ya cobra la promoción a todo producto que pertenezca
a una, así que lo agregado también. Con la promoción terminada, «hoy» ya no lleva rebaja, y
queda «2 rebajados y 1 normal».

**Ya funciona así en las promociones** (`CT-184`), y son los dos precedentes:

- Un pedido que se registra cuando la promoción ya terminó guarda los precios del pedido
  (*«Los del pedido»*, 2026-11-27).
- Si el tendero sube de 2 a 3 un producto rebajado, son **2 rebajados y 1 normal**
  (decisión del 2026-11-27): las 2 que pidió el cliente con descuento lo llevan, la de más
  va a su precio. La regla vive en `importeDeLaLinea` (`lib/orders/bloques-de-moneda.ts`) y en
  `registrarVenta`, y la pantalla y la venta la aplican con la misma función.

**Vale para todo descuento que venga después**, empezando por el código de descuento, que
salió de este lanzamiento y se retoma más adelante (sus decisiones están en
`lib/promotions/rules.ts`). Antes de decidir cómo un descuento nuevo trata lo agregado al
registrar, se aplica esta regla; si no alcanza, se le pregunta al dueño.

**Por qué merece regla propia.** Un descuento mal repartido no da error: la venta suma, el
saldo cuadra y el cliente paga una cifra creíble. Solo que no es la que se le prometió, o el
tendero regala lo que no quería regalar, y eso solo se ve comparando el pedido con la venta
línea por línea.

### Todo descuento se ve: el precio de siempre tachado y el porcentaje

**Regla del dueño, 2026-11-28**, al registrar un pedido con promoción y no ver nada que
dijera que llevaba descuento: *«todo descuento debe verse tachado en todas las interfaces
incluyendo el porcentaje de descuento»*.

**La regla**: donde un producto sale con descuento, sale con **las tres cosas**: el precio
rebajado, el de siempre tachado y el chip del porcentaje («−30%»). En **todas** las
interfaces, de las dos caras: el catálogo, el carrito, el pedido, su registro, la venta
directa, la venta registrada, la ficha de la transacción, el enlace de saldo del cliente, el
comprobante que se comparte y el texto que se manda por WhatsApp desde el teléfono del
dueño. Un precio rebajado sin el tachado y sin el porcentaje no cuenta como hecho.

- **El dibujo es uno**: `PromoChip` y `PromoPrice` (`components/public/promo-price.tsx`). Una
  pantalla nueva los importa; no copia sus clases (la regla «Un valor visual que sale en más
  de una pantalla NACE en un componente»).
- **La cifra de antes se guarda, no se recalcula.** Una venta o un pedido viejo enseña el
  precio de lista y el % que tenía ese día (regla «UNA CIFRA DEL PASADO NO SE CALCULA CON
  DATOS DE HOY»), nunca el de la ficha de hoy.
- **Lo que no entra**: los mensajes con plantilla de WhatsApp (los que manda Sevenz), si para
  decirlo hiciera falta una plantilla nueva. Decisión del dueño ese día: *«Si para whatsApp se
  necesita nueva plantilla entonces no lo incluyas en los mensajes de whatsapp»*.

**Por qué merece regla propia.** Un descuento que no se ve es un descuento que nadie sabe
que recibió: el cliente no sabe que pagó menos y el tendero no ve, al registrar, por qué la
cifra no es la de la ficha. Y se pierde pantalla a pantalla, porque cada una dibuja el precio
a su manera.

## UNA CIFRA DEL PASADO NO SE CALCULA CON DATOS DE HOY

**Pedido por el dueño el 2026-11-06**, después de ver el caso del costo: *«guardemos el
costo al día de la venta, ajústalo también en reportes»*, y *«que no vuelva a ocurrir el
error en ningún otro lado donde necesitemos el cálculo»*.

**La regla, entera**: lo que ya pasó se calcula con lo que valía cuando pasó. Si una
cifra habla de una venta, un abono o un periodo cerrado, cada dato que entra en la
cuenta tiene que estar **guardado en esa transacción**. Nunca se lee de una ficha que el
tendero puede editar mañana, ni de la tasa de hoy.

### Por qué merece regla propia

La venta guardaba el precio y no el costo, así que Reportes restaba el costo de HOY.
Marta compra harina a $1, vende 100 a $2 y gana $100. El día 30 actualiza el costo a
$1,50 y su mes pasa a decir $50, igual que todos los anteriores. **Nada falla y nada se
pone en rojo**: sale una cifra creíble y falsa, y cambia sola con cada edición.

### La pregunta que decide, antes de escribir el cálculo

**¿Esta cifra habla de algo que ya pasó, o de lo que hay hoy?**

| Cifra | Habla de | Con qué se calcula |
|---|---|---|
| Ganancia de un periodo | Lo que ya pasó | `sale_lines.unit_cost`, congelado |
| Margen real de un proveedor | Lo que ya pasó | Igual |
| Capital en mercancía, por agotarse | Lo que hay hoy | `products.cost`, y está bien |
| Precio sugerido, margen de la ficha | Lo que hay hoy | `products.cost`, y está bien |
| Por cobrar, saldo en bolívares «hoy» | Lo que hay hoy | Tasa de hoy, y el rótulo lo dice |

Si la respuesta es «lo que hay hoy», leer el valor actual es lo correcto, y **el rótulo
tiene que decirlo**. El problema nunca fue usar datos de hoy, sino usarlos sin decirlo
para hablar del pasado.

### Qué hay que hacer

1. **Se guarda al ocurrir, en el servidor.** Nunca se toma del navegador.
2. **Se guarda lo que hace falta para no volver a calcular.** Por eso `unit_cost` va ya
   en la moneda de la línea y con la tasa de esa venta: un costo crudo se seguiría
   convirtiendo con la tasa de hoy, y el pasado se seguiría moviendo.
3. **Vacío no es cero.** `null` quiere decir «no se pudo congelar», y se usa el valor
   actual o se dibuja «—». Un cero inventa una ganancia igual al precio entero.
4. **No se rellena el pasado con datos de hoy.** Nadie sabe qué costaba un producto ese
   día, y escribirlo presentaría una suposición como un registro.
5. **Una sola puerta para cada lado.** Se escribe con `costoParaCongelar` y se lee con
   `cuentasPorProducto`, los dos en `lib/reports/ganancia.ts`. `LineaVendida.unitCost` es
   obligatorio, así que una pantalla nueva que olvide leerlo **no compila**.
6. **Si falla la lectura del dato, la venta sigue.** Una cifra de reporte no vale perder
   una venta con el cliente delante.

### La auditoría se hace por dato, no por pantalla

Es la misma lección que la de los montos tecleados. Antes de dar por bueno un cálculo
sobre el pasado, se busca por lo que puede cambiar:

- `products.cost`, `cost_currency`, los precios y márgenes de la ficha.
- La tasa: `rates`, `effectiveRate`, `tasa` junto a un importe de algo ya registrado.
- Cualquier atributo editable de un producto o cliente que agrupe cifras viejas.

Lo que ya se guarda en la transacción, y no hay que volver a buscar: nombre, precio,
moneda, costo y proveedor en `sale_lines`; lo tecleado y su tasa en `sale_payments` y `movements`.

### «hoy» se escribe de una sola forma

**Decisión del dueño, 2026-11-06**: un mismo estándar para toda la app.

| Qué es la cifra | Cómo se escribe | Con qué |
|---|---|---|
| Equivalencia calculada con la tasa de hoy | `Bs. 1.234,56 hoy` | `formatBsHoy`, o `conHoy` si la cifra ya viene escrita |
| Lo que alguien tecleó, o un monto sellado | `Bs. 1.000,00`, sin nada | `formatBs` |
| Bolívares del momento de un pago | `Bs. 1.234,56 al día del pago` | `alDiaDelPago`. Dice que esa cifra ya no se mueve |
| Un saldo oculto | `•••••• hoy` | `conHoy` |

**Siempre en minúscula y después de la cifra.** La palabra significa «calculado con la tasa
de hoy, así que mañana se lee distinto». Por eso un monto tecleado nunca la lleva: diría que
va a cambiar, y es lo único que no cambia.

**Se escribe con la función, nunca a mano, y vale igual para las dos.** Eran 25 sitios
tecleados uno por uno: así fue como la hoja de productos de Reportes enseñó el total de un
periodo sin «hoy», y como una misma pantalla decía «al día del pago» y «al día de pago».
`qa:bs-hoy` falla si alguien vuelve a escribirlas a mano, o si calcula bolívares con la tasa
sin la palabra.

**La vista del cliente lleva el mismo estándar**, decisión del dueño el 2026-11-06: el carrito y
el detalle de producto dicen «hoy». **Y los frames de Figma no son la referencia para esta
palabra**: el archivo la escribía de tres formas («Bs. … hoy», «Bs. … Hoy», «Hoy: Bs. …») y el
formulario de producto copió la tercera. Un frame que la escriba distinto se corrige al frame. Queda fuera la imagen del comprobante del pedido: es una
foto que se comparte y se lee días después, y ahí «hoy» sería falso. El detalle de diseño está en `DESIGN-SYSTEM.md`.

### Lo que sigue sin congelarse, dicho para que nadie lo redescubra

Medido el 2026-11-06:

- **Un margen que cruza dos monedas** se pesa con la tasa de hoy, porque un porcentaje
  necesita una unidad común. Mueve poco, pero se mueve.
- **Las ventas anteriores a las migraciones `194` y `195`** usan el costo y el proveedor
  actuales.
- **Un costo mal escrito y vendido** se queda mal en esa línea, y es a propósito: el
  2026-11-06 se construyó una corrección línea por línea y el dueño la quitó ese mismo
  día, *«la quitamos, cierra CT-168 como decidido no hacer»*. Solo afecta a Reportes.
  Antes de proponerla otra vez, lee `supabase/197_remove_sale_line_cost_correction.sql`.

**`qa:costo-congelado` vigila esto**: que la ganancia no se mueva al cambiar un costo, y
que toda escritura de `sale_lines` guarde su costo. Es parada dura si el diff toca la
venta o Reportes.

**Es la hermana de «SIEMPRE MANDA EL MONTO QUE TECLEÓ EL TENDERO».** Aquella protege lo
que alguien escribió; esta, lo que valía cuando lo escribió.

## Toda plantilla de WhatsApp tiene su ficha en la carpeta de Drive

**Regla del dueño, 2026-11-06**: *«todos los templates deben subirse a esa carpeta»*, con un
documento para las que ya existen y otro por cada familia nueva, *«para subirlo en el ticket»*.

**La carpeta**: `Liberaciones / Plantillas de WhatsApp` en el Drive de Sevenz. Los documentos
vigentes son `Plantillas-de-WhatsApp-existentes-v3.pdf` y
`Plantillas-de-WhatsApp-familia-del-negocio-v3.pdf`; el guion que los genera es
`scripts/ayuda/raw/plantillas-pdf.py`, con el mismo estilo que los documentos de liberación.

**Cada plantilla lleva, escrito en el documento**, en este orden y sin saltarse ninguno:

1. El problema que resuelve.
2. La fecha en que se implementó: aprobación de Meta y primer envío.
3. El usuario al que va dirigido: dueño del negocio, cliente del negocio o dueño de Sevenz.
4. Cuándo se dispara.
5. Las condiciones para que se dispare, incluidos los topes y los interruptores.
6. La liberación en la que salió.

Y además su categoría y estado en Meta, el texto tal como se aprobó, el pie, el botón con su
dirección, y las variables con sus ejemplos.

**Y cada una cierra con su sección «Copy paste para Kapso»**, pedida por el dueño el 2026-11-06:
nombre, categoría, idioma, formato de parámetros, encabezado, cuerpo, pie, botón y ejemplos, campo
por campo y sin nada que interpretar. El dueño crea las plantillas él mismo, y un dato que tenga
que deducir es un dato que se envía mal a Meta, donde una plantilla aprobada ya no se edita.

**Cuándo se actualiza**: al aprobar Meta una plantilla, al cambiar su disparo o sus
condiciones, al retirarla, y en cada liberación que la toque. Se genera una versión nueva del
PDF, nunca se edita el anterior, y el enlace va en `../docs/LIBERACIONES.md` dentro de su
liberación y en `../docs/WHATSAPP-PLANTILLAS.md`, que sigue siendo la fuente de verdad técnica.

**Por qué merece regla propia.** Lo aprobado vivía repartido entre Kapso, el código y un
documento técnico largo. Nadie podía leer en un sitio, por cada plantilla, a quién le llega y
bajo qué condiciones, y es justo lo que un ticket de liberación tiene que enseñar.

## Las plantillas van con viñetas `•` y punto final

**Regla del dueño, 2026-11-06**, al ver los borradores en Kapso: *«siempre pongas viñetas con
bullets en tus templates»*, y *«debe haber punto y aparte en cada salto de línea en las viñetas»*.

- **Cada línea después del saludo lleva `• `**, el punto como carácter, seguido de un espacio.
- **Nunca `* ` ni `- `.** WhatsApp puede convertirlos en lista, pero depende de la versión de
  cada teléfono, y la vista previa de Kapso enseñó el asterisco tal cual. Una plantilla aprobada
  no se edita, así que no se apuesta a cómo lo dibuje cada aparato.
- **Cada viñeta termina en punto**, también la que acaba en una variable:
  `• Por cobrar: {{amount_due}}.`

```
Hola {{owner_name}}, este es el resumen de tu negocio en Sevenz.

• Por cobrar: {{amount_due}}.
• Plazos vencidos: {{overdue_summary}}.
• Toca el botón para ver el detalle.
```

*(El ejemplo terminaba en `{{overdue_summary}}.` hasta el 2026-12-06, y eso es justo lo que Meta
rechaza: ver la regla siguiente.)*

## El cuerpo de una plantilla no empieza ni termina en una variable

**Regla del dueño, 2026-12-06**, cuando Meta rechazó `layaway_created`: *«Meta rechazó
layaway_created porque no admite mensajes que terminen en variables, corrígelo en las reglas
para que no se repita el rechazo»*.

**La regla**: la primera y la última línea del cuerpo son texto fijo. La última viñeta no lleva
ninguna variable.

- **El punto final no salva una variable.** `layaway_created` terminaba en
  `• Si cancelas: {{cancellation_terms}}.`, con su punto, y Meta la rechazó igual.
- **Tampoco se empieza con una.** `{{client_name}}, tu cuota…` se rechaza por lo mismo. Por eso
  todas abren con «Hola {{client_name}}».
- **El cierre fijo tiene que decir algo útil**: qué hacer con el mensaje («Conserva este mensaje
  como comprobante.») o qué hacer después («Pasa por el negocio a retirarlo.»). Una frase de
  relleno solo para tapar la variable alarga el mensaje sin ayudar al cliente.
- **Sigue con su viñeta y su punto**, como todas las líneas después del saludo (regla de arriba).

**Se comprueba antes de pasarle la plantilla al dueño**, junto con las viñetas y el nombre en
inglés: se lee la última línea del cuerpo y no puede tener `{{`.

**Que una vieja pasara no es un argumento.** `cartera_summary_v2` se aprobó en octubre de 2026
terminando en `{{overdue_clients}}`. Meta no aplica este control siempre igual, o lo endureció
después; de cualquier forma, una plantilla nueva no apuesta a pasar.

**Por qué merece regla propia.** Las dos de la misma familia que terminaban en texto fijo
(`layaway_ready_for_pickup` y `layaway_installment_due`) se aprobaron el mismo día. La que
terminaba en variable se rechazó, y cada rechazo es otra ronda de espera con Meta.

## Las plantillas se nombran en inglés

**Regla del dueño, 2026-11-06, y era la segunda vez.** El 2026-10-09 renombró él mismo las
primeras: *«Cambié los nombres de los templates a inglés»*. El 2026-11-06 encontró diez borradores
con nombre en español: *«siempre deben ser los títulos en inglés»*.

- **El nombre y sus variables van en inglés**, en `snake_case`: `trial_ending_soon`, no
  `prueba_por_vencer`. El texto del mensaje sigue en español, porque lo lee el tendero.
- **Se comprueba antes de pasarle la plantilla al dueño**: en su ficha, en el documento y en
  `lib/whatsapp/destinos.ts`. Después ya hay un borrador creado con ese nombre.
- **Lo que ya está en Meta no se renombra solo por esto.** El nombre de una plantilla enviada no
  se edita ni se reutiliza. Las diez de la familia del negocio, creadas en español el 2026-11-06,
  se quedan así por decisión del dueño ese día: *«Lo que ya está en español en draft así se queda»*.

**Por qué merece regla propia.** Es la regla de los valores guardados de «Code is written in
English», y aquí sale más cara: el nombre queda en Meta, en `whatsapp_sends` y en Kapso, así que
equivocarse se corrige con una plantilla nueva y su espera de aprobación.

## Las plantillas dicen cada cifra por moneda

**Regla del dueño, 2026-11-06**, al leer `Plazos vencidos: 4 clientes, por $120,00 y €30,00`:
*«los 4 clientes son de una misma moneda o están repartidos entre ambas? debería mencionar la
cantidad de clientes separado por moneda»*.

**La regla**: en una plantilla, cada cantidad va pegada a su moneda. Nunca un conteo total al
lado de dos importes.

| Mal | Bien |
|---|---|
| `4 clientes, por $120,00 y €30,00` | `3 clientes por $120,00 y 1 cliente por €30,00` |
| `8, por $340,00 y €50,00` | `5 ventas por $340,00 y 3 ventas por €50,00` |

- **Una moneda en cero no se escribe.** Con un solo libro queda `3 clientes por $120,00`.
- **Quien debe en dos monedas cuenta en las dos**, porque son dos deudas. Las cantidades pueden
  sumar más que los clientes reales, y eso es correcto: no se suman nunca, igual que los libros.
- **Singular y plural van bien escritos**: `1 cliente`, `3 clientes`.
- **Una venta en dos monedas cuenta en las dos**, por la misma razón.

**Por qué merece regla propia.** Es la regla de toda la app, dólares y euros son dos libros, y en
una plantilla se rompe más fácil: el texto no se puede revisar después de aprobado, y un mensaje
ambiguo sobre dinero se lee sin nadie al lado para explicarlo.

## Toda plantilla de WhatsApp lleva el pie antifraude

```
Sevenz no pide códigos ni pagos. Aquí solo ves tu saldo.
```

**56 de los 60 caracteres que admite un pie de Meta. Sin variables.** Decisión
del dueño el 2026-10-08, y aplica a **todas** de aquí en adelante — de cliente
y de dueño.

**No es cortesía legal.** Sevenz hace exactamente lo que hace un estafador:
manda un mensaje sobre dinero, con un enlace, desde un número que el
destinatario no tiene agendado. En Venezuela esa secuencia es la estafa más
corriente que existe. Una plantilla sin el pie enseña que los mensajes de
Sevenz a veces no lo llevan, y ese es el hueco por el que entra quien los
imita.

Va en el **pie** y no en el cuerpo: sale en gris y separado, así que se lee
como aviso del sistema y no como algo que escribió el tendero. Ese formato es
parte de la defensa — quien copie el texto no lo reproduce.

**Las aprobadas no se tocan solo por esto**, porque un pie no se añade sin
volver a pasar por Meta. Entra la próxima vez que cada una haya que rehacerla
por otro motivo.

**Y el pie no es la defensa principal.** Lo que hace que el mensaje parezca una
estafa es que sale de un número de EE. UU. (`MS-17`). El pie refuerza; lo que
resuelve es un número local, que es la oportunidad abierta en `MS-24`.

La especificación completa de cada plantilla vive en
`../docs/WHATSAPP-PLANTILLAS.md`, que es la fuente de verdad y se escribe
**antes** de enviar nada a Meta.

## Una plantilla no está lista hasta leer lo que Meta APROBÓ

La ficha de `../docs/WHATSAPP-PLANTILLAS.md` describe lo que **se envió** a
aprobación. Lo que Meta devuelve aprobado puede ser otra cosa, **sin que nada
avise**, y a partir de ese momento la ficha es una afirmación falsa escrita de
buena fe. Por eso, cuando Meta aprueba una plantilla:

1. **Se abre la plantilla aprobada** en Kapso o en el Administrador de Meta y
   se compara campo por campo con la ficha: cuerpo carácter a carácter,
   variables con su nombre **y su orden**, categoría, idioma, pie, y el botón
   con su tipo de URL.
2. **Se corrige la ficha con lo aprobado**, no al revés, y se anota la fecha.
3. **Su fila entra en `qa/plantillas-esperadas.mjs`**, con sus parámetros de
   cuerpo **y su botón**. Una suite no puede vigilar lo que no conoce.

### Qué costó no hacerlo, el 2026-10-15

`abono_confirmation_v2` se aprobó con el botón de URL **estático**: la URL
llevaba el texto literal `{{share_token}}`, que Meta no reconoce como variable.
El código le mandaba un parámetro y Meta devolvía `132018` —*«Button at index 0
of type Url does not require parameters»*— **rechazando el mensaje entero**.

**12 de 12 envíos fallidos en producción, cero recibos entregados, y el sistema
nunca funcionó ni una vez.** No se vio desde la app: el tendero registraba su
abono, la pantalla decía que todo bien, y el rechazo quedaba solo en una fila
de `whatsapp_sends` que nadie miraba. Lo descubrió el dueño preguntando por qué
sus clientes no recibían nada.

Tres controles debieron cazarlo y los tres dijeron que todo estaba bien:

| Control | Por qué no sirvió |
|---|---|
| `qa/plantillas-esperadas.mjs` | Solo listaba parámetros de **cuerpo**. Sin botones en la lista, no había nada que comparar |
| `qa/recibo-cliente.mjs` | Miraba que el token tuviera 16 caracteres. Pasaba en verde con el envío roto |
| La ficha del documento | Describía lo pedido, no lo aprobado — y nadie abrió lo segundo |

Los tres están arreglados. La lección que se generaliza: **tres controles que
se escriben mirándose entre sí coinciden perfectamente y pueden estar los tres
equivocados.** Al menos uno tiene que mirar la realidad exterior, y en una
plantilla la realidad exterior es lo que Meta tiene guardado.

### Dos cosas concretas que aprendimos y conviene no redescubrir

- **El sufijo de un botón de URL es POSICIONAL** (`{{1}}`) y al enviarlo va
  **sin `parameter_name`**, aunque el cuerpo use `parameter_format: NAMED` y
  sus parámetros sí lo lleven. Confirmado por Kapso por escrito.
- **Una plantilla aprobada NO se edita.** Para corregirla hay que crear una
  versión nueva (`_v3`, `_v2`…) y cambiar el nombre en el código. La anterior
  sigue aprobada y hay que dejar de usarla — y **sacarla de
  `qa/plantillas-esperadas.mjs`**, para que si alguien la vuelve a mandar, la
  suite no la reconozca y avise.

### Las que ya están aprobadas y todavía no se usan: dar por rota su URL

**Toda plantilla aprobada antes del 2026-10-15 con un botón de URL que lleve
una variable está presuntamente rota de la misma forma**, y eso **no** se
descubre leyendo su ficha: la ficha de `abono_confirmation_v2` describía un
botón dinámico que Meta había guardado como estático, y es la misma frase
copiada que llevan las demás.

Son seis, todas con `https://app.sevenz.site/s/{{share_token}}` escrito igual:
`abono_confirmation` (v1), `fiado_notification`, `fiado_notification_v2`,
`payment_due_today`, `pending_balance_weekly` y `overdue_payment`.

**Antes de conectar cualquiera de ellas**, lo primero —antes de escribir una
línea de código que la llame— es **abrir la plantilla aprobada y mirar el tipo
de URL del botón**. Si es estática, hay que crear una versión nueva con
`{{1}}`, porque una aprobada no se edita. Presupuestarlo desde el principio: no
es un retoque, es una plantilla nueva y su espera de aprobación.

Y la señal práctica, que ahorra abrir la documentación de Meta: **un botón
dinámico hace que el editor pida un ejemplo de URL completa.** Si no lo pide,
es estático.

### El mismo riesgo existe hacia el otro lado

Una plantilla cuyo botón **sí** sea dinámico y a la que **no** se le mande el
sufijo falla igual de entera y de silenciosa. Por eso
`qa/plantillas-esperadas.mjs` distingue tres estados —`null` (sin botones),
`"sin_parametros"` (los hay y ninguno toma valores) y `"url_suffix"`— aunque
los dos primeros se envíen igual: la tabla no es solo una comprobación, es el
único sitio del repo donde consta qué aprobó Meta.

## Los Reels de Sevenz

Videos verticales para Instagram y TikTok que enseñan una función de la app grabada de
verdad. Dos reglas del dueño, del 2026-11-25, al revisar el primero
(`reel-calculadora-de-tasa.mp4`):

1. **El acento es el naranja de la marca, `--brand` `#F66B02`. Nunca amarillo ni ámbar.**
   *«El amarillo utilizado no es el color principal de la marca, usa el naranja que está
   nombrado en el design system como brand (#F66B02)»*. Vale para todo lo que resalta en
   el video: la palabra destacada de cada texto, la pastilla del paso, el botón del cierre,
   el borde de una imagen que se enseña, y el círculo que marca cada toque. Es la misma
   regla de `DESIGN-SYSTEM.md` («El naranja de la marca es `--brand`, y no es `amber`»),
   y con el mismo límite: el naranja va sobre fondo oscuro, y no como texto sobre blanco.
2. **Los textos van centrados.** *«Textos centrados. Agrégalo a las reglas de los
   reels»*. Esto incluye el gancho, los pasos (pastilla y frase), los avisos sobre la
   pantalla y el cierre. No hay texto alineado a la izquierda en ninguna parte del video.
3. **Al terminar cualquier formato para redes, se le entrega el archivo o la URL para
   abrirlo.** Regla del dueño del 2026-11-28: *«al terminar cada formato para redes
   sociales solicitado debes darme el archivo o url para abrirlo»*. Vale para un Reel, un
   carrusel, una imagen o cualquier otra pieza. Decir dónde quedó en el disco no cuenta:
   el archivo se le manda en el mismo mensaje en que se da por terminado. Si son varios,
   van juntos en un solo `.zip`, para que no tenga que bajarlos uno por uno. Se pidió el
   día en que se entregaron 24 videos de la Ayuda en `output/reels/` sin mandarle ninguno.
4. **En un carrusel, la portada y el resto llevan fondos contrarios.** Regla del dueño del
   2026-12-04: *«si el background del cover es primary el resto de los slides debe ser
   secondary y viceversa»*. Primary es `--brand-primary` `#272727` y secondary es
   `--brand-secondary` `#DADADA`. Lo que cambia con el fondo:
   - **Sobre secondary, los textos van en `#272727`, y el logo es `logo-primary`**
     (el oscuro, en `Web/public/`). El logo claro sobre `#DADADA` no se ve.
   - **El naranja no va como texto sobre secondary**: da 2,1:1 y no se lee. Es el mismo
     límite de la regla 1. En esos slides, el naranja solo puede ir en lo que no es texto,
     como el borde que resalta un botón en una captura.

## Toda decisión se documenta, y cada tipo tiene su sitio

**Si una decisión no está escrita, dentro de seis meses no se tomó: solo pasó.**
Y lo que se pierde primero no es qué se hizo —eso se ve en el código— sino
**por qué**, y sobre todo **qué se descartó y a cambio de qué**.

Esto ya se hacía en este proyecto. Lo que faltaba era la regla que dice cuál va
dónde, porque meterlo todo en el mismo sitio es la forma de que no se lea
ninguno.

| Qué estás documentando | Dónde va |
|---|---|
| Por qué este código es así, y qué pasa si se toca | **Comentario, pegado al código** |
| Una regla para la próxima pantalla | `DESIGN-SYSTEM.md` |
| Una regla de proceso, para cualquier trabajo futuro | este archivo |
| Algo que falta, o que se decidió NO hacer | `../docs/PENDIENTES.md` |
| La forma de algo que vive fuera del repo | su plan en `../docs` |
| Qué se probó y qué no | la tabla de QA en el chat, y el mensaje del commit |

### El comentario y el mensaje del commit NO son intercambiables

Es la confusión que hace que esto falle. **Los dos hacen falta y dicen cosas
distintas:**

- El **mensaje del commit** explica **el cambio**: qué había antes, qué hay
  ahora, por qué se movió. Se lee una vez, buscándolo a propósito, normalmente
  porque algo se rompió.
- El **comentario** explica **el estado**: por qué el código es así hoy. Lo lee
  quien abre el archivo, sin buscarlo, que es la única forma en que alguien se
  entera de algo que no sabía que tenía que preguntar.

Quien va a romper una decisión dentro de un año está editando el archivo, no
leyendo el historial. Si la razón solo está en el commit, no la va a ver.

### Qué merece un comentario y qué es ruido

No es «comentar más». Un comentario que repite lo que el código ya dice estorba
y envejece mal. **Se comenta lo que el código no puede decir:**

- ✅ **Lo que ya falló.** *«Era un borde de un solo lado hasta el 2026-10-08, y
  así se rompía la esquina»*. El código nuevo no puede contar el bug viejo.
- ✅ **Lo que se descartó y por qué.** *«Envolviendo este componente, la línea
  de bolívares quedaba sangrada»*. Sin eso, el siguiente lo intenta otra vez.
- ✅ **El límite de la decisión.** *«Sobre blanco es 2,17:1, este token es solo
  para la cabecera»*. Es lo que impide usarlo mal.
- ✅ **La medición.** *«38px de holgura, medido con la página al final del
  todo»*. Un número medido se puede comprobar; «se ve bien» no.
- ❌ Lo que el código ya dice literalmente.

### Una decisión del dueño se marca como suya, con fecha

*«Decisión del dueño el 2026-10-08»*, *«a petición»*. No es burocracia: separa
lo que es criterio del producto de lo que es criterio técnico. Lo segundo se
puede cambiar discutiéndolo con quien edite; lo primero hay que preguntarlo. Y
cuando una decisión del dueño va en contra de algo escrito antes —pasó con el
aviso de instalar y el contraste—, **se anotan las dos**: la decisión nueva y
la razón vieja que desplaza. Si algún día se revierte, la razón ya está ahí.

### Dos repos, una sesión

Ya está dicho más abajo y se repite aquí porque es donde esto se rompe: un
cambio que toca código y documento se commitea **en los dos, en la misma
sesión**. «Lo apunto luego» es como `PENDIENTES.md` acaba describiendo una app
que ya no existe.

## Antes de proponer un cambio, LEE la decisión que está escrita al lado

**Pedido por el dueño el 2026-10-25**, después de que le propusiera como arreglo
deshacer una orden suya del día anterior sin darme cuenta de que lo era.

Le ofrecí «arreglar» una pantalla **quitándole la barra de navegación**. Esa
barra estaba ahí porque él la había mandado poner el 2026-10-24 —*«Regresa el
navbar a todas las pantallas de registros exitosos de transacciones del lado del
dueño»*— y el comentario de `mobile-nav.tsx` dejaba escrito que la decidió
**sabiendo exactamente lo que costaba**: que la barra dejaba «tres botones sin
poder pulsarse» en reposo, que *«eso sigue siendo cierto y el dueño lo sabe»*, y
por qué le pesaba más que estas pantallas sean el final de un flujo.

O sea que la razón estaba escrita, con su cita y su medición, **en el mismo
archivo que yo proponía cambiar**. No lo abrí.

**La regla, entera**: antes de proponer que cambie un comportamiento, se abre el
sitio donde ese comportamiento vive y se leen sus comentarios. Si hay una
decisión escrita, **se nombra en la propia propuesta**, con su fecha y su razón:

> Ojo: esto deshace lo que decidiste el 2026-10-24 (devolver la barra a las
> pantallas de éxito), que tomaste sabiendo que dejaba botones tapados en
> reposo. ¿Lo reabrimos?

Él puede cambiar de opinión — la decisión es suya. Lo que no puede es cambiarla
**sin saber que la está cambiando**.

**Y vale igual para una ficha de `PENDIENTES.md`.** Una ficha que ofrece una
salida sin decir que esa salida ya se descartó no está incompleta: le pide al
que la lea dentro de seis meses que repita la discusión entera sin los datos que
ya se tenían.

**Por qué merece regla propia, y no es simplemente «leer más».** Proponer
deshacer una decisión del dueño **se parece exactamente a proponer un arreglo**:
las dos llegan con su medición y su coste delante, y lo único que las distingue
es un comentario que hay que ir a buscar. Lo caro es que **él no puede
detectarlo**: si no se lo digo, el único sitio donde consta que ayer decidió lo
contrario es su memoria — que es justo lo que este archivo existe para no
necesitar.

**Es la hermana de «Una función puede estar redefinida más abajo: lee la
ÚLTIMA»**, más arriba en este mismo archivo. Allí el riesgo es diagnosticar
leyendo una versión vieja del código; aquí, proponer leyendo una versión vieja
de una decisión. Las dos se cierran igual: mirando lo último escrito **antes** de
concluir, no después de que alguien lo desmienta.

## Los pendientes y los planes viven en `../docs`

**Este repo es público. Los documentos con cifras del negocio no están aquí.**

Viven en el repositorio **privado** `sevenz-site/sevenz.docs`, clonado como
carpeta hermana:

```
Sevenz/
├── dashboard/   ← este repo, público
├── Web/         ← público
└── docs/        ← privado
```

| Archivo | Ruta desde aquí |
|---|---|
| **`PENDIENTES.md`** — la lista única | `../docs/PENDIENTES.md` |
| `CLIENTES-AUTENTICADOS-PLAN.md` | `../docs/CLIENTES-AUTENTICADOS-PLAN.md` |
| `PLANES-Y-CUENTAS-PLAN.md` | `../docs/PLANES-Y-CUENTAS-PLAN.md` |
| `REPORTES-PLAN.md` | `../docs/REPORTES-PLAN.md` |
| `PAPELERA-PLAN.md` | `../docs/PAPELERA-PLAN.md` |
| `SUBIR-LIBRETA-PLAN.md` | `../docs/SUBIR-LIBRETA-PLAN.md` |
| `QA-PASO-8-PLAN.md` | `../docs/QA-PASO-8-PLAN.md` |
| **`arranque/`** — montar el proyecto desde cero | `../docs/arranque/LEEME-PRIMERO.md` |

**Hay que abrirlos a propósito.** Ya no están en el working directory, así que no
aparecen solos: leer `../docs/PENDIENTES.md` es el primer paso de cualquier
planificación, no algo que se hace si sobra tiempo.

### Sobre `PENDIENTES.md`

**Lista única. Si un pendiente no está ahí, no existe.** No en la memoria de
Claude, no en un hilo de conversación, no en la cabeza de nadie. Está agrupado por
**vertical** (la iniciativa a la que pertenece), cada pendiente en **una sola**,
con un ID estable que no se reutiliza.

Tres obligaciones, y ninguna cuesta nada:

1. **Consultarlo** al planificar trabajo, y **antes de cada despliegue a
   producción**, junto al `qa-regression-checklist`.
2. **Añadir** ahí cualquier pendiente que salga — de una prueba, de una reseña, de
   una conversación. Con su vertical y su fecha. Sin vertical no entra.
3. **Cerrar** moviendo la fila a la sección *Hecho* con la fecha y una línea de
   qué pasó. **Nunca borrar**: un pendiente cerrado explica por qué el código es
   como es, y esa es justo la información que se pierde primero.

### La regla que impide que los dos repos diverjan

**Dos repositorios no pueden commitear atómicamente.** Un cambio que toca el
código y su documento se commitea **en los dos, en la misma sesión** — nunca "lo
apunto luego". Es el costo conocido de la separación y la única defensa es el
hábito: si una migración sale y la tabla de fases del plan sigue diciendo
"pendiente", el plan miente a partir de ese día.

Los cinco nombres están en el `.gitignore` de este repo, así que si alguno se
recrea aquí por costumbre, git lo ignora y no se puede subir por accidente.

### Los commits de `docs` se suben al momento, sin preguntar

**Regla del dueño, 2026-11-30.** Ese día pidió *«haz push de docs»* cuatro veces en
la misma sesión, siempre justo después de un commit, y a la cuarta: *«Sí, escríbelo
como regla»*.

**La regla**: todo commit en `../docs` se sube a `main` en la misma tarea, sin
preguntar, y el informe dice el commit con el que quedó. Un commit de `docs` sin
subir no está terminado.

1. **Solo lo propio.** Se commitea con los archivos nombrados (`git commit -- <archivos>`),
   porque otra sesión puede tener cambios sin commitear en la misma carpeta y un
   `git add` suelto se los llevaría.
2. **Antes de subir, `git fetch`.** Si el remoto tiene commits que el local no tiene,
   se integran con `git pull --rebase`. Si eso no sale limpio (conflicto, o cambios de
   otra sesión en el camino), **se para ahí** y se le dice al dueño: no se resuelve a
   ojo ni se fuerza.
3. **Después, se comprueba** que local y remoto coinciden (`git rev-list --left-right
   --count HEAD...@{u}` da `0 0`).

**Por qué es seguro, y el límite que no se cruza.** `docs` es privado y no despliega
nada: subirlo no publica ni lanza nada. **La regla vale solo para `../docs`.** En
`dashboard` y en `Web/` un push a `main` despliega, así que siguen mandando «Dev-only by
default» y «"Merge it" is not permission to skip the checklist»: allí no se sube nada a
`main` sin que el dueño lo pida en ese encargo.

**Por qué merece regla propia.** Un commit que se queda en el disco no existe para las
otras sesiones ni para el otro clon: un plan o una ficha que el dueño ya decidió sigue
diciendo lo de antes en el remoto, y la próxima sesión planifica sobre eso. Y el dueño
tenía que acordarse de pedirlo cada vez.

### El porqué de todo esto

Hasta el 2026-09-18 la lista vivía solo en conversaciones. Se escribió al
comprobar que la memoria del proyecto estaba **vacía** y que pendientes dados por
guardados no lo estaban.

Y se separó en un repo aparte el mismo día: poner los repos de código en privado
bloqueó **todos los despliegues de Vercel en segundos** —el plan Hobby no admite
repos privados— así que volvieron a público, y las cifras se mudaron a un repo que
no despliega nada y por tanto sí puede ser privado. Ver `PL-3` en
`../docs/PENDIENTES.md`.

Con Vercel en Pro desde el 2026-12-28, ese bloqueo ya no es del plan: Pro despliega desde
repos privados si quien firma el commit es miembro del equipo de Vercel, y cada miembro se
cobra como un puesto (su documentación, leída ese día). Los repos siguen públicos: volverlos
privados es una decisión del dueño que nadie ha tomado.

## Skills that apply automatically

- When a `release/vX.Y.Z` branch is cut (owner's request of 2026-11-09), before
  merging it into `main`, or before making any change to the production
  Supabase project: run the `qa-regression-checklist` skill first, always with
  the Fable 5.2 model (owner's decision of 2026-11-14, «Cambiar a Fable 5.2»; it was
  Fable 5.1 from 2026-11-04 until then). **With an assistant that is not Claude, it runs
  with that provider's most capable model** (owner's decision of 2026-11-30, «El más capaz»),
  under the same stop, and the report names model and provider. **Before the first check,
  ask the owner to switch the session to Fable 5.2 and stop there until he
  confirms it is done** — even if the session already looks like Fable 5.2, since
  the model can change mid-session unasked (it did on 2026-11-05, mid-checklist).
  Owner's words, 2026-11-05: *«detendrás el inicio del QA checklist hasta que te
  confirme que ya cambié el modelo a Fable 5.1»*. **Once the checklist is
  done, ask the owner to switch the session back to Opus 5.5**
  (`/model claude-opus-5-5`), in the final report — owner's rule of 2026-11-15:
  *«una vez termines el QA checklist debes pedirme cambiar el modelo de fable 5.2
  a opus 5.5»*. A request, not a stop: it does not hold the launch. Then
  wait for the user's explicit confirmation before actually launching. An
  interface with no Figma, no Drive document, or missing from the release's
  Trello ticket blocks the launch (section 4g).
- Before adding any new third-party dependency, SDK, or external API: run
  the `new-api-risk-review` skill first, and wait for explicit approval
  before installing or integrating anything.
- To create, edit or retire a Mixpanel event: run the `analytics-event` skill. It
  keeps the code and `../docs/Sevenz-Eventos-Mixpanel.xlsx` in step. Section 4i of
  the `qa-regression-checklist` checks every release for events it should add,
  change or lost (owner's request of 2026-11-04). Every change goes in the workbook's
  `Changelog` sheet, and each release uploads the workbook to its Drive folder (owner's
  request of 2026-11-05).

## Code is written in English. Always.

**Identifiers, filenames, function names, table and column names, and code
comments are in English — no matter what language the conversation is in.**
The user writes in Spanish; that is a conversation preference and says nothing
about the code.

This rule exists because it was broken. Spanish naming entered the codebase on
2026-09-13 — `tasa-prevista.ts`, then `monto-en-bolivares.ts`,
`moneda-habitual.ts`, `cuenta-pausada.tsx`, `comprobante-input.tsx` — four days
BEFORE the conversation switched to Spanish. It was drift, not translation, and
nobody noticed until the codebase read as Spanglish.

### What stays Spanish, deliberately

- **Anything the user reads**: UI copy, error messages shown to a shopkeeper or
  a client, toasts, dialog titles.
- **Routes**, because a URL is user-facing: `/malas-pagas`, `/papelera`,
  `/clients/[id]`. Do not rename these.
- **Domain words already in the product's vocabulary** when quoted inside an
  English sentence in a comment — fiado, abono, mala paga, bodega.

### Comments included, and that is not obvious — so it is written down

**"Code comments" above means comments. All of them, from now on.** Confirmed
by the user on 2026-10-03, after a delivery shipped with English identifiers and
Spanish comments, and the question was put to them instead of decided alone.

It needed confirming because the pull is real and it is not laziness: the file
you are editing is usually commented in Spanish, and "write code that reads like
the surrounding code" is otherwise good advice. It does not win here.

The boundary is the same as for names: **existing Spanish comments are not
translated.** A file keeps whatever prose it already has, and what you add to it
is English. So a mixed file is the expected outcome of editing an old one, not a
mistake to go back and fix. What is NOT acceptable is writing a NEW Spanish
comment because the ones around it are Spanish — exactly the rule for names, for
exactly the same reason.

Strings the user reads are unaffected: `console.log` output in a `qa/` script is
read by the user, so it stays Spanish, in the same file whose comments are
English. That is the rule working, not a contradiction.

#### SQL migrations are comments too, and that needed saying

**A `.sql` file under `supabase/` is code. Its comments are English, same as
every other file's.** Confirmed by the user on 2026-10-15: *"Idioma de
comentarios en inglés siempre"*, asked as a straight choice between converting
and writing migrations down as the exception. There is no exception.

It needed saying because migrations are where this rule has been broken the
most and the hardest to notice. `104` through `111` were all written with
Spanish comments, none of them flagged, and by the time anyone looked it read
as the house style rather than as drift — which is exactly how `tasa-prevista.ts`
got in on 2026-09-13.

Two things make a migration pull harder than a `.ts` file toward Spanish, and
knowing them is the defence:

- **Its comments are the longest in the repo.** A migration carries the whole
  decision, its cost and what it displaces, so it is the most expensive prose
  to write — and the point at which "the surrounding files are Spanish" is most
  tempting.
- **It quotes the owner.** His words are Spanish and stay Spanish, verbatim and
  in quotes. An English comment carrying a Spanish quotation is correct and is
  what these files should look like, not a reason to write the whole thing in
  Spanish.

The ledger's `description` is NOT a comment — it is a value stored in
`public.schema_migrations` that the user reads during a parity check, so it
follows the same rule as `console.log` in `qa/` and stays Spanish.

The boundary is unchanged: migrations already written keep their prose. `111`
was converted on 2026-10-15 because it had not reached production yet; `104`
to `110` were left alone.

### The boundary, because the codebase is now mixed

Existing Spanish names are NOT renamed. The cost of touching
`owner_puede_escribir` or `MENSAJE_CUENTA_PAUSADA` — both live in production —
is far higher than the inconsistency. Decided 2026-09-17.

So new code will call old Spanish names, and that is fine:

```ts
// Correct: an English name calling the existing Spanish one.
const canWrite = await puedeEscribir(supabase, user.id);
```

What is NOT fine is adding a new Spanish name because the ones around it are
Spanish. That is how the drift happened in the first place.

### The one place to be careful

**Values stored in the database outlive the code.** A string like `'dueno'` in a
column with a check constraint is far more expensive to rename after it reaches
production than a variable is. New enum-like values go into the database in
English from the start.

## Dependencias de las que ya sabemos que hay que salir

Una dependencia no se juzga solo al entrar. Cuando una reseña deja algo
pendiente, se escribe aquí, porque el que la instaló no va a ser el que se
encuentre el problema.

### `@tanstack/react-table` v8 — NO añadir más sitios que la usen

Hoy la usa **un solo archivo**, `components/admin/cuentas-tabla.tsx`, al que
solo llega `/admin/cuentas`. Ninguna pantalla del tendero la carga.

La v9 ya está publicada y es una **reescritura**: `useReactTable` pasa a
`useTable`, los row models se declaran en `tableFeatures()`, el estado sale de
`getState()`. Todo lo que importamos cambia. Y la v9 existe justamente porque
**la v8 se rompe con el React Compiler**, que `next.config.ts` todavía no tiene
encendido.

Las dos consecuencias, y ninguna es urgente:

- **Si hace falta otra tabla, no se añade un segundo sitio a la v8.** Ese es el
  momento de decidir entre migrar a la v9 o hacerla a mano — no de atar una
  pantalla más a una versión que ya se quedó atrás.
- **Encender el React Compiler obliga a migrar `/admin/cuentas` primero.** Si no,
  el síntoma será una tabla portándose raro y la causa parecerá un bug de
  maquetación.

Se dejó a propósito: quitarla cuesta un día y no compra nada, y el radio del
daño es una pantalla interna de 24 filas que solo ve el dueño de Sevenz.

Esto salió de correr `new-api-risk-review` **después** de instalarla, el
2026-09-15 — al revés de como lo pide la regla de arriba. La lección no es que
la librería fuera mala: es que la reseña sí tenía algo que decir, y saltársela
fue decidir de antemano que no lo tendría.

## Toda liberación queda en `LIBERACIONES.md`

**Pedido por el dueño el 2026-11-04**: *«trazar lo que se libera, cuando (fecha y
hora), para en el futuro poder auditar qué se hizo, decisiones que se tomaron
revisando los links (pdf y figma) y trabajar sobre esas bases y no en el aire»*.

`../docs/LIBERACIONES.md` lleva una entrada por liberación y, arriba, un índice por
funcionalidad. El formato está escrito en el propio archivo.

1. **Antes de tocar una funcionalidad existente, se lee su línea del índice**: qué se
   hizo, qué se decidió y qué quedó sin hacer. Un frame enseña cómo está hoy; lo que
   salió lo dice el PDF.
2. **Un lanzamiento no termina hasta que su entrada tiene las horas reales**, el
   commit y la etiqueta `vX.Y.Z` en `main`. Las horas salen de git y de lo observado.
3. **Un arreglo urgente también lleva entrada.** Un bug sin interfaz nueva no pide
   Figma ni PDF, pero sí una nota con el problema y la solución, decisión del dueño
   ese día.
4. **Una liberación revertida no se borra.** Se marca `REVERTIDA`, con lo que quedó
   eliminado, y lo mismo se comenta en sus PDF, en una versión nueva del archivo.
   Decisión del dueño: *«no veo por qué borrarlo porque fué parte del historial»*.

**Es una parada dura del `qa-regression-checklist`** (sección 4h): compara el último
despliegue de git con la última entrada. Sin esa comparación, un arreglo urgente sin
anotar deja el archivo diciendo que algo no cambió cuando sí cambió, y eso se lee como
verdad.

## Cada liberación pone al día el paquete de arranque

**Regla del dueño, 2026-11-30**: *«cada release nuevo a producción debe actualizar la
documentación del setup»*.

**Qué es**: el instructivo para que alguien nuevo monte Sevenz desde cero en su ordenador
(qué instalar, qué accesos pedir, qué variables poner, cómo arrancar y comprobar) y el zip de
Drive que lo acompaña con el código, `docs`, la memoria y las skills. **La fuente vive en
`../docs/arranque/`**; el zip se arma desde ahí con `armar-paquete.mjs` y nunca se edita a mano.

**La regla**: toda liberación a producción, arreglos urgentes incluidos, termina con el paquete
al día, siguiendo `../docs/arranque/ACTUALIZAR-EN-CADA-LIBERACION.md`. Aunque la liberación no
cambie nada de la instalación, cambia la versión: la guía la nombra, el zip se vuelve a armar y
se sube. Es la sección 4j del `qa-regression-checklist`, y una liberación sin ella no ha
terminado, igual que sin su entrada en `LIBERACIONES.md`.

**Lo que el guion vigila solo, para que no dependa de acordarse**: se niega a armar el zip si
la guía no nombra la versión que está en producción, si el código de producción lee una variable
que `VARIABLES-DE-ENTORNO.md` no menciona, si `docs` tiene commits sin subir o si encuentra algo
que parezca un secreto. Lo que no vigila nadie, y hay que mirarlo: un servicio, un dominio o una
skill nuevos, y si el arranque sigue funcionando. Por eso el zip se prueba en una carpeta vacía
antes de subirlo.

**Los zips anteriores se guardan en Drive, no van a la papelera** (decisión del dueño el
2026-11-30, *«Guárdalo»*): cada uno es la foto de una versión, como un PDF de liberación, así
que la regla de documentos vivos de abajo no les aplica.

**Por qué merece regla propia.** El primer paquete se armó a mano el 2026-11-06 con la
`v0.4.0`. El 2026-11-30, diez liberaciones después, el dueño no lo encontraba, y el que había
mandaba a correr el checklist con Fable 5.1, no sabía de las ramas `release/` ni de
`cliente.sevenz.site`, y le faltaban cinco variables que la app ya leía. Un instructivo de
instalación no falla al quedarse viejo: falla el día que alguien nuevo lo sigue al pie de la
letra, y entonces nadie que sepa la diferencia está mirando.

## Un documento vivo que se sube de nuevo a Drive deja su versión anterior en la papelera

**Regla del dueño, 2026-11-18**, al ver tres copias del libro de eventos en la carpeta Data:
*«Borralos tú. Nueva regla: debes eliminar los archivos que estás reemplazando por los
nuevos»*. Y su alcance, decidido por él ese mismo día: **«Solo documentos vivos»**.

**La regla**: cuando subo a Drive la versión nueva de un **documento vivo** (uno que se
reescribe entero y del que solo vale la última versión), la anterior va a la papelera
**en la misma sesión, sin preguntar**, y lo digo en el informe con su enlace. Hoy el
documento vivo es `Sevenz-Eventos-Mixpanel.xlsx`, en la carpeta Data.

- **Papelera, no borrado definitivo.** Drive la guarda 30 días, y un fallo al subir no
  deja la carpeta sin ningún libro.
- **Primero se sube y se comprueba la nueva, después se borra la vieja.** Nunca al revés.
- **Se borra por id**, el que devuelve la búsqueda de la carpeta, nunca por nombre: las
  copias tienen el mismo nombre que la nueva.

**Lo que NO entra, y por qué**: los PDF de liberación y los de plantillas de WhatsApp
siguen guardando sus versiones anteriores (*«una versión nueva de un PDF es un archivo
nuevo: el anterior no se reemplaza»*, en `../docs/LIBERACIONES.md`). Cada uno es la foto
fija de lo que salió ese día, y `LIBERACIONES.md` enlaza a versiones concretas: borrar la
vieja rompería esos enlaces y el historial que existen para auditar. Si algún documento
nuevo no está claro de qué lado cae, se le pregunta al dueño.

## Después de cada liberación: la lista de lo abierto, y la ficha cerrada sin preguntar

**Pedido por el dueño el 2026-10-24**: *«luego de cada liberación debes
presentar lista de lo que queda abierto y debes cerrar la ficha de pendientes
con lo liberado sin preguntármelo. Si algo de lo que queda abierto va a
pendiente yo te lo diría para que lo anotes luego»*.

Son **dos obligaciones y una prohibición**, y la prohibición es la que de
verdad cambia algo:

1. **El informe de la liberación termina con lo que QUEDA ABIERTO**, nombrado.
   No «hay algunas cosas pendientes»: qué cosas, y por qué siguen abiertas.
2. **Las fichas de `../docs/PENDIENTES.md` se cierran EN LA MISMA SESIÓN**, con
   su nota entera, en cuanto lo que describen está en producción.
3. **Y eso NO se pregunta.** Cerrar una ficha de algo que acaba de salir no es
   una decisión suya; es apuntar un hecho.

**Qué decide él, entonces, y qué no.** Lo que queda abierto se le PRESENTA, y
si alguna de esas cosas merece ficha propia, él lo dirá. Abrir fichas nuevas a
discreción por cosas que no pidió es lo contrario de esto: llena la lista de
ruido y la lista solo vale si se lee entera.

**Por qué merece regla.** Preguntar «¿cierro las fichas?» después de un
despliegue parece prudente y no lo es: la ficha ya está obsoleta en cuanto el
código sale, y el hueco entre el despliegue y el cierre es exactamente donde
la lista empieza a mentir. El 2026-10-24 se cerraron siete fichas que llevaban
días diciendo «falta producción» cuando no faltaba, y **ninguna se cerró
porque alguien terminara el trabajo** — se cerraron porque por fin alguien fue
a desmentirlas. Una lista que miente deja de servir para decidir, que es lo
único para lo que existe.

## "Merge it" is not permission to skip the checklist

**"Merge", "push to prod", "go to prod", "launch it", "deploy", "ship it"
and every synonym mean: do the agreed process, then launch. They never
mean: skip the agreed process.**

The order is not negotiable and not reorderable:

1. Run the checklist.
2. Show the user the result.
3. Ask.
4. Launch only after they answer.

A "merge" that arrives before step 2 is an instruction to start at step 1,
not permission to jump to step 4. The user cannot be confirming a result
they have not been shown, so treating their word as that confirmation
puts words in their mouth.

**Never decide on the user's behalf that a rule does not apply this time.**
If a step looks unnecessary — the diff is narrow, the area is untouched,
it was run an hour ago — that is a case to put to them in one sentence,
not a conclusion to act on:

> The rule says run `qa-regression-checklist` before merging. The diff only
> touches `/admin`. Run it in full, scope it down, or skip it this time?

Then wait. Any of those three answers is fine. Deciding it alone is not,
even when the decision would have been right, because the user loses the
chance to disagree and does not know they lost it.

**Scoping happens inside the checklist, in front of the user, never
instead of it.** The skill's own first step is *Scope the change* — that
is where "this diff doesn't touch the money paths" gets said out loud and
written into the report. Reaching that conclusion privately and using it
to skip the whole skill inverts the tool: the skill exists precisely to
make that judgement visible and reviewable.

This rule was written on 2026-09-06 after seven consecutive merges to
`main` went out with no checklist run. Each skip had a plausible reason.
None of them was ever said out loud, and the summary report afterwards
described the pattern as "a reasonable call made seven times in a row" —
which is what a broken agreement looks like once it has been rationalised.
The cost is not one missed test; it is that the user can no longer trust
that an agreed step actually ran unless they ask.

**The same applies to every rule in this file, not just the checklist.**
Dev-only by default, explicit ownership checks, naming the environment,
the migration ledger, testing before reporting delivered: if there is a
reason to depart from one, the departure is proposed and approved before
it happens, never explained afterwards.
