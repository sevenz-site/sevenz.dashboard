---
name: qa-regression-checklist
model: claude-fable-5-2
description: Run a manual QA regression checklist across Sevenz's core money-path flows before launching anything to production — cutting a release/vX.Y.Z branch from dev (always triggers it), merging a release branch into main, or making any change (SQL, env vars, config) against the production Supabase project. Use whenever a production launch is being considered or requested, even if the user doesn't name this skill explicitly.
---

**Se corre siempre con el modelo Fable 5.2**, decisión del dueño del 2026-11-14 (*«Cambiar a
Fable 5.2»*), después de correr con él el checklist de la v0.6.0. Hasta ese día era Fable 5.1,
decisión suya del 2026-11-04, y por eso las citas de abajo nombran la 5.1: la regla es la
misma con el modelo nuevo. **No se empieza hasta que él confirme que ya lo cambió.** Ampliado por el dueño el
2026-11-05: *«Antes de empezar a ejecutar el checklist me pedirás que cambie el modelo
a Fable 5.1 y detendrás el inicio del QA checklist hasta que te confirme que ya
cambié el modelo a Fable 5.1 y ese será el que usarás para las pruebas»*.

El orden, sin excepción:

1. Antes de la primera comprobación, se le pide en una línea que ponga el modelo en
   Fable 5.2 (`/model claude-fable-5-2`). **Se pide aunque la sesión ya parezca estar
   en Fable 5.2**: el modelo puede cambiar a mitad de sesión sin que nadie lo pida, y
   pasó ese mismo día, a mitad de un checklist.
2. **Se detiene ahí.** No se corre ninguna suite, no se lee ningún diff, no se abre
   ningún navegador hasta que el dueño conteste que ya está.
3. Si a mitad del checklist el modelo cambia, se para en ese punto, se le avisa y se
   vuelve a pedir el cambio antes de seguir. El informe dice qué filas corrieron con
   qué modelo.

Por qué es una parada y no un aviso: el 2026-11-05 el checklist arrancó en Fable 5.1,
pasó a Opus 5.5 a mitad y volvió a Fable 5.1 al final, y la única forma de saberlo
fue leer el pie de los mensajes. Avisar después de empezar deja al dueño decidiendo si
un resultado vale con una mezcla que no eligió.

**Y al terminar, se le pide volver a Opus 5.5.** Regla del dueño del 2026-11-15, al
cerrar el checklist de la v0.7.2: *«una vez termines el QA checklist debes pedirme
cambiar el modelo de fable 5.2 a opus 5.5»*. Fable 5.2 es el modelo del checklist, no
el de lo que viene después (el lanzamiento, los arreglos, el trabajo siguiente).

- Se pide en una línea al entregar el informe final (sección 7), con el comando:
  `/model claude-opus-5-5`.
- **Es un pedido, no una parada** como la del principio: el dueño no pidió detener nada
  hasta que lo cambie. Si algún día lo pide, se escribe aquí.
- Se pide en **la sesión que corrió el checklist**. El modelo es de cada sesión: cambiarlo
  en otra no cambia el de esta.

**Con un asistente que no es Claude, el checklist corre con el modelo más capaz de ese
proveedor.** Decisión del dueño del 2026-11-30 (*«El más capaz»*), el mismo día que decidió que
nada depende de Claude. Fable 5.2 y Opus 5.5 solo existen en Claude, así que con otro proveedor
la regla de arriba no se puede cumplir tal cual. El orden es el mismo: se le pide al dueño que
ponga ese modelo, se para hasta que confirme, se para si cambia a mitad, y **el informe nombra
el modelo y el proveedor** con que corrió cada fila. La vuelta a Opus 5.5 del final es de Claude
y no aplica.

This is a manual checklist, not an automated test suite — this codebase
has no automated tests. Walk through each item below, actually verifying
it (read the code, check the diff since the last production release, ask
the user to run a read-only SQL query when direct DB access isn't
available), and report the result per item. Don't skip an item because it
"probably still works" — that's exactly the assumption this checklist
exists to catch.

**End state, always**: report the full checklist result to the user and
wait for their explicit confirmation before merging to `main` or touching
production. This skill never approves a launch on its own — it only
informs the user's decision. See CLAUDE.md's "dev-only by default" rule.

## 0. Cinco trampas que cuestan tiempo o decisiones falsas

Nada de esto es una comprobación: son las formas de equivocarse que ya han
pasado, puestas antes de la lista porque todas se pagan en mitad de un
despliegue. Las cinco salieron del lanzamiento del 2026-10-21.

**1. Varias suites necesitan `npm run dev` corriendo.** `qa:venta-accion`,
`qa:abono-accion`, `qa:venta-resumen` y `qa:colombia` llaman a acciones de
servidor por HTTP. Sin servidor fallan con «1/2 pasan», que **no se parece a
un problema de entorno**: parece que el código está roto. Pasó dos veces el
mismo día, la segunda después de haber parado el servidor para compilar.

**2. Las claves del ledger se comparan como TEXTO.** `key >= '122'` incluye
`2026-10-12_limpiar_whatsapp_inservibles`, porque `'2' > '1'`. Las claves con
fecha ordenan **detrás** de todas las numeradas. Esto costó dos errores el
mismo día: una ficha entera inventada (`DM-6`, que decía que producción tenía
apuntes que dev no, cuando los tres estaban en los dos lados) y una
verificación final que dio 16 donde debían ser 13. **Para contar un lote, usa
un patrón y no un rango**: `where key ~ '^1(2[2-9]|3[0-4])_'`.

**3. El editor de Supabase avisa de RLS en falso.** Si el `alter table …
enable row level security` va unas líneas más abajo que el `create table`
—que es como se escriben las migraciones de este repo— el analizador no lo ve
y ofrece «Run without RLS» / «Run and enable RLS». **La respuesta es «Run
without RLS»**: significa «no me añadas RLS tú», o sea ejecutar el SQL tal
como está, que ya la activa. Y después se verifica con `relrowsecurity`, sin
fiarse del botón. También marca como «destructivas» los `drop policy if
exists` que la propia migración necesita para poder re-ejecutarse.

**4. Lee TODAS las migraciones del lote antes de correr la primera.** Una
puede anular a otra. La `124` borra `movement_products`, la tabla que la `122`
crea dos migraciones antes, y su cabecera decía que en producción esa tabla
«nunca llegó a existir». Pasarlas de una en una según se van leyendo es cómo
se ejecuta algo que el propio lote deshace después.

**5. Verificar una página en vivo pide quitar las etiquetas primero.** Un
`grep` sobre el HTML crudo da falsos negativos: el JSX parte las frases entre
líneas y `grep` va línea a línea. Quita los tags, normaliza los espacios y
busca entonces. Y mide **los dos sitios por separado**: `npx wrangler deploy`
actualiza el worker al instante y **no publica el dominio** — eso lo hace el
push a `main`, y el 2026-10-21 tardó varios minutos, no los 45 segundos que
estaban escritos.

## 1. Scope the change

- **Desde el 2026-11-09 el checklist corre sobre la rama congelada
  `release/vX.Y.Z`, no sobre `dev`** (CLAUDE.md, «Cada versión se congela en
  `release/vX.Y.Z` y sale de noche»). Si todavía no existe, se corta de
  `origin/dev` antes de la primera comprobación, y las suites se corren con
  `npm run dev` desde esa rama. Un arreglo que salga de aquí se hace en la rama
  y se mergea a `dev` en el acto. El lanzamiento va en la ventana de 22:00 a
  23:00 de Venezuela, salvo un arreglo urgente.
- **Parada dura, antes de escribir nada en una URL que no sea `localhost`**
  (la vista previa de la rama release, `dev.sevenz.site`): se leen sus
  peticiones de red y el host de Supabase tiene que ser
  `vzqppwrwnmlbrxizskdh.supabase.co`. Si sale `rabmiyqodnvnrwiartuj` o no se
  puede ver, no se escribe y se prueba en `localhost`. Va como fila propia en el
  informe. Regla del dueño del 2026-11-09, entera en CLAUDE.md («UNA URL DE VISTA
  PREVIA SE COMPRUEBA ANTES DE ESCRIBIR NADA EN ELLA»).
- `git diff origin/main origin/release/vX.Y.Z --name-only` — what
  actually changed since the last production release. Read every touched
  file's diff, not just the commit messages.
- Identify which of the flows below are actually affected. Don't run the
  full checklist blindly if the diff only touches something narrow (e.g.
  the calculator's icon) — but do check anything that touches shared code
  (server actions, the `movements`/`client_summary` schema, RLS policies,
  auth) even if the change looks unrelated, since those are exactly the
  places a small change breaks something distant.
- **Run `npm run qa:guiones` — un segundo, sin base de datos.** Comprueba que
  todo guion de `qa/` se puede lanzar con un `npm run qa:*`, o bien lo importa
  otro guion. Va **aquí**, antes de decidir qué suites corren, porque esta lista
  se recorre leyendo `package.json`: un guion que no esté ahí no es un guion que
  se olvide correr, es uno que **no se puede elegir** — y su ausencia se lee como
  cobertura que nadie escribió, no como cobertura que se perdió.

  Pasó el 2026-10-23: `qa/monto-bolivares.mjs` y `qa/fixtures-venta-colombia.mjs`
  habían perdido su entrada. Los dos seguían pasando al invocarlos a mano, que es
  justo lo que lo hace silencioso — nada estaba roto, el archivo era invisible. Y
  el primero vigila la cuenta de bolívares a la moneda del libro, o sea la
  aritmética entre lo que teclea el tendero y lo que se guarda.

  No lleva lista de excepciones a propósito: un módulo compartido como
  `qa/plantillas-esperadas.mjs` se salva porque alguien lo importa, y eso se lee
  de los archivos. Una lista a mano habría que mantenerla, y una desactualizada
  falla en silencio — el mismo fallo que este control cierra.
- **Run `npm run qa:attack-coverage` — un segundo, sin base de datos.** Lee las
  migraciones y `app/api` y falla si el diff trae una tabla, una función
  `SECURITY DEFINER`, una ruta o un bucket que el ataque simulado no conoce, o
  si una migración cambió quién puede ejecutar una función. Va **aquí, en el
  alcance**, porque lo que diga decide qué casos nuevos hay que escribir en la
  sección 5b antes de seguir. Si sale en rojo, no es una alarma que se anota:
  es trabajo de este lanzamiento.

## 2. Core money-path flows

Run these against a **CO owner and a VE owner**, not just whichever account
is handy. The only thing that genuinely differs between them is currency
resolution — a CO owner must resolve to `null` — but "only one thing differs"
is a reason to check it, not to skip it.

This used to say "(COP owners)" and in practice got run on whatever account
had a password to hand, which for a long stretch was the VE fixture. The
result was a caveat — *"this row was tested in VE"* — rewritten into several
consecutive launch reports and never closed. A caveat that repeats is a gap
with good manners. It was finally closed on 2026-10-03 by running the whole
path in both, in production (`CT-35`).

- Create a new client with a first movement (charge). Balance appears
  correctly.
- Add a charge to an existing client. Running balance increases correctly.
- Add a payment (abono). Running balance decreases correctly; payment
  can't exceed current debt.
- **Y el abono AHORA SE DIRIGE a un fiado concreto** — migración `126`, desde
  el 2026-10-19. La línea de arriba sigue siendo verdad y dejó de bastar:
  registrar un abono empieza por elegir qué fiado paga, y esa elección se
  guarda. Tres casos, y ninguno lo cubren los seis puntos de esta lista:
  - un abono dirigido baja **SU** fiado y no el más antiguo;
  - un abono dirigido a un fiado **borrado** cae en el reparto viejo, porque
    un fiado borrado no entra en la cola — el dinero va al más antiguo
    abierto en vez de desaparecer;
  - y al **restaurar** ese fiado, el abono vuelve a aterrizar donde el
    tendero dijo, sin que nada se reescriba.

  **`npm run qa:abono-dirigido`** cubre los tres y **`npm run qa:abono-accion`**
  los rechazos de la acción (monto cero o negativo, fiado ya saldado, fiado de
  otro dueño, dirigir un abono a otro abono). La segunda **necesita el
  servidor corriendo**.

  **Y `npm run qa:puntaje`**, que mira la otra mitad de la misma ficha: que el
  puntaje de crédito reparta cada abono entre los fiados **igual que la base**.
  No escribe nada salvo su propio caso de prueba, que borra.

  Hace falta porque la ficha enseña dos cosas calculadas en dos sitios: el
  saldo y el chip los hace Postgres (`get_open_charges_for_client`), y la
  «Puntualidad histórica» la hace TypeScript (`buildChargeLedger`). Estuvieron
  separadas desde la migración `126` hasta el 2026-10-23 —`CT-124`, ya
  cerrado—: la base respetaba el fiado que el tendero elegía y el puntaje
  pagaba el más viejo, así que le acreditaba pagos puntuales a fiados que nadie
  había pagado. **Si esta suite se pone roja, las dos mitades volvieron a
  separarse**, y eso no es cosmético: el puntaje existe para avisar de quién no
  paga.
- Delete a movement, then restore it. Balance recalculates correctly both
  times (`recalc_client_running_balance`).
- Mala paga flag/unflag cycle still works and affects status correctly.
- **Register a charge AND a payment on a client who is currently flagged as
  mala paga.** Flagging someone makes every new charge ask for an extra
  confirmation — a branch of its own, inside the money path, that the five
  checks above never walk. It breaks in two directions and both are bad: an
  owner who *cannot* lend to a flagged client, or one the app lets lend with
  no warning at all, which is the one thing the flag exists to prevent.

  Added 2026-10-03, and not by anyone reading this file. The user tested it
  on his own initiative while closing the gap that became `CT-35`, in VE and
  in CO, and it turned out the checklist had never asked for it. Every hole
  this section has ever had was found the same way — by someone touching the
  app, not by someone re-reading the list.

### A fiado agreed in cuotas — from the release that ships migration `118` on

**Run `npm run qa:cuotas` from `dashboard/`. It takes seconds, writes only to
dev and cleans up after itself.** Seventeen checks: that a charge with no
cuotas is judged exactly as before, that "3 cuotas en 30 días" falls due every
10, that **half a cuota does not refresh the deadline**, that the database
refuses cuotas without a plazo, that a Colombian owner (whose currency is
`null`) splits too, and that the owner's and the client's WhatsApp both count
the cuota's deadline rather than the end of the term.

Then, in a browser and **named by viewport in the report**:

- Register a fiado **in cuotas** from both forms. There are two, and they post
  to different server actions: "Agregar fiado" on a client's page, and
  "Registrar cliente nuevo" from Inicio → Agregar movimiento. The second one
  shipped without the field once already — see CLAUDE.md's rule about a field
  entering through every door of its action.
- Open the movement's card and confirm the **table of dates** is there, that
  the amounts add up to the charge, and that nothing scrolls sideways at 375px.
- Open the same movement from the **client's shared link** (`/s/[token]`). It
  reads `get_shared_balance()`, not `movements`, so it can show the cuotas only
  because migration `121` names the column — a release that ships `118` without
  `121` leaves the client's card silently missing them.

**Why this is its own block and not a line in the list above**: a fiado in
cuotas walks the same money path as any other, so every check above passes with
it broken. What cuotas change is *when* the ledger says somebody is overdue —
and that answer is read by the badge, by the owner's weekly WhatsApp and by the
client's reminder, each through a different function. They already drifted apart
once, on 2026-10-16, between `118` and the two WhatsApp functions; migration
`119` is that fix, and `qa:cuotas` check 10 is what would catch it next time.

## 2a. Las devoluciones — desde la migración `185`

**`npm run qa:consola-devoluciones`** (ataques por consola a las devoluciones, con las reglas de la `180` encendidas Y observando, y por eso no se puede quitar mientras `PL-21` siga abierta; apaga y vuelve a encender el interruptor en dev, así que no se corre a la vez que `qa:attack`), **`npm run qa:devoluciones-contado`** y
**`npm run qa:devoluciones`** (53 controles, corre como el dueño) y
**`npm run qa:puntaje-devoluciones`** (sin base de datos). **Las dos son parada
dura en cada lanzamiento que toque `movements`, `sale_lines` o el reparto de
deudas.** La primera recorre fila por fila la tabla de `lib/returns/options.ts`
—por moneda, si sobra dinero y qué se ofrece— y la segunda vigila que el puntaje
no se separe de `get_open_charges_for_client`, que es lo que costó `CT-124`.

Lo que ninguna suite ve, y va en el navegador: que una devolución en efectivo
reste de «Abonos» en Reportes, y que la casilla «Usar saldo a favor» cierre una
venta de contado sin plazo.

## 2b. LA VENTA — la mitad del dinero que esta lista no conocía

Desde el lanzamiento del 2026-10-21 (migración `124`). **Toda la sección 2
verifica saldos mirando `movements`, y una venta pagada entera no escribe
nada ahí** — a propósito, para que el contado no toque el saldo, el puntaje
ni las gráficas. O sea que una venta de contado rota pasaría invisible por
los seis puntos de arriba.

Corre **`npm run qa:venta`** (el esquema: grants, políticas, cascadas, y que
un negocio no pueda tener dos mostradores), **`npm run qa:venta-accion`** (la
acción de servidor, con sus rechazos) y **`npm run qa:venta-resumen`** (la
pantalla del resumen). **Las dos últimas necesitan el servidor corriendo.**

Y después, en el navegador, **nombrando el viewport en el informe**:

- **Una venta de CONTADO entera.** Producto → carrito → pago → resumen. En la
  base tiene que quedar la venta con sus `sale_lines` y `sale_payments`, y
  **cero filas en `movements`**. Esa última es la comprobación: si aparece un
  movimiento, el contado ha entrado en el saldo del cliente.
- **Una venta A CRÉDITO.** El cargo se escribe por **lo que queda**, nunca por
  el total. Una compra de 10 con 5 abonados deja un fiado de 5 — si deja uno
  de 10, el cliente debe el doble de lo acordado.
- **Una venta MIXTA, en dos monedas.** Dólares cobrados y euros fiados en la
  misma venta: tiene que salir fila de contado en la moneda cobrada y cargo en
  la fiada. Excluir la venta entera fue un fallo real el 2026-10-20 — los diez
  dólares cobrados no aparecían en ninguna parte.
- **Borrar una venta.** Se lleva sus líneas, sus pagos y los movimientos que
  nacieron de ella, y el saldo del cliente vuelve a lo que era. **Ninguna
  suite cubre esto todavía** (`CT-123`): hay que montarlo a mano, y es la
  acción que ya tuvo un fallo de dinero silencioso (`CT-122`).
- **Una venta que FALLA A MEDIAS se deshace entera** — `npm run qa:sale-rollback`,
  desde el 2026-11-02 y **parada dura en cada lanzamiento**. `registrarVenta`
  escribe la venta en cuatro pasos y, si uno falla, borra del todo lo que ya
  había escrito. Ese camino nunca lo había recorrido ninguna suite, y desde la
  migración `180` la base **rechaza borrar del todo** cualquier fila de dinero
  de más de 10 minutos: un deshacer que dejara de funcionar dejaría al cliente
  debiendo una venta que la pantalla dio por fallida, y el tendero la volvería
  a registrar. La suite provoca el fallo de verdad —en el pago, y en el segundo
  fiado de una venta de dos monedas— con el disparador de la migración `181`,
  que **existe solo en dev** y salta ante la descripción «QA PROVOCAR FALLO»;
  luego lee en la base que no quedó ni la venta, ni sus líneas, ni el fiado ya
  escrito, ni cambio de saldo, y que al cliente se le puede seguir vendiendo.
  **Necesita `npm run dev` corriendo.** Si su control 0 falla, la `181` no está
  en dev y todo lo demás sería un verde falso.
- **El MOSTRADOR no puede quedar fiado.** Es el cliente que la app crea sola
  para una venta sin cliente; si pudiera deber, habría una deuda a nombre de
  nadie. `qa:venta-accion` lo prueba, pero mira también la lista de clientes:
  «Mostrador» aparece ahí (`CT-125`), con saldo siempre cero.

### El costo del día y las lecturas completas

Desde el 2026-11-06. **Las dos necesitan `npm run dev` o la rama dev, y son parada
dura si el diff toca la venta, Reportes o el puntaje.**

- **`npm run qa:costo-congelado`** (migración `194`, 35 controles, necesita el
  servidor). Vende de verdad, sube el costo y lee Reportes como el dueño: la
  ganancia no se puede mover. Si esta suite se pone roja, cambiar un costo vuelve a
  reescribir meses pasados, sin error y con una cifra creíble.
- **`npm run qa:lecturas-completas`** (`PL-35`, 14 controles). Compara el puntaje de
  la lista con el de cada ficha en un negocio de 1.500 movimientos. Sale de que la
  API corta en 1.000 filas sin avisar.

### El PEDIDO que se vuelve venta — `npm run qa:pedido-registro`

**Y los bordes de ese flujo tienen su propia guía: `REGISTRO-DE-PEDIDO-BORDES.md`
en la raíz del repo.** Esta sección dice qué suite correr; esa guía dice qué
abrir en el navegador y qué puede salir mal, borde por borde, con su peor
escenario — incluido lo que ninguna suite ve. Si el diff toca el flujo de
registrar un pedido, se lee entera antes de tocar el navegador, y el paso 3 de su
sección 5 es el guion de lo manual.

Desde el 2026-10-25. **Necesita `npm run dev` corriendo.** Dieciséis controles,
escribe solo en dev y se limpia solo.

`registrarPedidoComoVenta` es el único sitio donde un pedido del catálogo se
convierte en dinero, y hasta que existió un pedido y el libro eran dos cosas sin
relación. Lo que vigila esta suite —y ninguna otra puede, porque viven en otras
tablas— es: que se cobre el **precio sellado** que el cliente vio y no el del
catálogo de hoy; que una línea cuyo producto ya no existe **se excluya y vuelva
nombrada**, no contada; que el pedido quede sellado con su `sale_id` y no se
pueda registrar **dos veces**; que el pedido de otro dueño **no se encuentre**; y
que el cliente que nace del flujo nazca con su documento en dígitos y marcado
como confirmado por el tendero.

**Corre como el DUEÑO**, con su propia cookie de sesión, no con la clave de
servicio — así que una política o un `grant` que falten salen aquí. Es la lección
de la migración `108`, que dejó `catalog_orders` sin grants mientras
`qa:pedidos` pasaba 14 de 14.

**Y es la red de `CT-147`**: ese rediseño cambia la ENTRADA de la acción —el
cobro pasa de ser por producto a ser por moneda—, no sus resultados. Cuando se
haga, lo que se actualiza es `pagoDeLinea()`, una función; si alguna de las
dieciséis filas se pone roja al terminarlo, el rediseño se llevó por delante algo
que no tenía que tocar.

**COLOMBIA TIENE SU PROPIA FIXTURE Y NO ES OPCIONAL.** `sale_payments` y
`sale_lines` escriben el libro colombiano como `'COP'` y `movements` lo
escribe como `NULL`. Cruzar esas dos columnas en bruto no casa nunca, no
excluye nada, y **le da a cada fiado colombiano con abono inicial una fila
fantasma de contado en la pantalla de su propio cliente** — su deuda listada
dos veces, una como debida y otra como ya pagada. Casi sale así el
2026-10-20, y **ninguna prueba de dev lo habría cazado**, porque no había ni
una venta de un negocio colombiano. Por eso existe **`npm run qa:colombia`**.

### Un dato NUEVO de una transacción se comprueba en una venta DE CONTADO

Añadido el 2026-10-24, después de entregarlo mal. Es la misma razón que abre
esta sección, llevada un paso más allá: **una venta pagada entera no escribe
ni un movimiento**, así que cualquier dato nuevo que se enseñe «de una
transacción» tiene que vivir en `sales`, no en `movements`.

Qué costó: el código de transacción se añadió a la pantalla de éxito leyéndolo
por el camino del abono. Funcionaba en una venta fiada y devolvía vacío en una
de contado — que es justo la mitad del dinero que esta sección existe para
cubrir. La columna estaba bien desde el primer día (la migración `147` la puso
en las dos tablas); lo que faltó fue probarlo en el caso sin movimiento.

**La comprobación, y son tres ventas, no una:**

| Caso | Qué lo hace distinto |
|---|---|
| Venta **fiada** | Escribe cargo. Es la que siempre se prueba |
| Venta **de contado** | **Cero filas en `movements`**. El dato sale de `sales` o no sale |
| Venta de **mostrador** | Sin cliente, así que sin ficha de comprador ni botón «Ver ‹nombre›» |

Vale para cualquier dato, no solo el código: una fecha, una etiqueta, un
importe. Si se enseña en la pantalla de una transacción, se abre una venta de
contado antes de darlo por puesto.

## 2c. El chip de estado del cliente

Desde la migración `134`. **`npm run qa:estado`**, trece controles.

Lo que hay que entender para leer sus resultados: el chip sale del fiado **más
vencido**, no del más antiguo, y entre vencidos manda uno **con** plazo si lo
hay. Antes salía del más antiguo, y un fiado pequeño todavía en plazo apagaba
la alarma de uno grande vencido hacía meses — medido con control, un cliente
de 100 días que nunca abonó, con $50 al día y $400 vencidos hacía 73, salía
«Dentro del plazo».

**La mitad de los controles de esa suite SON controles**, y esa es la parte
que no se puede quitar: que un fiado al día siga siendo «Dentro del plazo»,
que si ningún vencido tiene plazo la etiqueta siga siendo «Sin plazo», y que
un fiado al día no se cuele por delante de uno vencido. Sin ellos, «arreglar»
el chip poniendo a todo el mundo en rojo pasaría la prueba.

## 3. Per-currency (VE owner) flows

- New movement (manual entry, "Registrar movimiento"): `currency` actually
  gets set to USD or EUR — never silently null. This exact class of bug
  has shipped twice before (stale-session default, and the photo-import
  path never setting currency at all) — treat this as high-risk on every
  release that touches `resolveMovementRateSnapshot`,
  `app/(app)/dashboard/actions.ts`, or `app/(app)/import/actions.ts`.

  **Run `npm run qa:currency` — it asserts this invariant against real dev
  owners in seconds, and writes nothing.** It checks that a CO owner always
  resolves to a null currency whatever the form submits, that a VE owner
  with no currency is **rejected** rather than defaulted, and that no
  existing row sits in the wrong ledger. Added 2026-09-11 alongside the fix
  for the latent bug that made this possible: `getOwnerRateContext` returned
  the same `null` for "owner is CO" and "owner is VE but there is no stored
  rate", so a transient failure to read the BCV rate would have filed a
  Venezuelan owner's fiado in the COP ledger. Audited at the time in both
  environments — zero rows affected, the trap was armed and had not fired.
- **Rejection telemetry — only when the diff touches it, and once in
  production the first time `050_movement_rejections.sql` runs there.** Not
  every release: this is the "don't run the checklist blindly" rule applied to
  itself. Re-check whenever the diff touches
  `lib/movement-rejection.ts`, `record_movement_rejection()`,
  `admin_metrics_health()`, or either of the two rejection branches in
  `resolveMovementRateSnapshot`.

  `npm run qa:currency` CANNOT cover this. The function reads `auth.uid()`,
  which is null under the service-role key every `qa/` script uses, so it
  returns early without inserting and a broken function would look identical
  to a working one. Worse, `recordMovementRejection()` swallows its own errors
  on purpose — a failure to record a rejection must never break the owner's
  registration — so nothing surfaces anywhere. **Telemetry that has never
  fired is telemetry you don't know works**, and this is the one piece that
  tells us whether the currency guard is refusing real owners.

  Run this in the SQL editor of the environment being checked, with any real
  owner's uuid. It impersonates that owner's session, writes both rejection
  kinds, reads them back, and rolls the whole thing away:

  ```sql
  begin;
  set local role authenticated;
  set local request.jwt.claims = '{"sub":"<owner-uuid>","role":"authenticated"}';

  select public.record_movement_rejection('ve_sin_moneda', 'movimiento', null, 50, null, 1);
  select public.record_movement_rejection('pais_desconocido', 'import', null, null, 'USD', 23);

  reset role;   -- imprescindible: un dueño no puede hacer SELECT en esta tabla

  select owner_id, reason, source, amount, attempted_currency, rows_affected
  from public.movement_rejections
  order by created_at;

  rollback;
  ```

  Two rows, both carrying the uuid you passed in the claims — which is the
  point: `owner_id` comes from `auth.uid()` inside the function, never from a
  parameter, so an owner cannot forge another's telemetry. Zero rows means the
  chain is broken. And the `reset role` is not a detail: without it the SELECT
  fails with `42501 permission denied`, which is itself the proof that the
  table is unreachable to an owner — RLS on, zero policies, zero grants, both
  doors are SECURITY DEFINER functions.

  Verified this way in dev on 2026-09-11, alongside a full browser pass:
  manual movement writes `created_by` from code (not the 049 backfill), and a
  mixed libreta stamped USD rows at 832.4883 and the EUR row at 968.06734453 —
  the per-currency snapshot loop in `confirmImport`, which until then had never
  run with two entries.
- Photo-import ("libreta") flow: imported movements for a VE owner also
  get a real currency, not null.
- `client_summary.balance_usd` / `balance_eur` reflect the actual sum of
  each currency's movements — spot-check one client with real data.
- The exchange-rate strip and calculator render for a VE owner, and the
  "Calcular" drawer/popover opens correctly (mobile drawer vs. desktop
  popover, per screen size).
- Signup's "País" field: still defaults correctly, still syncs the
  WhatsApp dial code, "Mi negocio" still renders País/rate-mode disabled
  (not editable) post-signup.

## 3b. WhatsApp templates — run both scripts, they check different things

Only when the diff touches `lib/whatsapp/`, `app/api/cron/whatsapp*`, or a
`whatsapp_destinatarios_*` function — and **always** when a new Meta template
is approved, whether or not any code changed, because the template is the half
that lives outside this repo.

- **`npm run qa:pausados`** — the recipient and the routing. Who enters the
  list, which template they'd get, and that anon cannot call the functions.
  Writes nothing.
- **`npm run qa:plantillas`** — what goes *inside* the envelope: the body
  parameters Kapso would receive, by name and in order, for every owner
  template. It runs the real senders with `fetch` intercepted before Kapso,
  so zero messages leave. It **does write** reservation rows in dev — on
  purpose, so the 067 gate is exercised too — and deletes exactly the rows it
  created, by id.
- **`npm run qa:security-alerts`** — the same envelope check for the two
  security alerts, `new_device_login_alert` and `account_change_alert`
  (`PL-40`): it runs the real sign-in and account-change functions with the
  switches on and `fetch` intercepted, and compares body parameters and the
  «No fui yo» button with `qa/plantillas-esperadas.mjs`. Run it whenever the
  diff touches `lib/security/`, `lib/whatsapp/` or either switch is about to
  be turned on in production. Writes one throw-away business in dev and
  removes it.
- **`npm run qa:session-device`** — the proxy, over plain HTTP with a real
  session cookie: an open session leaves the account's FIRST device in
  silence, a second browser is not made known, and the app's background
  requests ask nothing (`PL-40`). **Needs `npm run dev`**, like `qa:attack`.
  Run it whenever the diff touches `lib/supabase/middleware.ts`, `proxy.ts`
  or `lib/security/`: that file is in front of every screen of the app.

**Both, not one.** On 2026-09-28 `qa:pausados` was green, 5 of 5, while a bug
would have left every paused owner with no message at all: the template was
chosen correctly and the recipient parameter carried the *other* template's
name. Meta rejects a parameter a template does not declare, so the send fails
whole — and silently, since nothing surfaces to the owner. It was found by
reading the diff against `../docs/WHATSAPP-PLANTILLAS.md`, not by running
anything. `qa:plantillas` exists so that stops depending on someone doing that
comparison by hand.

The expected parameter names live in that script's `ESPERADO` table, copied
from the templates Meta has approved. When a new template ships, add its row
there — the script's job is to notice when the code and the approved template
drift apart, which it cannot do for a template it has never heard of.

## 3c. El catálogo, el carrito del cliente y el pedido — el recorrido entero

Solo cuando el diff toca `app/c/`, `app/s/`, `components/public/`,
`lib/products/`, `lib/cart/`, `lib/orders/` o una migración de `products`,
`catalog_*` u `orders`.

**ESTO ES UN RECORRIDO DE UNA PERSONA, NO CUATRO SUITES SUELTAS.** El cliente
abre un enlace, mira productos, llena un carrito, manda un pedido, y el
tendero lo recibe en su pantalla. Cada tramo tiene su suite y además hay que
andarlo entero una vez: las suites prueban las reglas, el recorrido prueba que
los tramos se enganchan.

### Las suites, y qué cubre cada una

- **`npm run qa:orden`** — **la importante, y es de seguridad, no de
  producto.** `create_catalog_order` es la ÚNICA escritura de Sevenz que no
  tiene detrás ni una sesión ni una fila que ya existiera: la llama un
  visitante anónimo por un enlace hecho para circular. Le intenta colar
  productos de otro dueño, sin publicar y de la papelera; comprueba que el
  precio salga de la ficha y no de quien llama; que un pedido sin nombre o sin
  documento no entre; que una línea mala deshaga la orden entera; y que el
  tope por minuto frene.
- **`npm run qa:carrito`** — lógica pura. El caso que no existe en ninguna
  otra pantalla: fusionar dos veces el mismo producto **cambia su precio**,
  porque el escalón depende de la cantidad total. También que quitar una línea
  deje la otra y que el contador sume cantidades y no líneas.
- **`npm run qa:precio-publico`** — qué precio ve el cliente según cuánto
  pide. Lógica pura.
- **`npm run qa:catalogo-enlace`** — qué entra en el enlace y qué no: el
  publicado al detal, el publicado solo al mayor, el no publicado, el de la
  papelera, y el tope de 8 de la franja.
- **`npm run qa:catalogo`** y **`npm run qa:productos`** — el catálogo, el
  enlace único por negocio y los candados de precio.
- **`npm run qa:catalogo-regresion`** y **`npm run qa:catalogo-bordes`** — los
  bordes del catálogo público.
- **`npm run qa:pedidos`** — el lado del TENDERO: el contador de sin atender,
  que atender marque una sola fila, que atender dos veces no baje el contador
  dos veces, y que el pedido de un negocio no salga filtrando por otro dueño.
  **Lee como el DUEÑO, con su sesión**, que es lo que le faltaba a la `108` y
  costó la pantalla entera (ver más abajo).

### El recorrido, en el navegador y a 375px

Una vez por lanzamiento que toque esta zona, de punta a punta:

1. **El enlace del catálogo** (`/c/[token]`): salen los productos publicados y
   solo esos, con el precio del escalón que corresponde.
2. **Un producto**, con su foto y su precio.
3. **El carrito**: añadir, cambiar cantidad **escribiéndola con el teclado**,
   quitar una línea. Si el producto tiene escalón, la cantidad cambia el
   precio y eso tiene que verse.
4. **Mandar el pedido**: nombre, documento y WhatsApp. Sin nombre o sin
   documento no entra.
5. **La franja «Productos» del enlace de saldo** (`/s/[token]`): tocar una
   tarjeta abre el catálogo del mismo negocio. Los dos enlaces llevan **tokens
   distintos** —uno del cliente, otro del negocio— y el puente lo resuelve el
   servidor; si se rompe, el cliente se queda sin forma de llegar.
6. **La pantalla de Pedidos del tendero**: el pedido llegó, el contador lo
   cuenta, y se abre el detalle con sus líneas y su total.

   **«Marcar como atendido» YA NO EXISTE** --se borró el 2026-10-25 con el
   concepto de «pedido atendido», decisión del dueño: *«registrar lo da por
   atendido»*--. Lo que baja el contador es REGISTRAR el pedido, que es el
   recorrido de la sección siguiente.

### Dos cosas que ya fallaron aquí y conviene no redescubrir

**Una política correcta sin grant no se consulta siquiera.** La `108` creó
`catalog_orders` con RLS y una política perfecta y sin conceder nada a
`authenticated`: cada lectura del tendero murió con `42501`, la pantalla de
Pedidos decía «todavía no te ha llegado ningún pedido» con tres pedidos
dentro, y `qa:pedidos` pasaba 14 de 14 en ese mismo momento, porque corría con
la clave de servicio. Lo arregló la `116`. Por eso esa suite **lee como el
dueño** y por eso los grants se escriben al lado de la política.

**Y los fallos de `qa:orden` no se ven desde ninguna pantalla.** Una orden con
un precio manipulado le llega al tendero con la misma pinta que una buena. La
comprobación de que la regla del escalón de la base y la de TypeScript
coinciden es lo único que caza una divergencia que enseñaría un precio al
cliente y guardaría otro **sin un solo error en ninguna parte**.

**«Registrar pedido» YA ESTÁ CONSTRUIDO** desde el 2026-10-25, y esta línea
decía lo contrario hasta el 2026-10-26: *«no es un olvido: lo que haría es
`CT-70`, que no está construido»*. Era verdad y dejó de serlo, que es
exactamente como una lista de comprobación empieza a mandar a buscar cosas que
ya no son. Su recorrido es el de aquí abajo.

### REGISTRAR UN PEDIDO COMO VENTA — el happy path es el mínimo

**El criterio lo fijó el dueño el 2026-10-26**: *«como mínimo los del happy
path deberían ir, todos los happy paths de cada funcionalidad deberían ir como
mínimo»*.

Y la razón por la que un happy path merece sitio en una lista que por lo demás
está llena de bordes: **es lo único que un cambio no puede romper sin que
importe**. Un borde roto afecta a un caso raro; el camino bueno roto afecta a
todos los pedidos de todos los negocios, y es el primero que nadie prueba
porque se da por hecho que funciona. Los cuatro de abajo son los cuatro
recorridos que de verdad ocurren todos los días.

**Antes de esto corren las suites** --`qa:pedido-registro` (53 controles),
`qa:pedidos`, `qa:aviso-mala-paga`, `qa:sello-del-pedido`,
`qa:barra-de-abajo`, `qa:lineas-borradas`-- que están en la sección 2b y en
la 6b. Lo de aquí es lo que **ninguna suite puede ver**: la
pantalla.

**Y el detalle entero de los bordes vive en `REGISTRO-DE-PEDIDO-BORDES.md`**,
en la raíz del repo: 48 bordes con su peor escenario. Esta lista es el mínimo;
ese documento es lo que se lee cuando el diff toca el flujo.

#### Los cuatro happy paths, en el navegador y a 375px

1. **UNA moneda, de contado entero.** Pedido → «Registrar pedido» → `1/3
   Confirmar` → `2/3 Pago` (De contado) → `3/3 Información del cliente` →
   «Registrar y finalizar».
   - Los pasos dicen `1/3 · 2/3 · 3/3`, **no** `2/4`.
   - La flecha de atrás del `1/3` lleva al detalle del pedido.
   - Al terminar, **el cliente no debe nada**: una venta pagada entera no
     escribe ni una fila en `movements` (sección 2b).
   - El pedido queda «Registrado: ‹fecha›» y sale de la campana.

2. **DOS monedas, una fiada y otra de contado.** Es el recorrido más largo y
   el que más piezas toca.
   - Primera pasada: `1/4 Pedido · 2/4 · 3/4 · 4/4`.
   - Segunda: `1/3 · 2/3 · 3/3` **sin volver a pedir el cliente**, con su
     tarjeta arriba y el lápiz para corregirlo.
   - Al final, **DOS ventas y UNA sola ficha de cliente**. Dos fichas para la
     misma persona parten su historial en dos que no vuelven a juntarse.

3. **Editar la cantidad de una línea.** «Editar pedido» → cambiar la cantidad
   → «Agregar».
   - La tarjeta de detrás, el «Total a pagar» y el botón «Pagar $…» tienen que
     decir **lo mismo**. Es la cifra con la que se cobra.
   - Si la cantidad cruza el mínimo de mayoreo, el precio BAJA y eso se ve.

4. **Teclear el pago en BOLÍVARES.** La cifra que vuelve en el historial y en
   la ficha de la transacción es **la tecleada**, no una reconversión.
   Bs. 100.000 reconvertidos salen Bs. 100.001,87 (sección 6b).

#### Y las tres paradas duras que se arreglaron el 2026-10-26

Las tres eran defectos medidos en dev, las tres están cubiertas por suite, y
las tres se miran igualmente en pantalla una vez porque **lo que fallaba no era
la base: era la puerta**.

| Qué | Cómo se comprueba | Qué pasaba antes |
|---|---|---|
| Un pedido **descartado** no se registra | `qa:pedido-registro` 16a-16d · y abrir su URL de `/registrar` a mano | Se registraba entero. El cliente quedaba debiendo por un pedido que la app decía descartado |
| El aviso de **«Mala paga»** | `qa:aviso-mala-paga` · y fiarle a uno marcado | Ninguna de las cuatro pantallas lo nombraba, y dos enseñaban la tarjeta VERDE «el cliente ya existe» |
| Quitar la moneda que falta **cierra** el pedido | `qa:pedido-registro` 17a-17e · y hacerlo en pantalla | El pedido quedaba pendiente PARA SIEMPRE y su único botón contestaba «Esa parte del pedido ya se registró» |
| **Borrar la venta** devuelve el pedido a pendiente, y **restaurarla** lo vuelve a sellar | `qa:pedido-registro` 18a-18f · `qa:sello-del-pedido` · y el ciclo entero en pantalla | El pedido se quedaba «Registrado» apuntando a una venta borrada, y el flujo se negaba a volver a entrar |
| Un pedido a medias **sobrevive** a que se abra otro | hacerlo en pantalla | El segundo pisaba el borrador del primero y la pantalla volvía al paso 1 sin una palabra |
| Con **varias fichas** del mismo documento, el paso del cliente PREGUNTA cuál | hacerlo en pantalla · control con un `?ficha=` inventado | El detalle decía «ya existe en varias» y dos pantallas después «no lo encontramos», con un formulario que creaba una ficha más |

**Y LOS DESCARTADOS SE TIENEN QUE PODER ENCONTRAR**, desde el 2026-10-26: el
chip de estado de la lista de Pedidos tiene un cuarto valor, **«Descartado»**,
y es el ÚNICO que los enseña. Dos comprobaciones y las dos importan:

- con el chip en **«Descartado»**, el pedido descartado sale, con su chip rojo
  tenue en la columna de estado;
- con el chip en **«Todos»** --que es la vista que se abre sola-- **NO sale**.
  Si saliera, el diálogo de descartar estaría mintiendo: le promete al tendero
  que el pedido «sale de tu lista de pedidos».

**El detalle del descartado**, que es donde el arreglo se puede romper sin que
nada falle: el pedido tiene que enseñar su chip **«Descartado»**, **no** el
botón «Registrar pedido», y su «⋮» tiene que ofrecer **«Restaurar»**. Si el
botón reaparece, el tendero entra en un BUCLE --lleva al `1/x`, que redirige al
detalle-- y nada en pantalla le dice por qué.

**Y el de mala paga tiene DOS puertas y las dos escriben la venta**: el paso
del cliente, y el **Pago** --que es quien registra en la segunda pasada de un
pedido de dos monedas, cuando el cliente ya está puesto--. Un aviso que solo
salga en la primera no sale nunca justo en el caso de dos monedas.

**Y EL CHIP «Mala paga» VA EN TRES TARJETAS**, también desde el 2026-10-26.
`qa:aviso-mala-paga` las vigila, y en pantalla se mira la tercera, que es la
que se olvida: la del **`1/x`** de un pedido de dos monedas, porque ahí el paso
del cliente se salta y el recuadro verde no pasa por delante de nadie. Las
otras dos son ese recuadro verde y el del detalle del pedido.

**EL CICLO DE BORRAR Y RESTAURAR SE MIRA ENTERO, y la segunda mitad es la que
importa**: `eliminarVenta` dessella el pedido, así que si `restoreMovement`
dejara de volver a sellarlo, restaurar devolvería la venta a la vida con el
pedido diciendo «pendiente» -- y el flujo lo dejaría registrar otra vez.
Después de restaurar, el detalle tiene que decir **«Registrado: ‹fecha›»** (con
fecha, no vacío: los guardias de las seis pantallas miran esa columna y no
`status`) y su `/registrar` tiene que rebotar.

**Y EL BORRADOR DE UN PEDIDO ES SUYO**: dejar uno a medias, abrir otro y volver
tiene que devolver al primero donde estaba. El control, que impide «arreglarlo»
quitando el reinicio: salirse al detalle **de ese mismo pedido** sí lo
reinicia, que es lo que el dueño pidió el 2026-10-26.

**Los dos controles no son opcionales**, y sin ellos «avisar siempre» pasaría
la prueba: un cliente **sin marca** no ve el diálogo, y un cliente marcado cuyo
pedido se paga **entero** tampoco --no se le está fiando nada--. Una alarma que
suena siempre se deja de leer, y detrás de ella se dejan de leer las demás.

## 4. Public, unauthenticated surfaces

- The public client balance page (`/s/[token]`) — easy to forget since
  it's not behind login. Confirm it still renders for both a COP and a VE
  client, and that `get_shared_balance()`'s returned shape actually
  matches what the page destructures (a function signature change here is
  a silent breakage, not a build error).

**`npm run qa:parity` comprueba ese contrato en segundos**, para un cliente CO
y uno VE, y además que la página no filtre documento ni detalles de pago.
**`npm run qa:grants`** comprueba que `anon` siga sin poder leer las tablas
por su cuenta.

### Y desde el lanzamiento del 2026-10-21 esa pantalla enseña cuatro cosas más

Ya no basta con «sigue dibujándose». El cliente ve ahora lo mismo que el
dueño, y cada pieza llega por `get_shared_balance`, que es `security definer`
y arma su JSON campo a campo: **un valor que esa función no nombre no existe
para el cliente**. Por eso cada una de estas costó su propia migración, y por
eso un fallo aquí se ve como «falta un dato», nunca como un error.

- **Sus ventas de CONTADO** (migración `131`). Antes el cliente pagaba entero,
  se llevaba la mercancía, abría su enlace y su compra no estaba — mientras el
  tendero sí la veía. Dos personas mirando la misma cuenta y leyendo cosas
  distintas es justo lo que Sevenz existe para evitar.
- **Los abonos de cada fiado y lo que ese fiado todavía debe** (`128`). Se
  resuelven contra la tabla entera y no contra los 50 movimientos que viajan:
  una lista incompleta de los pagos de alguien no es un detalle que falta, es
  una acusación.
- **Lo abonado al comprar** (`129`), que vale **cero** cuando no hubo abono y
  el cero se dibuja.
- **La tasa sellada de cada abono** (`133`): «Bs. … al día del abono», la del
  día en que ese dinero cambió de manos y nunca la de hoy.

Comprueba también que **el cliente NO vea acciones de dueño**: ni el menú de
tres puntos, ni «Editar abono», ni «Eliminar abono». Y que el historial del
cliente enseñe lo mismo que el del dueño — sin abonos sueltos, con el «Por
cobrar» de cada fiado.

**EL CASO COLOMBIANO SE MIRA APARTE, SIEMPRE**: ver la sección 2b. El cruce de
`'COP'` contra `NULL` daba una fila fantasma de contado por cada fiado con
abono inicial, en la pantalla del propio cliente, y ninguna prueba de dev lo
habría visto.

## 4b. What this change makes false elsewhere

Ask one question, every release: **does this make something we already wrote
untrue?** Not "should we write a new page" — that is usually no, and it is a
different check. Only the first one catches contradictions.

Four surfaces, all in the `Web/` repo, which **deploys separately from the
dashboard**:

| Surface | Where | Re-read when the diff… |
|---|---|---|
| Preguntas frecuentes | `Web/components/landing/faq.tsx` | changes what the product does, costs, or requires |
| Soporte | `Web/lib/soporte.ts` | changes a screen, a button name, or the steps to do something |
| Términos y condiciones | `Web/app/terminos-y-condiciones/page.tsx` | changes limits, plans, prices, or what the owner may do |
| Política de privacidad | `Web/app/politica-de-privacidad/page.tsx` | stores something new, shares it with anyone, or keeps it longer |

The legal pair fails the most quietly and costs the most. Nothing in the
codebase complains when a feature starts storing client photos in a public
bucket, adds an analytics provider, or records who wrote each movement — but
each of those is a paragraph in the privacy policy, or should be. Check it
against what the feature actually does, not against what it was called.

**Added 2026-09-13, after it happened.** The dashboard began asking owners to
install Sevenz on their phone while the FAQ on the same product's home page
answered *"No tienes que instalar nada"*. Both sentences were written in good
faith, months apart, and the contradiction was caught by accident while adding
an unrelated FAQ entry — not by any check. That is the gap this section closes.

**The legal pair also carries a date.** If the `Web/` diff changes any sentence
of the Política or the Términos, its `updated="…"` must be the day this release
goes to production — and re-checked on launch night if the launch slipped. A
page whose text changed and whose date did not is a stop for that page: fix the
date on the release branch. Owner's rule of 2026-11-09, written in CLAUDE.md
(«Una página legal que cambia lleva la fecha del día en que se PUBLICA»).

If a surface needs an edit, say so in the report and remember it is a **second
merge**: a dashboard release does not publish the website.

## 4c. El saldo es la suma de los movimientos — en los DOS entornos

**Parada dura. Si esto no cuadra, no se lanza.**

`client_summary` es una VISTA que lee el `running_balance` de la ÚLTIMA fila
viva de cada moneda. O sea que el saldo no se calcula al mirarlo: se arrastra
fila a fila desde la primera que se escribió. Cualquier escritura que rompa esa
cadena deja un número **plausible y falso** en la ficha del cliente, en Cartera
y en el enlace que el cliente abre — y nada falla, nada se pone rojo, nadie se
entera hasta que un cliente discute su cuenta.

**En dev**, desde `dashboard/`:

```sh
npm run qa:saldos
```

Recorre todos los clientes, suma sus movimientos vivos y lo compara con lo que
la app enseña. No escribe nada. Si falla, dice qué clientes y si tienen
repartos, que es la pista de por dónde empezar.

**En producción** (`rabmiyqodnvnrwiartuj`), con esta consulta de SOLO LECTURA:

```sql
with suma as (
  select m.client_id,
         coalesce(m.currency, 'COP') as libro,
         sum(case when m.type = 'charge' then m.amount else -m.amount end) as real_sum
  from public.movements m
  where m.deleted_at is null
  group by m.client_id, coalesce(m.currency, 'COP')
),
ensenado as (
  select client_id, 'COP' as libro, balance     as valor from public.client_summary_all
  union all
  select client_id, 'USD',          balance_usd       from public.client_summary_all
  union all
  select client_id, 'EUR',          balance_eur       from public.client_summary_all
)
select c.name,
       e.libro,
       e.valor                              as ensena,
       coalesce(s.real_sum, 0)              as suma_real,
       round(e.valor - coalesce(s.real_sum, 0), 2) as diferencia
from ensenado e
join public.clients c on c.id = e.client_id
left join suma s on s.client_id = e.client_id and s.libro = e.libro
where abs(e.valor - coalesce(s.real_sum, 0)) > 0.005
order by abs(e.valor - coalesce(s.real_sum, 0)) desc;
```

**Cero filas = todo cuadra.** Cualquier fila es un cliente al que la app le
está enseñando un saldo que no es.

**Si aparece alguna**, la reparación es recalcular la cadena de ese cliente.
Eso SÍ escribe, así que va con el permiso explícito del dueño y cliente a
cliente, nunca en bloque a ciegas:

```sql
select public.recalc_client_running_balance('<client_id>');
```

### De dónde salió esta sección, que es lo que explica su dureza

Añadida el 2026-10-23. El dueño preguntó si un cambio de SIGNO —el «+» de un
fiado pasando a «−»— podía alterar las cuentas. No podía: son dos caracteres
literales en JSX. Pero la comprobación que lo demostraba encontró **un saldo
real descuadrado en dev**: un cliente sumaba 0,00 en dólares y la app enseñaba
1,14.

La causa fue `registrar_abono_repartido` escribiendo varias líneas en una
transacción sin recalcular: dentro de una transacción `now()` es el instante de
la TRANSACCIÓN, así que todas las líneas comparten `created_at` y el desempate
del disparador cae en un uuid aleatorio. La migración `142` lo arregla.

**La lección que generaliza, y por eso esto es una parada y no un consejo:** el
fallo no era del reparto, era de **quien escribe varios movimientos en una
transacción y no llama a `recalc_client_running_balance`**. Hoy los escritores
así son dos —`import_libreta`, que sí recalcula desde la `075`, y el reparto,
que no lo hacía— y mañana habrá un tercero. Una comprobación del reparto habría
cazado ESTE caso; esta comprobación caza la REGLA.

Y se mira en producción **aunque el diff no toque nada de esto**: el síntoma no
es un error, es un número creíble, así que la única forma de saber que no está
pasando es preguntarlo.

## 4c2. La cartera grande se lee a tiempo — PARADA DURA

**En cada lanzamiento, toque lo que toque el diff.** Decisión del dueño del
2026-12-28: *«qa:cartera-grande: hazlo parada fija del checklist»*.

En dev, desde la rama release:

```sh
npm run qa:cartera-grande
```

Arma, si falta, un negocio de 300 clientes con 8 movimientos cada uno y lee sus
saldos **como el dueño**, igual que Inicio, Clientes, la venta, Reportes y Malas
pagas. Cuatro controles: el dueño ve sus 300 clientes; Inicio y Reportes leen en
menos de 2.500 ms (la mediana de tres lecturas); y en Malas pagas la vista y el
conteo por `clients` dan el mismo número.

- **Corre SOLA.** Mide tiempo: otra suite a la vez la pone en rojo en falso.
- **Deja el negocio armado** para la siguiente pasada. Al terminar el checklist
  se borra con `node qa/cartera-grande.mjs --clean`.
- **Si sale roja, no se lanza**, y el tope no se sube para que pase. Son 2,5 s en
  dev porque la base corta a los 8 s en producción y varias pantallas leen a la vez.
- **Se corre aunque el diff no toque saldos.** El costo sale de las reglas de
  lectura de `movements` y de la vista `client_summary`, y una migración que no
  parece tener que ver lo cambia.

**Por qué es parada.** El 2026-12-28 la `v0.23.0` dejó la cartera de una dueña con
277 clientes en «Por cobrar $0,00» en producción, y su checklist había pasado 119
suites. Todas leen con la clave de servicio, que se salta las reglas de lectura, o
con negocios de pocos clientes. Medido ese día en producción, la misma lectura
tardaba 0,24 s como administrador y 2,1 s como la dueña: ninguna suite podía verlo.
Es la regla de CLAUDE.md «A `qa/` script runs as the service role. The owner does
not», aplicada al tiempo en vez de al permiso.

**Lo que no cubre**: producción, y un negocio mayor (`CARTERA_CLIENTES=600 npm run
qa:cartera-grande` arma uno de 600; el costo crece con los clientes, ficha `PL-54`).

## 4d. Lo que el dueño ve nuevo, ¿lo ve el cliente?

**Pregunta fija de todo lanzamiento que añada un dato a una pantalla del
dueño.** Añadida el 2026-10-24 después de que el mismo fallo costara **cuatro
migraciones en dos días**: `148`, `149`, `151` y `152`.

Las cuatro son la misma historia. Se añade algo del lado del tendero —el
código de la transacción, los bolívares que tecleó, el código del fiado
relacionado, el abono del momento de la compra—, se prueba en su pantalla, se
ve perfecto, y el cliente sigue viendo lo viejo.

**La causa es estructural y no se va a arreglar sola.** `get_shared_balance()`
es `security definer` y arma su JSON **campo a campo**: lo que esa función no
nombre, para el cliente no existe. No hay error, no hay hueco en la pantalla,
no falla ninguna suite. Simplemente dice menos — y la ficha que el cliente
abre deja de parecerse a la que el tendero tiene delante, que es lo único que
este producto promete.

**Cómo se comprueba, y abrir las dos seguidas no es opcional:**

1. Lista los campos que el diff añade a una pantalla del dueño.
2. Por cada uno, `grep` en `supabase/` por la **última** definición de
   `get_shared_balance` y confirma que lo nombra. Si no, falta migración.
3. Abre **la misma ficha** en las dos vistas, una detrás de otra, y compáralas
   cifra a cifra. `npm run qa:parity` comprueba la forma del contrato, no que
   los campos nuevos estén dentro.

**Y la respuesta no siempre es «igual».** Son tres, y es la regla de
`CLAUDE.md` sobre la vista del cliente aplicada aquí: *igual* (el código, los
bolívares tecleados), *con variante* (el chip de estado va en las dos, pero el
payload del cliente llega recortado a 50 movimientos, así que replicarlo tal
cual daría un estado falso en un historial largo) o *no aplica* (registrar una
venta, repartir un abono). Las tres se escriben en el informe; decirlo cuesta
una línea.

## 4e. Nada fijo puede tapar el último botón

**Se mide en toda pantalla que el diff toque y termine en botones.** Añadida el
2026-10-24, y el motivo de añadirla es más importante que la comprobación: la
regla ya existía en `CLAUDE.md` desde el 2026-10-22 y **no se corrió ni una vez
en los dos lanzamientos siguientes**, porque este checklist no la pedía. Lo que
se recorre es esta lista.

Al correrla por fin aparecieron **cuatro botones** en dos pantallas de éxito, y
tres de ellos no estaban tapados a medias: **no se podían pulsar**.

**Son DOS elementos fijos, no uno, y ese fue el fallo.** El flotante
«Registrar» se midió porque el dueño lo señaló con una captura; la barra de
navegación no, porque nadie la señaló. Ocupa 723-812 a 375px y se lleva por
delante cualquier botón que caiga ahí.

**Y no basta con comparar rectángulos: hay que preguntar quién está encima.**
Un botón puede no «solapar» por unos píxeles y aun así estar debajo de algo
pintado:

```js
const r = ultimoBoton.getBoundingClientRect();
const encima = document.elementFromPoint(
  Math.round(r.left + r.width / 2),
  Math.round(r.top + r.height / 2),
);
ultimoBoton.contains(encima) || encima === ultimoBoton   // ← false = botón muerto
```

**Sin desplazar la página.** Lo fijo no se mueve y el contenido sí, así que
bajar despeja los botones y esconde el fallo. El caso roto es el de reposo, que
es donde el tendero los encuentra.

**Y una pantalla cuyo alto depende de los datos se mide TRES veces, no una.**
Esto es lo que hizo que la medición anterior diera «limpio» y se escribiera
como verdad general: el resumen de una venta se midió con una venta **fiada**
—la más larga— y salió despejado, mientras la de **contado con comprador**
caía dentro de la banda. El que rompe es el caso de en medio, no un extremo:

| Forma | «Compartir» | Banda del flotante | |
|---|---|---|---|
| Venta fiada | 731-771 | 652-708 | limpio |
| Venta de contado | **667-707** | 652-708 | **solapa** |
| Venta de mostrador | 481-521 | 652-708 | limpio |

### Y SE MIDEN TODOS LOS BOTONES DE LA PANTALLA, no el último ni el señalado

**La tabla de arriba solo lista «Compartir», y por eso esta sección volvió a
dar «limpio» el 2026-10-25 mirando el botón equivocado.** La pantalla de venta
registrada tiene DOS botones propios, y el que estaba roto era el segundo:

| Botón | Rectángulo | Barra fija | |
|---|---|---|---|
| «Compartir» | 667-707 | 723-812 | vivo ✓ (es el que se arregló el 2026-10-24) |
| **«Ver ‹nombre›»** | **723-763** | 723-812 | **MUERTO** |

Tocarlo abre **Reportes, Catálogo o Clientes** según dónde caiga el dedo —
medido en tres puntos del botón. Es `CT-148`.

**Así que la comprobación es sobre el conjunto**, y el filtro es «propio de la
pantalla», no «el último»:

```js
const propios = [...document.querySelector('main').querySelectorAll('a,button')]
  .filter((b) => b.offsetParent !== null && !b.closest('nav'));
for (const b of propios) {
  const r = b.getBoundingClientRect();
  const e = document.elementFromPoint(
    Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2));
  console.log(b.textContent.trim(), b.contains(e) || e === b ? 'vivo' : 'MUERTO');
}
```

**Y un botón alcanzable desplazando sigue siendo un fallo.** El documento de
esa pantalla mide 938 con un viewport de 812, así que bajando 126px el botón
sale de debajo de la barra y funciona. No lo salva: en reposo no se ve **ni un
píxel** de él, la página parece terminar en el botón de arriba, y nadie se
desplaza buscando algo que no sabe que existe. Un botón escondido donde nadie
tiene motivo para mirar es, en la práctica, un botón que no está.

**Si hay que quitar algo fijo, antes se comprueba que quede salida.** Las dos
pantallas de éxito conservan la cabecera con «Abrir menú», así que quitarles la
barra no encierra a nadie. Importa sobre todo en la venta de mostrador: no hay
cliente, así que tampoco hay botón «Ver ‹nombre›», y sin menú el tendero se
quedaría sin ninguna salida.

**Por qué merece sección propia**: un botón medio tapado se lee como un
descuido estético y uno muerto como «le di y no hizo nada». Ninguno de los dos
síntomas se parece a la causa, y ninguna suite los ve.

## 4f. La Ayuda de la web contra este lanzamiento — `help-center-sync`

**En CADA lanzamiento del dashboard, y no solo cuando el diff «parece» de
pantallas.** Pedido por el dueño el 2026-11-03: *«La sección de ayuda debe
mantenerse actualizada con los flujos de cada funcionalidad, su paso a paso y
screenshots, así como incluir nuevos flujos, nuevas funcionalidades o eliminar
flujos o funcionalidades que ya no existan. En el QA checklist incluye la regla
que se debe revisar esa sección de ayuda contra el lanzamiento del app»*.

**Se corre el skill `help-center-sync`.** Compara el diff con
`Web/lib/soporte.ts` y sus capturas, y si algo cambió en lo que el tendero ve
—un rótulo, un paso, una pantalla nueva, una que desaparece— reescribe los
pasos y **vuelve a sacar las capturas**. No se apunta para luego: se hace en
este lanzamiento.

**Por qué es parada y no consejo.** El día que se escribió, la Ayuda describía
un formulario de abono que ya no existía y botones renombrados semanas antes, y
no tenía ni un tema de catálogo, pedidos o reportes. Ninguna frase era mentira
cuando se escribió. Una guía envejece en silencio, y quien se entera es un
tendero siguiendo pasos que no llevan a ninguna parte.

**Y es un SEGUNDO despliegue.** La Ayuda vive en `Web/`: un merge del dashboard
no la publica. Si el skill cambió algo, el informe lo dice y el lanzamiento de
`Web/` va detrás (sección 4b).

**La fila del informe nunca se omite**: dice qué temas se tocaron, o «ninguno»
con la prueba —qué archivos visibles toca el diff y que ninguno de sus rótulos
sale en `soporte.ts`—.

## 4g. Figma, Drive y Trello, caso por caso — PARADA DURA

Pedido por el dueño el 2026-11-04: *«Debe quedar figma y drive con documento final
de caso por caso. Sin dichos documentos se bloquea el lanzamiento a producción»*.
Y el mismo día: *«todo debe quedar documentado en el ticket de trello (drive con
link archivo de documentación y link de figma)»*. La regla entera está en
`CLAUDE.md`, «Toda decisión de interfaz queda en Figma, Drive y Trello, o no se
lanza».

**Por cada interfaz nueva o cambiada en este lanzamiento:**

1. **Sale del alcance de la sección 1**: todo archivo tocado en `app/(app)/**`,
   `app/s/**`, `app/c/**` y `components/**` que cambie lo que se ve.
2. **Está en la entrada de esta liberación en `../docs/LIBERACIONES.md`**, con su
   frame y su enlace de Drive.
3. **Su Figma coincide con la app.** Leer los textos de los frames y compararlos con
   la pantalla, no suponerlo.
4. **El documento es posterior al último cambio de copy.** Si no, hay que generarlo
   de nuevo. Los generados después del 2026-11-04 abren con su fecha de modificación
   y con la descripción dividida en problema planteado y solución, con la interfaz
   final; sin eso no cuentan como documento final.
5. **El ticket de la liberación la incluye.** Hay UN ticket por liberación,
   `Liberación vX.Y.Z · <de qué trata>`, con todos los enlaces de Drive y de Figma
   dentro, y junto a cada uno el problema planteado y la solución (decisión del dueño
   del 2026-11-04). Desde aquí no hay acceso a Trello: lo
   confirma el dueño, y mientras no lo haga la fila dice «sin comprobar» y se le
   sigue preguntando, también por los de liberaciones anteriores (decisión suya del
   2026-11-05). Su confirmación queda en `LIBERACIONES.md`, con la fecha.

**Si falta algo, esa interfaz no se lanza.** Se le dice al dueño cuál falta y qué
falta. **Quitarla del lanzamiento o darla por exenta es decisión suya.**

**El conector de Drive puede no ver el archivo**: el 2026-11-04 no encontró el
documento de las modales con la cuenta conectada. Si no se puede abrir, la fila del
informe dice «sin comprobar, lo confirma el dueño», nunca «pasa».

## 4h. El registro de liberaciones — PARADA DURA

La regla está en `CLAUDE.md`, «Toda liberación queda en `LIBERACIONES.md`».

**Antes de lanzar:**

1. **La entrada existe** en `../docs/LIBERACIONES.md`, con su versión, y cada
   funcionalidad que sale lleva problema, solución y enlaces. Un bug sin interfaz
   lleva al menos su nota de problema y solución.
2. **El último despliegue está registrado.** Compara
   `git log --first-parent -1 origin/main` con la `Base` de la entrada. Si `main` tiene
   un despliegue más nuevo que no está en el archivo, **es un arreglo sin anotar**:
   se escribe su entrada antes de seguir.
3. **El índice por funcionalidad** tiene una línea por cada funcionalidad que sale.

**Después de lanzar**, y sin esto el lanzamiento no ha terminado: las horas reales de
migraciones, `main` y `sevenz.site`, el commit, la etiqueta `vX.Y.Z` en `main`, y el
estado de `POR SALIR` a `EN PRODUCCIÓN`.

## 4i. Los eventos contra este lanzamiento — `analytics-event`

**Pedido por el dueño el 2026-11-04**: cada lanzamiento se analiza para identificar
dónde debería incluirse un evento nuevo o actualizarse uno existente, si un flujo
cambió. Crear o actualizar se hace con el skill `analytics-event`, nunca a mano.

**Por qué existe.** El 2026-10-24 se borró `Movement Added` con su diálogo, y salió a
producción al día siguiente sin que nadie lo notara. Durante dos semanas ninguna venta
ni abono llegó a Mixpanel. El checklist pasó entero, porque ningún punto lo preguntaba.

**Mira solo lo que trae este lanzamiento.** La lista de eventos planeados y sin
construir de `../docs/Sevenz-Eventos-Mixpanel.xlsx` no se reporta aquí: una alarma que
suena en cada lanzamiento deja de leerse.

**1. Qué eventos se van.** Esto debe salir vacío:

```sh
git diff origin/main origin/release/vX.Y.Z -- app components lib | grep -E '^-.*(\b(track|trackServer)\(|^-\s+"[A-Z][a-z]+ [A-Z])'
```

Cada línea es un evento que desaparece o que se movió. Si se movió, ya está. Si se
perdió, **es una parada dura**: se sustituye en este lanzamiento, o el dueño dice que
se pierde.

**2. Qué acciones nuevas escriben sin contarlo.** Por cada acción de servidor nueva o
cambiada, y cada ruta nueva:

| Si el diff trae | Debe tener | Si no |
|---|---|---|
| Una escritura de dinero: venta, abono, devolución, borrar, restaurar | Evento de éxito y de rechazo en el servidor | **Parada dura** |
| Otra escritura que concreta un flujo | Evento de éxito en el servidor | Se le pregunta al dueño |
| Una pantalla, paso, hoja o diálogo nuevo dentro de un flujo con funnel | Su paso en `Funnels` | Se le pregunta al dueño |
| Un flujo cambiado: pasos quitados, reordenados, otra puerta de entrada | El funnel y `entry_point` al día | Se actualiza con el skill |
| Un buscador, filtro o botón de compartir nuevo | El `screen`, `filter` o `control` nuevo en el evento que ya existe | Se actualiza con el skill |
| Una ruta pública nueva que manda un evento | Exenta en `lib/supabase/middleware.ts` y probada con `curl` sin sesión | **Parada dura** |

No se decide a solas que un cambio no necesita evento: se le dice al dueño en una línea,
como en la sección 4g.

**3. El libro coincide con el código.** Cada evento del diff está en
`../docs/Sevenz-Eventos-Mixpanel.xlsx`, con su `Implementation date`, y lleva pegada
su pregunta de negocio (regla de `CLAUDE.md`).

**4. Un evento se ve salir.** Los nuevos de este lanzamiento se comprueban en dev antes
de reportarlos. Si no se pudo, la fila dice «no probado».

**5. El `Changelog` del libro lleva su fila**, con la versión y lo añadido, cambiado o
retirado. Pedido por el dueño el 2026-11-05. Si el lanzamiento no tocó ningún evento, no
hace falta fila.

**Después de lanzar**: los eventos `En dev` pasan a `Existe` con su fecha real, y el libro
se sube a su carpeta de Drive. Sin eso el lanzamiento no ha terminado.

En el informe va una fila por evento creado, cambiado o perdido. Si no hubo ninguno, una
fila que lo diga: «sin eventos que crear ni actualizar», con la razón.

## 4j. El paquete de arranque — PARADA DURA después de lanzar

**Regla del dueño, 2026-11-30**: *«cada release nuevo a producción debe actualizar la
documentación del setup»*. La regla está en `CLAUDE.md`, «Cada liberación pone al día el
paquete de arranque», y el procedimiento en
`../docs/arranque/ACTUALIZAR-EN-CADA-LIBERACION.md`.

**Por qué existe.** El instructivo para montar Sevenz en un ordenador nuevo se armó a mano
el 2026-11-06, describía la `v0.4.0` y nadie lo volvió a tocar. Tres semanas y diez
liberaciones después, el dueño no lo encontraba, y el que había mandaba a correr el
checklist con un modelo que ya no era el acordado y no conocía cinco variables que la app ya leía.

**Antes de lanzar**, sobre el diff de este lanzamiento:

```sh
git diff origin/main origin/release/vX.Y.Z --stat -- package.json .env.local.example vercel.json .claude .github next.config.ts proxy.ts
```

Y, para las variables, la misma búsqueda que hace el guion:

```sh
git grep -h -o -E "process\.env\.[A-Z0-9_]+" origin/release/vX.Y.Z -- app lib components proxy.ts next.config.ts | sort -u
```

Cada variable de esa lista que no esté en `../docs/arranque/VARIABLES-DE-ENTORNO.md`, cada
servicio, dominio o cron nuevo, y cada skill que entre o salga, va en la fila del informe.
Así, después, el paquete es mecánico.

**Después de lanzar**, y sin esto el lanzamiento no ha terminado: los pasos 2 a 7 de
`ACTUALIZAR-EN-CADA-LIBERACION.md`. La línea «Al día con la `vX.Y.Z`» de la guía, el zip
armado con `armar-paquete.mjs` y probado en una carpeta vacía, subido a Drive, y su enlace en
la entrada de `LIBERACIONES.md`. **El guion se niega** si la guía no nombra la versión de
producción, si el código lee una variable sin documentar o si encuentra un secreto: es la
parada, no un aviso.

## 4k. Lo que cuesta tener la app al día — Supabase y Vercel

**Regla del dueño, 2026-12-27**: *«En cada release a producción audita los costos de supabase de
este nuevo ajuste para que no nos tome por sorpresa el límite de las 500 conexiones y 5 millones
(tenemos plan pro)»*. La regla entera, con sus límites y por qué Vercel entra también, está en
`CLAUDE.md`, «En cada liberación, la cuenta de Supabase y de Vercel».

**Una fila en el informe, en CADA liberación**, aunque el diff no toque la migración `294`: el
consumo crece con los negocios, no con el código.

1. Se le piden al dueño tres cifras del mes en curso, con el enlace de cada panel: el pico de
   conexiones de Realtime y los mensajes de Realtime (Supabase → Organización → Uso), y las
   invocaciones, la CPU activa y la memoria de funciones (Vercel → Uso), con lo gastado del crédito
   del mes. Desde aquí no hay acceso a ninguno.
2. Se escriben con su fecha y su porcentaje del límite: 500 conexiones, 5 millones de mensajes, y
   en Vercel el crédito mensual de Pro, 20 dólares (Pro desde el 2026-12-28; antes, los topes de
   Hobby).
3. **Aviso al 50 %** en Supabase, y en Vercel si la proyección a fin de mes pasa del 80 % del
   crédito (16 dólares). Pasado el aviso, la fila es ⚠️ y la recomendación dice cuándo se llegaría
   al límite y qué pasaría. En Vercel ya no se pausa la app: el exceso se cobra.

**No es parada dura**: llegar al límite no rompe un saldo. Pero una fila sin cifras no vale como
«sin novedad»: si el dueño todavía no las ha dado, la fila dice «pendiente del dueño» y se le
vuelve a pedir en el informe final.

**Y si el diff toca la `294`, `live-sync.tsx`, `sale-catalog-prefetch.tsx`, `lib/live/` o `staleTimes`**:
`npm run qa:datos-en-sesion -- --sin-socket` es parada dura. Es la suite que ve que un guardado de
otro aparato llega a la pantalla abierta, que dentro de una venta no se refresca nada más que los
productos, que el enlace del cliente y el catálogo no enseñan cifras viejas al volver, que un
guardado en el propio aparato no deja pestañas viejas, que un aparato sin canal se pone al día, y
(con la `296`, solo dev) que una venta se guarda aunque la marca falle.

**Y si el diff trae una acción de servidor que solo lee y se dispara sola**: tiene que estar en
`lib/live/read-actions.ts`, o cada vez que corra vaciará las pestañas guardadas.

## 5. Security checklist

From the full security audit done 2026-08-28. Two cadences: **re-check
every launch** (things new code can regress) vs. **stable** (structural
facts that only need re-checking if the diff actually touches that area).

### Re-check every launch

- **Ownership checks in the diff**: any new/changed server action that
  takes an ID from the browser (`clientId`, `movementId`, etc.) explicitly
  verifies it belongs to `auth.getUser()`'s owner — not just RLS. This is
  the exact bug class found and fixed in `getOrCreateShareLink` and
  `confirmImport` (see CLAUDE.md's "Explicit ownership checks" rule).
  Don't let it back in.
- **No secrets in the diff or in the client bundle**: grep the diff for
  anything key-shaped. If the diff touches build config or adds a new
  server-only env var, run `next build` and grep `.next/static` for that
  var's raw value (should be zero matches) — this is how
  `GEMINI_API_KEY`/`SUPABASE_SERVICE_ROLE_KEY`/`CRON_SECRET` were verified
  clean.
- **RLS parity, dev vs. prod** — if the diff touches any table or policy,
  run this in both environments and confirm they match:
  ```sql
  select t.tablename, t.rowsecurity, count(p.policyname) as policy_count
  from pg_tables t
  left join pg_policies p on p.schemaname = t.schemaname and p.tablename = t.tablename
  where t.schemaname = 'public'
  group by t.tablename, t.rowsecurity
  order by t.tablename;
  ```
  For any table holding real customer data, also pull `pg_policies.qual`/
  `with_check` and confirm it scopes to `owner_id = auth.uid()` (directly
  or via a join) — a policy existing isn't the same as a policy being
  correct.
- **Table-grant parity, dev vs. prod.** RLS being identical says nothing
  about grants being identical, and the absence of this check is what let
  a 500 reach production on 2026-09-05: `/admin` read tables directly with
  the service-role client, which works in dev and cannot work in
  production, because production revokes `SELECT` from `service_role` on
  the customer tables and the dev branch never did. Supabase branch
  creation does **not** clone grants. Run in both and diff:
  ```sql
  select table_name, grantee,
         string_agg(privilege_type, ', ' order by privilege_type) as privileges
  from information_schema.role_table_grants
  where table_schema = 'public'
    and grantee in ('anon', 'authenticated', 'service_role')
  group by table_name, grantee
  order by table_name, grantee;
  ```
  A difference is not automatically a bug — production being *stricter* is
  the intended state. What it means is that **any code path using
  `createServiceClient()` to read a table directly cannot be validated in
  dev**. Either confirm the grant exists in production, or move the read
  behind a `SECURITY DEFINER` function, which needs no table grant at all
  (`supabase/039_admin_reads_without_table_grants.sql` is the worked
  example). Bypassing RLS is not the same as holding privileges.

  **Run `npm run qa:service-role` — it answers this in seconds and needs no
  database.** It fails if any file under `app/`, `lib/`, `components/` or
  `hooks/` reads a table directly with the service-role client, allowing only
  `bcv_exchange_rate_fetches` (the one table production grants it). Added
  2026-09-07 after the grant comparison kept catching this by hand; it was
  verified by reintroducing the 2026-09-05 outage, which it reports with the
  file and line. `qa/` and `analytics/` are excluded on purpose: `qa/` is
  dev-only fixture tooling, and `analytics/` now goes through
  `lib/admin/metrics.ts` like the dashboard does.
- **`Confirm email` is ON in production** (Auth → Sign In / Providers) —
  this gets toggled off in dev-branch test-signup sprints; confirm it
  never leaked into prod before a launch.
- **New API routes** authenticate the same way existing ones do (bearer
  secret for cron-style routes, session-based auth for owner-facing ones).
- **Mask raw errors on anything unauthenticated** — for any new or changed
  endpoint, ask "who can call this without logging in?" (see CLAUDE.md's
  rule of the same name). If the answer isn't "nobody," its error
  responses must be a generic message only — no raw upstream/third-party
  error text, no database error detail. An authenticated endpoint (session
  or bearer secret) may keep surfacing real error text for debugging —
  that's a deliberate, accepted tradeoff, not a gap.

### Stable — only re-check if the diff touches the relevant area

- `.env*` never committed (`git log --all -- .env*` across all refs) —
  re-check only if `.gitignore` changes.
- No SQL built by string concatenation anywhere — re-check only if a new
  Postgres function or raw query is added.
- IDs are `uuid`/`gen_random_uuid()`, and any public-facing token uses
  `gen_random_bytes` with real entropy — re-check only if a new table or
  public-facing identifier is added.
- No admin panel or route outside `(app)`'s session guard — re-check only
  if a new top-level route is added.
- No CORS header set on custom API routes (Supabase's own APIs don't need
  one — they're policy-gated, not origin-gated) — re-check only if a route
  sets response headers.

### Not yet formalized — tracked, not blocking

Some of the original audit's items haven't been closed out yet: output
HTML sanitization beyond the one `dangerouslySetInnerHTML` in
`components/ui/chart.tsx`, stack traces / raw third-party error bodies in
production responses, request-body logging depth, webhook signature
verification (relevant once Kapso/WhatsApp or any webhook integration
ships — pair with the `new-api-risk-review` skill then), dependency
freshness (`npm outdated`/`npm audit`), Supabase's leaked-password check
(HaveIBeenPwned toggle in Auth settings), and Storage bucket-level
MIME/size policies. Flag these as open follow-up in the launch report —
they don't block a launch unless the diff being reviewed touches one of
them directly.

## 5b. Ataque simulado — en cada liberación, y crece con cada una

**Pedido por el dueño el 2026-11-02**, después de la auditoría ofensiva de ese
día: *«a partir de las prueba de cyberataque simuladas incluyelas en el QA
checklist para que sean parte de él en cada liberación. Punto importante, con
cada nueva liberación se debe evaluar qué nuevos casos se deben incluir en el
qa checklist para no dejar por fuera batches de seguridad en esas nuevas
funcionalidades»*.

**Parada dura: con una sola fila `VULN`, no se lanza.**

### Las tres suites, y qué hace cada una

| Suite | Qué hace | Necesita |
|---|---|---|
| `npm run qa:attack-coverage` | Compara lo que el repo construye con lo que el ataque conoce (`qa/attack-surface.mjs`). Rojo = una pieza nueva sin clasificar, o una función cuya exposición cambió | Nada: un segundo, sin base. Va en la sección 1 |
| `npm run qa:attack` | El ataque. Con la clave anónima (la que va en el JavaScript público) y la sesión de un dueño A contra un dueño B, recorre **todas** las tablas y **todas** las funciones `SECURITY DEFINER` de la lista, más los escenarios fijos: escribir en lo de otro, regalarle filas a otro, escalar plan o prueba, falsear el libro, una cuenta bloqueada, archivos ajenos, pedido del catálogo falsificado, crons sin clave, páginas ajenas por URL, inyección, XSS guardado y cabeceras. Termina comprobando en la base que B quedó intacto | **Dev** y `npm run dev` corriendo (trampa 1 de la sección 0). Se niega a correr contra otro proyecto |
| `npm run qa:ledger-integrity` | El libro escrito a mano (migración `177`): `running_balance` y `created_by` | Dev |
| `npm run qa:ledger-console` | El libro desde la **consola del navegador** (migración `180`): con la sesión de un dueño escribiendo directo a las tablas, intenta un abono mayor que la deuda, editar un fiado (monto, tipo, cliente, bolívares tecleados), fecharlo atrás, borrar del todo un movimiento, una venta o un cliente con deudas, y añadir un pago a una venta ya cerrada. **La mitad son controles**: fiar, cobrar hasta el último céntimo, papelera y restaurar, el recálculo, Colombia, borrar lo recién escrito, y **dos abonos a la vez** (entra uno solo). Sin ellos, cerrar el libro del todo pasaría la prueba | **Dev**, sin servidor: la consola habla con Supabase, no con Next |
| `npm run qa:sesiones` | Lo que se le promete al dueño sobre su cuenta (fase 3, 2026-11-02): «Solo en este dispositivo» deja dentro a los demás, «En todos mis dispositivos» saca a todos (incluido este) y ninguno puede renovar, un valor raro mandado a `logout` NUNCA amplía lo que hace, cambiar la contraseña saca a los otros dispositivos y deja este, y una contraseña filtrada («Password1!») se rechaza con `weak_password`. **La fila 5 en rojo significa que el interruptor «Prevent use of leaked passwords» está apagado en dev** | **Dev**, con `npm run dev`: las dos filas de cerrar sesión llaman a la acción por HTTP |
| `npm run qa:attack-actions` | Las **acciones de servidor** llamadas por HTTP, como lo haría alguien con la consola del navegador: cabecera `next-action` y argumentos inventados. Fase 1, las que solo protege el código (`/admin`, `/s`, `/c`): sin sesión, con la de un dueño normal y con un token falso. Fase 2, las del dueño: A con los ids de B. **Cada ataque lleva su control positivo** —la misma acción, con permiso, tiene que funcionar— y el veredicto se lee en una foto de B tomada en la base antes y después | **Dev** y `npm run dev` corriendo. Visita todas las páginas al empezar para que el servidor registre sus acciones. No manda WhatsApp, correos, Gemini ni Mixpanel |

**Cómo se lee `qa:attack`**: `BLOQUEADO` es el ataque fallando, `VULN` es el
ataque saliendo bien y `DECISIÓN` es algo que se deja pasar a propósito, o que
espera al dueño. Solo `VULN` para el lanzamiento. Las `DECISIÓN` se nombran en el
informe, para que el dueño vea que siguen ahí.

**`qa:sesiones` solo mide dev, y su fila 5 depende de un interruptor que NO es
una migración.** «Prevent use of leaked passwords» (Authentication → Sign In /
Providers → Email) vive en la configuración de Auth de cada proyecto, y la rama
dev no se lo copia a producción ni al revés. El día que se lance algo que
prometa al dueño que una contraseña filtrada se rechaza, el informe pregunta si
está encendido en **PRODUCCIÓN** (`rabmiyqodnvnrwiartuj`) — lo enciende el
dueño en el panel, no se comprueba con SQL. Encendido en dev desde antes del
2026-11-02, medido ese día.

### La pregunta de cada lanzamiento: ¿qué casos nuevos trae este diff?

No basta con que la suite pase: **pasa sobre lo que conoce**. Lo nuevo hay que
enseñárselo. Por cada tipo de cambio, esto es lo que se añade, y se añade
**en este lanzamiento**, no en el siguiente:

| El diff trae… | Qué se añade | Dónde |
|---|---|---|
| Una **tabla o vista** | Su fila en `MANIFEST.tables`, con `via`: cómo se llega a las filas de otro negocio (`owner`, `client`, `sale`…). Con eso ya entra en la lectura anónima, la escritura anónima y la lectura de A sobre B | `qa/attack-surface.mjs` |
| Una **función `SECURITY DEFINER`** | Su exposición en `MANIFEST.definers`: `service` (solo el servidor), `owner` (cualquier dueño; tiene que comprobar de quién es lo que toca) o `public` (sin cuenta, a propósito). Si es `public` u `owner`, una línea de por qué | `qa/attack-surface.mjs` |
| Una función que **escribe** con ids del navegador | Un intento con los ids de B en «A → B · escribir» | `qa/attack.mjs` sección 3 |
| Una **acción de servidor** (`"use server"`) | Su fila en `MANIFEST.actions` (`atacada`, `cubierta: <suite>` o `excluida: <por qué>`) y, si es `atacada`, su entrada en la tabla `T`: el ataque con los ids de B **y su control** con permiso. Una acción sin control no cuenta como bloqueada: sale `SIN PROBAR` | `qa/attack-surface.mjs` y `qa/attack-actions.mjs` |
| Una **ruta de API** | Su tipo en `MANIFEST.routes`: `cron`, `session` o `public` | `qa/attack-surface.mjs` |
| Una **página pública** (sin sesión) | XSS guardado en todo texto que venga de un dueño o de un cliente, inyección en el token y que no enseñe datos que no debe | `qa/attack.mjs` sección 9 |
| Una **página del dueño** con un id en la URL | A la abre con el id de B | `qa/attack.mjs` sección 9 |
| Un **bucket** | Su fila en `MANIFEST.buckets`; con eso ya se prueba subir y listar en la carpeta de otro | `qa/attack-surface.mjs` |
| Algo que la **cuenta bloqueada** no debe hacer | Su intento en «A bloqueada» | `qa/attack.mjs` sección 6 |
| Un **dato del libro** que la app calcula y no se escribe a mano | Que el dueño lo escriba, y comprobar **en la base** que no quedó | `qa/ledger-integrity.mjs` |
| Una **tabla de dinero nueva**, o una columna nueva en `movements`, `sales`, `sale_lines` o `sale_payments` | Que el dueño la edite, la feche atrás y la borre del todo por consola, **y el control** de que la pantalla la sigue escribiendo. Si la app necesita editarla después de escribirla, la regla 1 de la `180` tiene que exceptuarla a propósito, con su línea de por qué | `qa/ledger-console.mjs` y la migración que la crea |
| Una **función nueva que escriba dinero** | Si es `security definer`, queda fuera de las reglas de la `180` por cómo está declarada: entonces **valida ella misma** lo que la regla validaría (un abono ≤ deuda, nada de borrar del todo) y lo prueba su propia suite | `qa/attack-surface.mjs` (`MANIFEST.definers`) y su suite |

**Y el informe lo dice por escrito**, en la fila 5b: qué casos nuevos se
añadieron, o «ninguno, porque el diff no trae superficie nueva», con el
resultado de `qa:attack-coverage` como prueba. Una fila sin esa frase se lee
como «no se miró».

### Cuatro cosas que ya costaron una conclusión falsa

1. **El veredicto se lee en la BASE, no en la respuesta.** Desde la `177` hay
   ataques que la base acepta y neutraliza: un `running_balance` falseado
   vuelve a su valor, un autor falso se sobrescribe. Juzgar por «la petición
   pasó» los cuenta como vulnerabilidades, y así salió la primera repetición de
   la auditoría.
2. **El atacante anónimo no puede compartir cliente con quien inicia sesión.**
   `verifyOtp` deja la sesión puesta en el cliente que lo llama. La primera
   corrida de la auditoría usó uno solo y dio **16 vulnerabilidades falsas**: B
   leyendo sus propias filas. La suite usa dos y comprueba antes de empezar que
   el anónimo no tiene sesión.
3. **En Supabase, `revoke … from public, anon` NO cierra una función.** El
   proyecto concede `execute` a `anon`, `authenticated` y `service_role` de
   forma explícita en cada función nueva, así que hay que nombrar
   `authenticated` también, o cualquier dueño la sigue llamando. Lo encontró
   `qa:attack` en `share_link_owner` y `get_shared_catalog_preview` el
   2026-11-02 (hallazgo 9). Va también en la sección 6.
4. **Una lectura que solo conoce `revoke` suelto no ve los bucles.** La `058`,
   la `061` y la `062` quitan permisos con un `DO $$ … execute format('revoke …
   %s …')` sobre una lista. La primera versión del lector no los veía y dio
   ocho funciones de `/admin` como públicas mientras la base rechazaba cada
   llamada. Si una migración inventa otra forma de dar o quitar permisos, hay
   que enseñársela a `parseSurface`.

### Lo que esta sección NO cubre, dicho para que no se lea como cubierto

Desde el 2026-11-02 las **acciones de servidor** sí se atacan por HTTP, todas
menos dos: `signup` y `requestPasswordReset`, que crean cuentas o mandan
correos reales. Tres más no se atacan aquí porque otra suite ya lo hace con su
control (`registrarVenta`, `registrarAbonoDirigido`,
`registrarPedidoComoVenta`). Siguen fuera: los **flujos de Supabase Auth** en
sí (registro, entrada y recuperación de contraseña); el **abuso de coste** de
`/api/extract` y del asistente; y **producción**, que no se ataca nunca.

## 6. Migration hygiene

- **Run `npm run qa:migrations` first — it takes a second and needs no
  database.** It asserts that every `.sql` file under `supabase/` still
  contains SQL: at least 100 bytes and at least one statement. It exists
  because on 2026-09-18 `064_client_feedback.sql` went from 5994 bytes to 5 —
  the word "listo", typed into an open editor instead of a chat box, and saved.
  Git still held the real file, but it survived several commits that way and
  any `git add -A` would have replaced the migration in history with one word.
  The dangerous part is what comes next: that file is exactly the one someone
  opens to paste into the Supabase SQL editor, so the failure would have
  surfaced as a migration that ran and "did nothing" in production.

  It deliberately does **not** check for the `schema_migrations` insert. 29 of
  the 66 numbered migrations predate `028`, which is what created that ledger,
  so the check would fire 29 false alarms on day one — and an alarm that always
  rings stops being read.

- **Hard blocking check — ledger parity.** Ask the user to run
  `select key from public.schema_migrations order by key;` in both the dev
  branch's SQL editor and production's, and paste both results.

  **DOS AVISOS, Y LOS DOS COSTARON ERRORES EL 2026-10-21.** Primero: el editor
  de Supabase **corta a 100 filas** por defecto, y las claves con fecha
  ordenan detrás de todas las numeradas, así que son las primeras en caerse
  del corte — comparar contra una lista truncada fue lo que hizo inventar una
  ficha entera que afirmaba que producción tenía apuntes que dev no. Segundo:
  **no cuentes un lote con `key >= '1xx'`**, que es comparación de texto y
  mete las fechadas; usa un patrón, `where key ~ '^1(2[2-9]|3[0-4])_'`. Diff the
  key sets. If dev has any key production doesn't, **stop — do not approve
  the launch**: tell the user exactly which key(s) are missing and that
  those SQL statements need to be run against production first (see
  CLAUDE.md's migration-ledger rule). This is the check that exists
  specifically to prevent a repeat of a deploy going out before its
  migrations ran — do not treat it as optional or skip it because the diff
  "looks small."
- **Las reglas del libro (migración `180`) salen a producción OBSERVANDO, y se
  encienden aparte.** La `180` crea el interruptor `ledger_rules.enforce` en
  `false`: cada regla decide, apunta en `ledger_rule_hits` lo que habría
  rechazado, y deja pasar. El lanzamiento que la lleve **no cambia nada para
  el tendero**. El encendido es un segundo paso, días después, con esta
  consulta de solo lectura en **producción** (`rabmiyqodnvnrwiartuj`) dando
  **cero filas de la app**:

  ```sql
  select at, table_name, rule, owner_id, detail
  from public.ledger_rule_hits order by at desc limit 50;
  ```

  y entonces `update public.ledger_rules set enforce = true, updated_at = now()
  where id;`. La misma fila a `false` es el interruptor de vuelta: segundos,
  sin desplegar nada. **Y el registro solo se llena observando**: en vigor, el
  rechazo es una excepción que deshace la transacción entera, apunte incluido
  (medido en dev el 2026-11-02: cero filas tras 24 ataques rechazados). La
  `181` es **solo dev**: enciende el interruptor e instala el fallo provocado
  de `qa:sale-rollback`; en producción va únicamente su apunte en el ledger,
  como no-op, por la regla de `CLAUDE.md` sobre migraciones de un solo entorno.
- **La limpieza de archivos (migración `182`, `DM-12`) también sale OBSERVANDO**, y su fin tiene fecha: siete noches después de la primera en producción. **El mismo día del lanzamiento se programa un aviso para esa fecha** — sin él, una observación sin final se queda observando para siempre, que es lo mismo que no haberla construido. Qué hacer al terminar está en `DM-12` de `../docs/PENDIENTES.md`, paso a paso; lo que no se puede saltar es que **encenderla y cambiar la frase de la Política de privacidad van en el mismo paso**. Y su verificación en producción lleva `servidor_escribe = true`: el cron necesita esos dos permisos y producción no los da por defecto.
- **A new `SECURITY DEFINER` function closes with ALL three roles named**:
  `revoke execute on function … from public, anon, authenticated;` and then
  `grant … to` exactly who needs it. On Supabase a new function is granted to
  `anon`, `authenticated` and `service_role` explicitly, so revoking only
  `public, anon` leaves every logged-in owner able to call it — hallazgo 9 of
  the 2026-11-02 audit. `qa:attack-coverage` reads the migrations with that
  model and fails if the result differs from what was reviewed (section 5b).
- Every new SQL migration is idempotent / safe to re-run (matches this
  project's established pattern: `if not exists`, `create or replace`,
  guard tables for one-time data conversions).
- If the migration touches existing data (not just schema), confirm
  there's a real rollback path — either a written reverse script, or an
  explanation of why one isn't needed.
- Every migration and every ad hoc SQL fix run against dev ends with an
  insert into `public.schema_migrations` recording it (see CLAUDE.md) — if
  a diff shows raw SQL without that insert, flag it before proceeding.

## 6b. El resto de suites, por lo que vigilan

Las secciones de arriba nombran las que se corren por su flujo. Estas existen
y no tienen sección propia, así que viven aquí: **cuando el diff toca su
zona, se corren.** Un barrido completo del lote son unos minutos y la mayoría
no escribe nada.

| Zona que toca el diff | Suites |
|---|---|
| Tasas y bolívares | `qa:tasa-euro`, `qa:fuentes-tasa`, `qa:diagnostico-tasas`, `qa:rate-status`, `qa:rate-fetch`, `qa:bolivares`, `qa:prevista`, `qa:habitual` |
| **Cualquier campo donde se teclee dinero** | **`qa:agrupado`** |
| Papelera y restaurar | `qa:papelera` |
| Libreta por foto | `qa:import`, `qa:reconcile` |
| WhatsApp, más allá de las plantillas | `qa:puerta`, `qa:recibo`, `qa:avisos-cuota`, `qa:mensaje`, `qa:consent`, `qa:telefono` |
| Productos y precios | `qa:precio`, `qa:proveedor`, `qa:producto-rapido` |
| Documento del cliente | `qa:document-id`, `qa:documento`, `qa:documento-cliente`, `qa:orden-letra` |
| **Cualquier pantalla, PNG o mensaje que DIBUJE un documento** | Mirar que lleve su letra — ver abajo |
| `/admin` y métricas | `qa:multi-owner` |
| **Logos, fotos de producto, o cualquier columna que guarde la ruta de un archivo** | **`qa:storage-cleanup`** — necesita `npm run dev`. La limpieza nocturna (`DM-12`, migración `182`) borra lo que ninguna fila nombra: **una columna nueva que guarde rutas de `logos` o `product-photos` y que la `182` no conozca convierte sus archivos en «abandonados» y la limpieza los borra**, sin copia de seguridad. Si el diff añade una, se añade a las dos funciones de la `182` antes de lanzar |
| Maquetación y accesibilidad | `qa:bordes`, `qa:contraste` |
| **Registrar un pedido como venta** | `qa:pedido-registro`, `qa:pedidos`, **`qa:aviso-mala-paga`**, **`qa:sello-del-pedido`**, **`qa:barra-de-abajo`**, `qa:lineas-borradas`, `qa:suscripciones` |

**Las tres últimas de esa fila leen el CÓDIGO, no la base**, así que tardan un
segundo y no necesitan servidor. Cada una cierra una avería que no se ve: un
aviso de mala paga que desaparece porque alguien quitó una columna de un
`select`; una línea quitada por el tendero que vuelve a entrar en la venta; un
borrador que cambia y no avisa a la pantalla. Las tres fallan en silencio y las
tres ya pasaron.

### Un campo de dinero que se toca se mira TECLEÁNDOLO, no leyéndolo

Desde el 2026-10-24, cuando todos los campos de dinero de la app pasaron a
agrupar los miles mientras se teclean (`useGroupedAmount`).

**`npm run qa:agrupado`** es la parada barata: segundos, sin base de datos,
y vigila las dos mitades a la vez — lo que queda en pantalla al teclear, y el
número que sale de ese texto. Se corre **siempre que el diff toque un campo
donde se escriba un importe**, aunque el cambio parezca de maquetación.

**Por qué no basta con mirar la pantalla.** Agrupar cambia el TEXTO del campo,
y de ese texto sale lo que se guarda. Si el formateador y el lector se separan,
la pantalla se ve perfecta y el número es otro — la única clase de fallo que
este producto ya pagó dos veces con dinero de gente. El caso medido: `Number`
lee «1.000.000» como `NaN`, y `parseAmount` lee «1,234» como MIL DOSCIENTOS
TREINTA Y CUATRO.

**Y después, en el navegador, tecleando de verdad**, porque un campo controlado
puede verse bien y tener el cursor saltando al final en cada millar:

- escribir `1000000` tecla a tecla y confirmar que se lee `1.000.000`;
- corregir **un dígito del medio** y confirmar que el cursor se queda donde
  estaba;
- comprobar la cifra que la pantalla calcula de ese campo —la equivalencia en
  bolívares, el total, el resumen— y que **coincide con lo escrito**;
- a 375px, que ni el campo ni la página desbordan.

**Los campos, a 2026-10-24**: el monto del fiado/abono (`MontoCard`), el abono
dirigido (1/2 y 2/2), el «Abonó» de la venta, el precio y el alta rápida dentro
de un fiado, el costo y los precios del producto, el precio del alta rápida de
la venta, el monto de un movimiento de libreta y el saldo de apertura.

### Un documento dibujado lleva su letra, y se comprueba en el ORIGEN

Regla del dueño del 2026-10-23, escrita entera en `DESIGN-SYSTEM.md`:
«V-32.256.369», nunca «32256369», en toda la app.

**Se ha escapado dos veces y la segunda enseña dónde mirar.** La primera vez
fueron pantallas que pegaban la columna en crudo, y las cazó hacer obligatorio
el segundo parámetro de `formatDocumentId`. La segunda —«Tu pedido quedó
registrado», el 2026-10-24— TypeScript no podía cazarla: esa pantalla recibe
el documento como una cadena YA HECHA dentro de un objeto `comprador`, así que
el fallo estaba donde ese objeto se construye, cuatrocientas líneas antes.

**Así que el control no es «¿esta pantalla formatea?» sino «¿de dónde le llega
esta cadena?».** Y de un mismo valor cuelgan varias superficies: la pantalla,
el PNG que se queda en el chat del cliente y el mensaje de WhatsApp. Arreglar
la que se ve deja las otras diciendo otra cosa.

**Cuando el diff toque un documento, se abre UNA pantalla de cada familia y se
mira el dato, no el código**: una ficha de cliente, un comprobante que se
comparte (PNG incluido) y la confirmación del pedido del catálogo.

**`qa:currency` lleva un fallo conocido y hay que decidirlo, no ignorarlo.**
Desde el 2026-10-21 falla dos controles por dos movimientos sin autor de un
**dueño de fixture** en dev, escritos con la clave de servicio, donde
`auth.uid()` es null por definición. El código escribe autor; lo que falla es
basura de dev. Pero una alarma que suena siempre deja de leerse —la misma
razón por la que las migraciones de un solo entorno se registran como no-op en
el otro—, así que o se limpian esas dos filas o la suite las excluye
explícitamente. Mientras siga así, **esa suite en rojo no es señal de nada**,
que es exactamente el problema.

## 6c. La carga con k6 — por niveles

**SUSPENDIDA, decisión del dueño del 2026-11-06**: *«De momento no se correrá la
sección 6c del checklist ni nada más con k6»*. No se corre ningún nivel hasta que
él la reabra; el informe de la liberación lo dice en una fila, «suspendida», no
«pasa». **Por qué**: `dev.sevenz.site` y `app.sevenz.site` son el mismo proyecto
de Vercel, así que cada corrida gastaba la cuota del plan Hobby que usaba producción.
Si esa cuota se agotaba, Vercel pausaba la app entera hasta 30 días. Ese día el
panel marcaba 2 h 31 min de 4 h de CPU activa. Antes de reabrirla había que resolver
esto: correrla contra un servidor local, o estar en un plan que no pause.

**Vercel está en Pro desde el 2026-12-28** (lo dijo el dueño ese día). Pro no pausa la app
al pasarse: cobra el exceso. La condición «un plan que no pause» ya se cumple, pero la
suspensión es suya y sigue hasta que él la reabra. Reabierta, cada corrida gastaría del
crédito que usa producción.

Pedido por el dueño el 2026-11-06. Las suites miden si algo funciona; esto mide
**cuánta gente aguanta**. Los guiones viven en `qa/carga/` y el plan y la línea
base en `../docs/RENDIMIENTO-PLAN.md`. k6 está instalado en esta computadora con
`winget` (`GrafanaLabs.k6`); no entra en `package.json`.

**NUNCA CONTRA PRODUCCIÓN, y los guiones lo rechazan.** La lectura y la pública
solo aceptan `dev.sevenz.site` o `localhost`; la escritura, solo `localhost`.
Regla del dueño del 2026-11-05: *«ante la duda, es mejor omitir la prueba»*.

| Nivel | Cuándo | Qué corre | Tiempo | Para el lanzamiento si |
|---|---|---|---|---|
| **A** | Cada liberación, con el código ya desplegado en dev | Lectura a 100 y pública a 100 | ~12 min | Hay fallos, p95 > 4 s, o el p95 empeora más de 25 % contra la línea base |
| **B** | El diff toca dinero, el layout, el proxy o las consultas de Inicio y Reportes | Escritura a 100, `qa:saldos` y limpieza | ~35 min | Una venta rechazada, un saldo que no cuadre, o una fila en `whatsapp_sends` |
| **C** | Antes de una campaña o de cambiar el tamaño de la base | Techo a 150 y 300 | ~30 min | No para: actualiza el techo conocido |

**Nivel A**, desde `dashboard/`:

```sh
npm run qa:carga-sesiones
npm run qa:carga-lectura
npm run qa:carga-tokens
npm run qa:carga-publico
```

**Nivel B.** Se compila con las claves en blanco y se sirve en esta computadora,
para que nada de lo que dispara una venta salga de aquí. Hay que comprobar que el
token de Mixpanel no quedó en `.next/`. Las 100 sesiones tardan tres rondas,
porque Auth da 30 cada 5 minutos por IP:

```sh
npm run qa:carga-cuentas
PATRON='qa-carga-%@sevenz-qa.test' npm run qa:carga-sesiones
npm run qa:carga-acciones
npm run qa:carga-escritura
npm run qa:saldos
npm run qa:carga-cuentas -- --clean
```

**Nivel C**: `k6 run -e BASE_URL=https://dev.sevenz.site -e MAX_VUS=300 qa/carga/lectura.js`.

### Cinco formas de leerlo mal, y las cinco pasaron el 2026-11-05

1. **El caudal se lee por fase, no por promedio.** El promedio incluye las rampas:
   dio «10 páginas/s» donde el pico era 17,7. Sale de las líneas `running (…)` del
   registro de k6.
2. **Siempre contra una corrida de un usuario.** Una venta de 4 s bajo carga parecía
   culpa de la carga, y con una persona tardaba lo mismo.
3. **Quince minutos entre corridas.** Dev tardó minutos en volver después de 300
   usuarios, y la corrida siguiente salió contaminada.
4. **Una causa no se escribe sin una medición que la distinga.** Para saber qué se
   satura hace falta Reports → Database abierto durante la corrida; la gráfica de
   Infrastructure agrega periodos largos.
5. **La escritura desde esta computadora no es Vercel.** Sirve para comparar una
   liberación con otra, no como cifra absoluta.

**No se corre a la vez que `qa:attack`**, que apaga y enciende interruptores en dev.

**En el informe**: una fila por corrida, con usuarios, caudal en el pico, % sin
respuesta, p50, p95 y si pasó contra la línea base. La línea base nueva se copia a
`../docs/RENDIMIENTO-PLAN.md`.

## 7. Final report format

Report as a table (see CLAUDE.md's "Report QA and verification work as a
table" rule) — one row per section above, not prose alone:

| Section | Skill/tool used | Result |
|---------|-----------------|--------|

**The 4j row is never skipped either**: it lists what this release changes for someone
installing Sevenz from zero (variables, services, domains, crons, skills, Node, commands), or
says «nada que cambiar, solo la versión». After the launch, the same row reports the package
built, tested in an empty folder, uploaded to Drive, with its link.

**The 4i row is never skipped either**: it names each event created, changed or lost
in this release, or says there were none and why.

**The 4h row is never skipped either**: it says whether the release's entry exists
and whether the last deploy on `main` is the one the entry names as its base.

**The 4g row is never skipped either**: it lists each interface in the release
with its Figma and its Drive document, says whether the release's Trello ticket
carries them, or says which is missing. A missing
document is a stop, not a note.

**The 4f row is never skipped either**: it carries the `help-center-sync`
result — which help topics this release changed, or «ninguno» with the
evidence.

**The 5b row is never skipped**, not even for a narrow diff: it carries the
`qa:attack` result, the `qa:attack-coverage` result, and in words which new
attack cases this release added — or «ninguno» and why. That sentence is the
owner's rule of 2026-11-02 being followed in front of him.

Add a Notes column for anything skipped and why (e.g. "skipped — diff
doesn't touch this area"), or any caveat worth flagging. Follow the table
with a **Recommendations** section for every row that wasn't a clean pass
— the concrete next action, not just a restatement of the problem. Skip
that section if every row passed cleanly. End with a direct question:
does the user want to proceed with the launch, given these results.

**And in that same report, ask the owner to switch the session back to Opus 5.5**
(`/model claude-opus-5-5`) — his rule of 2026-11-15, written at the top of this
file. One line; it does not hold the launch.
