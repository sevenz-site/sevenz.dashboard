# Sevenz UI rules

Extracted from the Cartera and client-detail redesigns. These are the defaults
for any new screen, dialog or form — deviating from one is a decision worth
stating, not an accident.

## Screen structure

**Sections are introduced by a title, not a divider.**

```tsx
<h2 className="mt-1 text-xl font-semibold">Cartera pendiente</h2>
```

- `text-xl font-semibold` — one title style, everywhere. There is no "small
  section label" variant; if a heading feels too heavy, the section probably
  doesn't need one.
- **20px above each title, measured on screen** — the separation between one
  part of a screen and the next. Nothing else is used for that job.
- **A margin adds to a flex gap, it does not collapse into it.** These pages are
  flex columns with `gap-4` (16px), so `mt-1` (4px) is what produces 20px. Quote
  what a ruler would show, never the token: the first version of this rule said
  "40px" while `mt-10` inside the same `gap-4` column actually rendered 56px.
- Below the title stays at the container's 16px, so the heading reads as
  attached to the content it introduces rather than floating between blocks.
- The title names **what is actually underneath it**. "Historial de
  movimientos" means a list of movements; a list of clients is "Clientes". The
  same name must not label two different screens.

**Two heading levels, and only two.**

| Level | Style | What it is |
|---|---|---|
| `h1` | `text-2xl font-semibold` | The screen's own name — "Malas pagas", or the client's name. Cartera uses the greeting in this slot. One per screen, at most. |
| `h2` | `text-xl font-semibold` + 20px above | A section within the screen — "Cartera pendiente", "Clientes", "Puntaje de crédito". |

A screen with a single block of content still gets its `h2` if that block is a
distinct thing — "Malas pagas" names the screen, "Clientes" names the list on
it. Skipping it because there is only one section is how screens end up
inconsistent with each other.

### 16px A LOS LADOS. TODAS LAS PANTALLAS, SIEMPRE

**Regla del dueño, 2026-10-22: «todos los paddings laterales de las pantallas
deben ser de 16px».** Lo reportó tres veces sobre el mismo flujo antes de que
se midiera.

**Lo pone `AppMain`, y SOLO él.** Su `p-4` son esos 16px y cubre todas las
pantallas de la app. Una pantalla que añade su propio `p-4` no se queda en 16:
suma 32, y eso es exactamente lo que el dueño veía al pasar de una pantalla a
otra dentro del mismo flujo.

```tsx
// MAL — 32px: el de AppMain más el suyo
<div className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 p-4">

// BIEN — 16px, los de AppMain
<div className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4">
```

**Y arrastra una segunda cosa que no se ve venir.** `StickyActions` usa `-mx-4`
para cancelar el padding de `AppMain` y quedar de borde a borde. Con el padding
duplicado solo cancela uno de los dos, así que la barra de abajo sale metida
16px por cada lado en vez de a ras — medido el 2026-10-22: empezaba en 16 y no
en 0.

**Cómo se comprueba, porque a ojo no se distingue 16 de 32:**

```js
Math.round(document.querySelector('h1').getBoundingClientRect().left)  // → 16
```

**La excepción son los títulos centrados**, que miden más porque su caja se
encoge al contenido. Ahí se mide el contenedor, no el `h1`.

### El `h1` va en semibold AUNQUE LOS FRAMES LO DIBUJEN EN REGULAR

**Diferencia conocida, decidida por el dueño el 2026-10-22. No es un frame sin
replicar: es una regla de la casa que gana a propósito.**

Los frames del sitemap escriben el título de pantalla en `Geist:Regular` (400)
a 24px — se comprobó en `1465:18349` (detalle de transacción), `1524:10439` y
`1526:11184` (el flujo de abono). `ScreenTitle` lo pinta en `font-semibold`.

**Por qué se queda como está.** Ese componente lo usan 21 pantallas, así que no
es una diferencia del flujo donde se encontró: cambiarlo es cambiarlas todas.
Se le plantearon las tres salidas —cambiar las 21, cambiar solo el abono, o
dejarlo— y eligió dejarlo. La del medio era la peor: dos pesos de título
conviviendo y este documento describiendo algo que ya no es cierto.

**Se escribe aquí para que no se vuelva a abrir.** Quien compare el código con
un frame va a encontrar esto otra vez; sin esta nota, lo normal es tratarlo
como un descuido y «arreglarlo».

**Content inside a section goes in an outlined card.**

```tsx
<div className="rounded-lg border bg-muted/30 px-3 py-2">
```

Every card on a screen uses this exact combination, so the rate calculator, the
balance cards and a client's info block read as one family.

## El título de una pantalla y su flecha salen de `screen-chrome.tsx`

**`ScreenTitle` y `IconoVolver`. No se escriben a mano.**

```tsx
import { IconoVolver, ScreenTitle } from "@/components/dashboard/screen-chrome";

<ScreenTitle>Detalle de transacción</ScreenTitle>   // text-2xl font-semibold tracking-tight
<IconoVolver className="text-primary" />             // ArrowLeft size-6
```

**Qué pasó, el 2026-10-20.** El dueño mandó dos capturas: *«el estilo del
texto "Notificaciones" es el estilo que deben tener todos los títulos de las
pantallas donde hay títulos [...] los veo distintos»* y *«el ícono back del
componente Header debe ser la flecha con la raya, no el chevron»*.

Al contarlo había **nueve títulos en `font-normal`** contra cinco en
`font-semibold tracking-tight`, y **diez sitios** eligiendo entre `ChevronLeft`
y `ArrowLeft` sin que nadie hubiera decidido nada.

**Y no era descuido de nadie**: no había ningún sitio al que mirar. Es el mismo
fallo que ya se pagó con la fila de la flecha —cuatro copias del mismo
`sticky top-0 -mx-4` antes de que `ScreenBackRow` existiera— y con `COP`
faltando en el mapa de banderas. **Una decisión que se repite a mano no se
mantiene: se reescribe distinta la quinta vez.**

### El chevron significa otra cosa

Un `ChevronLeft` es el gemelo del `ChevronRight` que lleva **cada fila de lista
de esta app**, y ahí significa «hay más por aquí». Una flecha con raya significa
«vuelve». Que la misma pantalla usara una para entrar y la otra para salir es
lo que hacía que las dos se leyeran igual.

### El color lo pone quien la monta, y `text-primary` no necesita variante

- sobre cabecera oscura → `text-white`
- sobre fondo claro → **`text-primary`**

`--primary` es `#272727` en claro y se **invierte** a casi blanco en oscuro, así
que una sola clase vale para los dos temas. Escribir `text-black dark:text-white`
sería la forma de que un día no coincidan.

### Lo que NO usa `ScreenTitle`

- **Los títulos sobre cabecera oscura** (`ScreenHeader`, `PublicHeader`, la
  ficha del cliente): van centrados, en blanco, y compiten con los controles de
  su propia barra. Son otra cosa.
- **Los rótulos centrados de las pantallas de «listo»** («¡Abono registrado con
  éxito!», «Tu pedido quedó registrado») y **los de error** («Este enlace ya no
  sirve»): `text-xl` centrado. Son un mensaje, no el nombre de una pantalla.
  Quedaron así a propósito el 2026-10-20 y **no están confirmados con el dueño**.
- **La miga de pan de `/admin`** (`‹ Cuentas`, 12px, gris): es navegación
  jerárquica con texto, no la flecha de volver de una cabecera.

## El estado vacío de una lista sale de `empty-state.tsx`

**`EmptyState`, con `title`, `subtitle` opcional y botones como hijos.**

```tsx
import { EmptyState } from "@/components/dashboard/empty-state";

<EmptyState title="Todavía no tienes productos" subtitle="Se van agregando solos cuando vendes." />
```

Frame `1499:9618`, encargo del dueño el 2026-10-20: *«ese estilo de empty
state debe ser el estilo para todos los empty states»*.

**Qué había.** Dieciséis escritos a mano, con bordes punteados y sólidos,
`rounded-lg` y `rounded-xl`, títulos en `text-sm`, `text-base` y
`font-medium`, y rellenos de `py-8`, `py-10`, `py-12` y `py-16`. Cada uno
defendible por separado; juntos, cuatro maneras de decir lo mismo. Es la misma
deriva que el título de pantalla y la flecha de volver, el mismo día, y por la
misma vía: no había dónde mirar.

### El borde es SÓLIDO, y eso cambió la mitad

Un borde punteado se lee como «aquí falta algo por cargar» — es la convención
de un hueco o de una zona para soltar archivos. Un estado vacío no es eso: es
una respuesta completa, y a menudo buena («no tienes pedidos sin atender»).

**La zona de soltar fotos de «Subir libreta» SÍ sigue punteada**, por lo mismo
al revés: ahí el punteado dice «esto está esperando algo», que es verdad.

### Una frase suelta se parte en título y subtítulo

No es reescribir copy: es repartir la que ya hay entre las dos ranuras que el
frame define. «Ningún pedido coincide con lo que buscas. Prueba con otro
nombre o quita el filtro» ya se leía como titular más instrucción; ahora se
dibuja así — 16 semibold arriba, 12 gris debajo.

**Con los dos en 14 el bloque se lee como un párrafo**, y un párrafo se lee
entero o no se lee. El salto de tamaño es lo que lo convierte en algo que se
entiende de un vistazo.

### El único con icono, y por qué

El de Reportes conserva su `ChartColumn`: esa caja sustituye a un **gráfico**,
no a una lista, y sin icono el hueco que deja una gráfica se lee como un error
de carga. Va dentro del `title`; no se le añadió una ranura de icono a
`EmptyState` para un solo caso.

### Lo que NO es un estado vacío

No lo son, y por eso siguen escritos a mano: los marcos de «sin foto adjunta»
(son el hueco de una imagen), las zonas de soltar archivos de «Subir libreta»,
y los avisos de error de carga («No pudimos cargar tus pedidos»), que dicen que
algo falló y no que no hay nada.

## Contextual bar (phone only)

A screen reached *from* somewhere — a client, Malas pagas — replaces the app
header below `sm` with its own bar, rather than stacking a second one on a
screen that can least afford the height. `AppHeader` hides itself on those
routes; the screen renders the bar.

```tsx
<div className="flex items-center border-b pb-3 sm:hidden">
  <Button variant="ghost" size="icon" asChild className="-ml-2">
    <Link href="/dashboard" aria-label="Volver a Cartera">
      <ChevronLeft className="size-5" />
    </Link>
  </Button>
</div>
```

- **Back is a bare `ChevronLeft`**, never a labelled button. The destination is
  named in `aria-label`, not on screen.
- It carries the same `border-b` the app header does, and must be **full-bleed**:
  `main` wraps every page in `p-4`, so without `-mx-4 -mt-4 px-4` the rule stops
  16px short of both edges and the bar floats below the top — visibly not a
  header. The negative margins cancel that padding; `px-4` puts the contents
  back on the page's own inset.
- `size="icon"` (32px), matching the share and message buttons that sit beside
  it on a client's screen. Below the 44px commonly recommended for touch —
  accepted for consistency within the bar, worth revisiting if it proves fiddly
  on a real phone.
- The client screen keeps this bar at every width, because it also carries
  share and message. Malas pagas hides it from `sm` up, where the real header
  returns and a lone back button would duplicate the sidebar.

## Lists: cards on a phone, table from md up

A list of records is a **table from `md` (768px) up and cards below it** — the
same rows, the same filters and sorting above them, switched with CSS.

- `md`, not `sm`, so a screen either behaves like a phone or it doesn't: the
  bottom nav switches at the same width.
- The card carries only what the table shows at that width. Before adding a
  field to a card, check whether the table already hides it above `md` —
  Puntaje, Último abono and Acciones are `hidden md:table-cell`, so the client
  card drops nothing a phone ever had.
- The whole card is one button that opens the record, with a `ChevronRight` on
  the right to say so. No per-record action buttons: they compete with the
  tap-anywhere gesture on the smallest screen, and they live on the record's
  own page.
- **A card carries less than a table row, not the same content restyled.** The
  `Bs.` line and the leading icons were tried on the client card and removed:
  name, document, amounts and status is already dense on a 375px screen, and
  each extra element costs more than it adds. The `Bs.` line stays in the table,
  where there is room. Reviewing it on a real screen settled this; arguing it
  beforehand did not.
- **The client card is one row, not a stack.** Left to right: a `3px`
  `self-stretch` status-color bar, the identity block (`flex-1`: name · document
  on one line, the status chip below, a "Mala paga" chip alongside it when
  flagged), the amounts block (right-aligned, one row per currency, the code
  — `USD`/`EUR` — inline after the figure and dropped entirely for a COP
  owner), then the chevron. The status chip is the same
  `CLIENT_STATUS_BADGE_CLASS` pill the table uses — a plain-text version was
  tried here and reverted once it was on screen next to real data. The bar is
  its own accent (`CLIENT_STATUS_ACCENT_CLASS`), since a pill's own background
  color doesn't translate to a 3px stripe, but keyed to match each status's
  chip color family — `dentro_del_plazo` first shipped as a green bar against
  its own sky-blue chip and got corrected once seen side by side.
  `bg-background` (plain white), not the `bg-muted/30` every other outlined
  card on this app uses — this card is meant to sit on a page, not blend into
  one.
- **The name gets a protected minimum, not an equal share.** A long name, the
  (rare) "revisar" tag, and a real document number all fit on one line by
  every non-name segment being capped or shrinkable — but a plain equal
  shrink still crushes the name to a couple of letters, since a shrink-0
  sibling forces 100% of the squeeze onto whatever the one flexible item is.
  The name carries `min-w-[64px]` so it always shows something legible; the
  document (`max-w-10`, ~40px) is what gives way first, down to just its
  leading digits or the `·` alone in the worst case — acceptable, since the
  full document is one tap away on the client's own page.
- To drop the secondary `Bs.` line elsewhere `ExchangeRateBalanceDisplay` is
  used, pass `showSecondary={false}` — **never `ledger={null}`**, which also
  silently reformats a USD figure with the COP formatter. This card formats
  amounts directly with `formatLedgerAmount` instead of that component, since
  its label-above-amount shape doesn't fit a single inline row.

### La excepción: un catálogo con fotos es una rejilla, no una tabla

**Alcance: solo `/c/[token]`**, el catálogo del cliente. El del tendero, `/productos`, fue
rejilla del 2026-10-09 al 2026-12-22 y desde ese día es una lista con las filas de la venta:
una columna en el teléfono y dos desde `md`. Pedido del dueño: *«rediseña las cards para que
sean las mismas del flujo de ventas»*, y para la web, *«Lista 2 columnas»*. La siguiente lista
de registros que se escriba sigue siendo tarjetas y tabla.

Esa regla es para **listas de registros** —clientes, movimientos— donde cada
fila es un puñado de campos y la tabla los alinea en columnas que se comparan
de un vistazo. Un catálogo dejó de ser eso el 2026-10-09, cuando el frame
`1175:5881` le puso foto a cada producto: **la foto es el dato por el que un
producto se reconoce**, y una foto dentro de una celda de tabla es una foto
pequeña al lado de texto. Ni se compara ni se reconoce.

Así que es rejilla en todos los tamaños: 2 columnas en teléfono, 3 en `sm`, 4
en `lg`. Y la foto es **cuadrada**, no de alto libre — en una rejilla de dos
columnas, dos fotos de proporciones distintas dejan las tarjetas de alturas
distintas y deja de leerse como una rejilla.

### Una tarjeta que lleva un control DENTRO no puede ser un `<button>`

«La tarjeta entera es un botón» no se puede cumplir cuando hay un interruptor
dentro, y el frame `1175:5881` pone uno —«Publicar»— en cada tarjeta del
catálogo.

Un control interactivo dentro de un `<button>` es **HTML inválido**: el
navegador reconstruye el árbol como quiera, y en la práctica el toque del
interruptor burbujea y abre también la ficha. El tendero toca «Publicar» y se
le abre un formulario.

**La forma que sí funciona:** la tarjeta es un `div`; la zona de la foto, el
nombre y el precio es el `<button>` que abre el registro; y el control vive
FUERA de él, en su propia fila al pie, separado por un borde. Los dos toques
son inconfundibles y ninguno dispara el otro.

## UN PRODUCTO SIN FOTO ENSEÑA SUS INICIALES

**Decisión del dueño, 2026-12-22**: *«productos sin foto muestra las dos primeras iniciales del
nombre donde va la foto, ejemplo "Harina maíz" "HM"»*, y su alcance ese mismo día: *«En las dos,
también en las vistas del cliente en su perfil donde ve su saldo pendiente y en el catálogo y
detalle del producto»*.

**La regla**: donde iría la foto de un producto que no tiene, van sus iniciales, en gris y en
negrita, dentro del mismo recuadro. En las dos caras y en todos los tamaños, del cuadrito de 40px
a la foto grande de la página del producto. Sustituyen al icono de imagen tachada y al rótulo
«Sin foto», que estuvieron ahí desde el 2026-10-18.

- **Se dibujan con `ProductInitials`** (`components/product-initials.tsx`) y las letras salen de
  `productInitials` (`lib/products/initials.ts`). Una pantalla nueva los importa: el recuadro, el
  fondo y el redondeo son suyos, y solo pasa el tamaño de letra.
- **Las letras**: la primera de cada una de las dos primeras palabras («Harina maíz PAN» → «HM»);
  con una sola palabra, sus dos primeras letras («Arroz» → «AR»).
- **No son para las fotos de un pago o un comprobante** («Sin foto adjunta»): ahí no hay nombre
  que abreviar, y siguen con su icono.

## UNA FOTO PEQUEÑA LLENA SU RECUADRO; LA GRANDE ENSEÑA EL PRODUCTO ENTERO

**Regla del dueño, 2026-12-13**, a la segunda vez que pidió lo mismo. El 2026-12-09, para las
tarjetas del catálogo: *«Fotos en catálogo no ocupan el ancho total de la card del producto,
ajústalas»*. El 2026-12-13, para la fila de un pedido: *«Ajusta la imagen para que abarque
completo el recuadro del pedido y no se vea cortada a los lados»*. A la segunda: *«sí, agrégalo
como regla en el design system»*.

**La regla**: una foto de producto que se enseña **pequeña**, al lado o encima de su nombre, llena
su recuadro entero, sin bandas grises a los lados. Una foto que se enseña **grande**, para mirar
el producto, sale entera aunque deje bandas. En las dos caras: el tendero y su cliente ven la
misma foto del mismo producto.

| Dónde sale la foto | Cómo | Con qué |
|---|---|---|
| La tarjeta de una rejilla: el catálogo del cliente y la tira del enlace de saldo | Llena | `ProductThumbnail fit="card"` |
| El cuadrito de una lista: filas del catálogo del tendero y de la venta, filas del pedido, línea de la venta, productos de una transacción o un apartado, Reportes, escáner, promoción, carrito del cliente | Llena | `ProductThumbnail fit="list"` |
| La foto grande: la página del producto, su hoja en la venta y en el pedido, el paso «verificar» del formulario | Entera | `ProductPhoto` o `ProductThumbnail` sin `fit` |
| Las vistas previas del campo de fotos al crear o editar un producto | Entera | `ProductThumbnail` sin `fit` |

**Las vistas previas del formulario van enteras a propósito**: ahí el tendero revisa la foto que
va a publicar, así que tienen que enseñar lo mismo que verá el cliente en grande.

**Una pantalla nueva no elige el ajuste con clases**: pasa el `fit` que le toca según la tabla.
`object-cover` u `object-contain` escritos a mano no ganan, porque los dos componentes ponen el
suyo al final. Las razones y las citas viven en `components/product-photo.tsx`, junto a
`PRODUCT_CARD_FIT`, `PRODUCT_LIST_FIT` y `PRODUCT_PHOTO_FIT`. `qa:fotos` 8d, 8e y 8f fallan si una
pantalla entra o sale de su lista sin tocar la suite.

**Lo que cuesta, y el dueño lo eligió sabiéndolo**: en un recuadro pequeño, una foto alta o ancha
pierde sus bordes. Una botella de aceite deja ver sobre todo la etiqueta, y un control remoto
fotografiado de pie pierde las dos puntas. Por eso la foto grande sigue entera: al tocar el
producto se ve completo.

**Y desplaza a la regla del 2026-11-15** (*«Sí, siempre el producto entero, también en web»*),
que vale ahora solo para la foto grande. Se tomó con dos capturas de «Agua oxigenada» en una caja
ancha y baja, donde recortar dejaba solo la etiqueta; ese problema era del tamaño grande y sigue
resuelto ahí.

## La tarjeta de cliente son DOS cajas, no una

`components/dashboard/client-card.tsx`, desde el spec de Figma del 2026-10-04
(frame `1071:18173`). La de fuera lleva el estado como **borde izquierdo de
4px** y radio **10**; la de dentro es la tarjeta blanca, radio **14**, con borde
en los otros tres lados.

**Que el radio de dentro sea MAYOR es el truco, no un descuido.** Las esquinas
blancas se separan del borde exterior y dejan ver el color como una pestaña. Con
una sola caja — que es como estaba — el color era una raya dentro del relleno,
que es otra cosa.

Consecuencias que hay que respetar al tocarla:

- **La carcasa es una función, `clientCardShell(status)`**, no una constante: el
  color del borde depende del estado. Los dos sitios que la montan ya tenían el
  estado a mano.
- **Lo que deba verse sobre la superficie blanca va DENTRO de
  `CLIENT_CARD_INNER`.** La papelera mete ahí sus botones de Restaurar y
  Ocultar; si se quedaran fuera, flotarían sobre el borde de color.
- **`group-active` y no `active`** para el estado pulsado. Lo que se pulsa es el
  botón de fuera, y `:active` en CSS alcanza a los ancestros, nunca a los
  descendientes: en la caja interior no se dispararía jamás.

**El color de la barra no necesita 3:1** aunque codifique el estado — queda a
2,13:1 contra el blanco — porque el mismo estado va escrito en palabras en el
badge de al lado. Es la excepción que WCAG 1.4.11 contempla: la información no
depende solo del color. Quien quite ese badge convierte la barra en el único
portador y la deja fuera de norma.

### Una cifra, y una señal cuando hay otra

La tarjeta enseña **un** monto — el mayor — con su código de moneda. Apilaba los
dos libros hasta el 2026-10-04.

Pero un cliente puede deber en los dos, y entonces una sola cifra esconde
dinero. **Medido en dev ese mismo día: 4 de los 45 clientes con deuda debían en
dos monedas, y uno de ellos debía $102,22 junto a €4.000.** Por eso va un `+`
discreto detrás del código, con su texto para lector de pantalla. No está para
leerse: está para que la cifra de al lado no parezca la deuda entera.

**«El mayor» compara los importes en bruto y NO convierte a bolívares primero**,
que es la misma regla que usa la tarjeta de capital — las dos tienen que
coincidir o la lista y el total destacarían monedas distintas para el mismo
negocio. Límite conocido: las dos tasas andan un 12% separadas, así que bruto y
convertido solo discrepan cuando las dos deudas están dentro de ese margen, y lo
que cambia entonces es cuál va primero, nunca lo que se enseña.

## Reportes: los controles viven en la URL, no en el estado

`/reportes` tiene dos: el periodo (**7 días** / **30 días**) y un filtro por
cliente. Los dos son `?periodo=` y `?cliente=`, leídos por el Server Component y
aplicados **antes** de agrupar una sola barra.

No es purismo de URLs. Las series se agrupan en el servidor, así que un cambio
tiene que llegar hasta allí de todas formas; la alternativa — mandar los
movimientos al navegador y filtrarlos ahí — pondría el mes entero de una bodega
en un teléfono para tirar la mayoría. De paso, el botón atrás recorre lo que el
dueño miró y un enlace compartido enseña lo mismo.

**Los dos parámetros degradan en silencio.** Un `periodo` desconocido cae a 7
días y un `cliente` que no existe o está oculto se comporta como «sin filtro».
Son valores de una URL que alguien puede editar, heredar o teclear mal, y un
reporte no merece una pantalla de error por eso. Comprobado con
`?cliente=0000…&periodo=zzz`.

**30 días se agrupa por semanas, y no es pereza.** A 375px el dibujo tiene unos
310px: siete barras respiran, treinta serían 10px cada una contando el hueco —
una textura, no un gráfico. Son **cinco cubos de seis días**, y seis y no siete
para que el último cubo termine **hoy**: con semanas de calendario la última
barra sería una semana a medias y se leería como un desplome de actividad todos
los lunes. La etiqueta es el día en que empieza el cubo («12 oct»), porque un
nombre de día no significa nada cuando la barra cubre seis.

Comprobado con aritmética y no mirando barras: un cargo por día durante 30 días
da **6 en cada cubo y 30 en total**, uno de hace 29 días cae solo en el primero,
uno de hoy solo en el último, y uno de hace 30 no cae en ninguno.

**«Métricas totales» cambia a «Métricas de ‹nombre›»** con el filtro puesto. La
palabra «totales» del spec es justo lo que hace legible el estado filtrado: sin
ella, los números de una persona se enseñarían bajo un título que dice cubrir a
todos.

## Buttons

**Estas reglas aplican a los DOS repos: `Sevenz/dashboard` y `Sevenz/Web`
(sevenz.site y la calculadora).** Cada uno tiene su propia copia de
`components/ui/button.tsx`, así que un cambio aquí se debe allá.

- **Every labelled button is 40px tall** (`h-10`) — `default`, `sm` and `lg`
  differ only in padding and type size. A button is the same height in a
  dialog, a form, a page and the bottom bar.
- `xs` (24px) is the deliberate escape hatch for genuinely tight spots.
- `icon-*` sizes stay square; they have no label to align to.
- Primary action filled, secondary outlined. On a client's screen: "Agregar
  fiado" filled, "Agregar abono" outlined.
- **En el teléfono, un botón de acción ocupa todo el ancho.** Decisión del dueño
  el 2026-11-25, primero para la factura fiscal y, al preguntarle si valía solo
  ahí: *«En toda la app»*. Sus palabras: *«Todos debe ser fill container, es
  decir ocupar el ancho total de la pantalla en mobile/app, si hay dos en la
  misma fila, entonces ambos deben ocupar el ancho total de la pantalla con el
  gap de separador entre ellos»*.
  - **Uno en su fila**: todo el ancho de la pantalla, menos los márgenes
    laterales. Dentro de una tarjeta o un diálogo, todo su ancho interior.
  - **Dos en la misma fila**: mitad y mitad, con la separación entre ellos. A
    375px son 168px cada uno con 8px en medio (`flex gap-2` y `flex-1` en los
    dos), medido en los frames que ajustó él.
  - **Desde `md`**, el botón sigue abrazando su contenido (`w-full md:w-auto`),
    como en los frames web del dueño. En el enlace del cliente, él dejó el
    frame 41 a todo el ancho de su columna también en web.
  - **No son botones de acción**, y no se estiran: iconos (`icon-*`), `xs`,
    enlaces, chips, filtros, selectores de moneda y encabezados de tabla.
  - **Sin decidir**: un botón al lado de un texto en la misma fila («Editar»
    junto a un título, «Seleccionar» en una lista). Se pregunta antes de tocarlo.
- **La regla que desplaza**, del 2026-09-07, era «Un botón abraza su contenido.
  No se estira a `w-full` salvo que ocupe una fila entera por diseño», porque un
  botón de ancho completo debajo de una imagen se lee como una barra, no como
  una acción. Sigue valiendo desde `md`. En el teléfono se cambió sabiéndolo.
- **Lo que ya estaba construido no cumple todavía.** El 2026-11-25 una búsqueda
  por clases dio 154 usos de botón sin ancho completo. Es un techo, no una
  cuenta: incluye controles que no son de acción y botones que su contenedor ya
  estira. Se corrige cuando el dueño lo pida; lo nuevo nace cumpliéndola.

**Deriva encontrada el 2026-09-07:** la web nunca siguió la regla de los 40px.
Su `button.tsx` tenía `default: h-8`, `sm: h-7` y `lg: h-9` — 32, 28 y 36px —
mientras el dashboard llevaba 40 en los tres. Nadie lo notó porque las dos
copias del componente viven en repos distintos y esta regla solo estaba escrita
en uno. Corregido: los nueve botones de sevenz.site y de la calculadora miden
40px, verificado en el navegador.

**Los buscadores de clientes miden 40px** (`h-10` sobre el `Input`), decidido
el 2026-09-20: comparten vecindad con botones y con 32 se veían hundidos al
lado de ellos, y el disparador de Cartera ya medía 40 — el mismo buscador
tenía dos alturas según la pantalla.

**Known gap:** el resto de los `Input` y los `SelectTrigger` siguen en 32px,
así que un botón junto a un campo en la misma fila se ve más alto. La altura
del buscador se subió en su propio componente y NO en
`components/ui/input.tsx` a propósito: tocar la base mueve el alta de cliente,
los movimientos y el signup a la vez, y eso merece una pasada con sus propias
pruebas, no ir de polizón en un cambio del buscador.

**La fila de WhatsApp ya no es el ejemplo de ese hueco** (2026-09-21). El
disparador de `CountryCodeSelect` llevaba los 40px por defecto de `Button` al
lado de un `Input` de 32, y se veía en las cinco pantallas que lo montan:
signup, Mi negocio, alta de cliente, editar cliente e importar. Se bajó a
`h-8` **en el propio selector**, no en `button.tsx`.

La regla que resuelve el caso general, y que es la que hay que aplicar la
próxima vez: **la regla de los 40px habla de botones etiquetados, que se
alinean entre sí. Un control que es la mitad de un campo se alinea con su
campo, no con los botones.** Un `PopoverTrigger` que hace de select es un
campo. Y se baja el control, nunca se sube el `Input`: subirlo arreglaría esa
fila y desalinearía el formulario entero, que va a 32.

## Icon buttons inside cards

Stacked in a column on the right of the card, `size-4`, `text-muted-foreground`
turning `text-foreground` on hover. Always carry `aria-label`, and `aria-pressed`
when they toggle something.

Where lucide has no "off" variant of an icon — the chart toggle, for instance —
carry the state in colour and `aria-pressed` rather than inventing a glyph.

## Empty values

Keep the row and show `—`. Every record then has the same shape, and a missing
phone or address is itself visible rather than silently absent.

## Numbers, dates and money

- Amounts: through the app's formatters (`formatDisplayCurrency`, `formatBs`,
  `formatPriceAmount`), never a new `Intl.NumberFormat`. Use **one formatter for
  every number in a cell** — `toFixed()` beside a formatted number prints an
  English decimal point next to a Spanish comma.
- **Decimals by currency, and they live in `lib/money/decimals.ts`**: dollars
  and euros **2 or 3, each business's own choice** in «Mi negocio», 2 unless it
  chooses otherwise (`owners.usd_eur_decimals`, owner's decision of 2026-12-18:
  *«cada negocio puede seleccionar si trabajar con 2 ó 3 decimales»*. It replaces
  «Todo, siempre 3» of 2026-12-17, which shopkeepers found confusing), bolívares
  **4** (2026-11-17), pesos and USDT **2**.
  - The number is never assumed: `useUsdEurDecimals()` in a client component,
    `ownerUsdEurDecimals` on the server, `linkUsdEurDecimals` on a page a customer
    opens. Both faces always use the business's.
  - **A price somebody typed keeps its third decimal** (`$0,125`) in a business
    at 2 (*«Se queda en $0,125»*); what the app computes is rounded (`$0,13`).
    `formatPriceAmount` for the first, `formatComputedAmount` for the second.
  - **A sale, a layaway and an order keep the decimals they were made with**
    (`usd_eur_decimals` on each). Returning one computes with
    `useDecimalsMadeWith()` and writes with `useUsdEurDecimals()`.
- Round with `roundMoney`, compare with `moneyTolerance`, cap a field with
  `moneyDecimals`. Never write
  `Math.round(x * 100) / 100` or `0.005` for money again: that is how seventy
  places had to be found one by one the day the precision changed.
- A grouped money field is read with `parseMoneyInput`, never `parseAmount`:
  `parseAmount` reads «12,345» as twelve thousand, which with three decimals is
  a typed $12,345 a thousand times too big.
- The unit goes **on the amount**, not only in the column header: `Bs. 801,18`.
  Without it, a number beside a percentage reads as a second percentage.
- Dates: `es-VE` (`2 sept. 2026`, shorter than `es-CO`'s `2 de sept de 2026`),
  12-hour with `a. m.` / `p. m.`
- **Always pass an explicit `timeZone`.** Vercel runs UTC; formatting without
  one showed a Colombian owner 12:15 p. m. for a 7:15 a. m. event. Use the
  owner's country: `America/Caracas` or `America/Bogota`.

### «hoy» junto a una cifra en bolívares

Decisión del dueño el 2026-11-06. Un solo estándar para toda la app.

- **`Bs. 1.234,5678 hoy`**: la cifra se calculó con la tasa de hoy. Minúscula y después de la
  cifra, en la línea secundaria.
- **`Bs. 1.000,0000`**: se tecleó o quedó sellada. Nunca lleva «hoy», porque la palabra dice
  que mañana cambia.
- **`Bs. 1.234,5678 al día del pago`**: bolívares del momento de un pago. Se escribe con
  `alDiaDelPago`, y nunca «al día de pago».
- **`•••••• hoy`**: el mismo rótulo con el saldo oculto.

Se escribe con `formatBsHoy` o `conHoy`, de `lib/exchange-rate/format.ts`. Nunca a mano:
`qa:bs-hoy` falla. Vale en las dos vistas, salvo la imagen del comprobante del pedido.
Antes de cambiar Reportes, ver «Cada cambio en Reportes se evalúa contra las plantillas» en
`CLAUDE.md`. **Si un frame dibuja la línea sin «hoy», manda este estándar.** La razón
está en `CLAUDE.md`, «Una cifra del pasado no se calcula con datos de hoy».

## Responsive

- Mobile stacks, `sm:` and up sits side by side. The bottom nav is the
  exception at `md:` (see below).
- **Decide layout with CSS media queries, not `useIsMobile`.** The hook resolves
  after hydration, so a JS-gated element pops in a beat late and shoves content
  — worst on the cheap phones this app runs on. Reserve the hook for behaviour
  that genuinely cannot be expressed in CSS.
- An iPhone in landscape is **812px wide** and therefore gets the desktop
  layout. Anything that depends on the breakpoint must survive a rotation.
- The bottom nav is `md:hidden` (768px). The client screen's own layout splits
  at `sm:` (640px). These do not align — between 640 and 768 both the desktop
  layout and the bottom bar are visible. Known, not yet reconciled.
- On a client's screen below `sm`, the app header is replaced by a contextual
  bar. Ayuda and Notificaciones are then only reachable from Cartera.

### On the web (from `md`): the rules of 2026-11-29

Approved by the owner with the web proposal (Figma section `2363:26070`). A new screen on the
web follows them; one that does not is the drift these were written to stop.

- **Action buttons go on the RIGHT and hug their content** («Registrar», «Agregar abono»,
  «Venta o fiado»…), and a button that is full width on the phone («Compartir saldo vía
  WhatsApp») hugs its content from `md` (`w-full md:mx-auto md:w-fit`). Owner's adjustment:
  *«"Compartir saldo vía WhatsApp" debe ser hug con el contenido, botones "Agregar abono", "Venta
  o fiado", "Registrar" deben estar alineados a la derecha»*. **The one exception is the
  client's page**, whose body is a centred 560 px column: there «Agregar abono» and «Venta o
  fiado» are centred with it (*«frame 11 is the only exception»*).
- **Step screens and the client's page: one centred column of 560 px**,
  `md:mx-auto md:w-full md:max-w-[560px]` on the screen's root. Crear producto, the abono steps,
  the four steps of registering an order, and the client's body. The bottom buttons fill their
  column, so they stay 560 wide. With the sidebar open at 768 px only 480 px are left, and the
  column takes them: `max-w`, never a fixed width.
- **A list of clients: phone cards below `lg` (1024 px), the table from `lg`**, and «Puntaje» /
  «Último abono» only from `xl` (1280 px). Between `md` and `lg` the card carries the table's
  three actions beside it, outside its button (a button cannot hold buttons).
- **An action menu, not a bottom sheet**, when a desktop button offers choices («Registrar»): a
  `DropdownMenu` hanging from the button's right edge. The phone keeps the sheet. Both read the
  same option list (`OPCIONES` in `register-sheet.tsx`), so they cannot drift.
- **The sidebar folds to a 48 px strip of icons**, never away (`collapsible="icon"`), with every
  item's name as a `tooltip` and its own fold button in its header; it reopens as it was left
  (`sidebar_state`). Its `TooltipProvider` lives in `app-sidebar.tsx`: `Tooltip` throws without
  one, and the first build without it took every screen down in dev.
- **One fold button, the sidebar's.** The app bar (Reportes, Subir libreta, Mi negocio,
  Notificaciones) had its own and the owner removed it on 2026-11-29 after seeing both 50 px
  apart (*«sí, quítalo»*). Do not add another on a screen: the sidebar's is on all of them, and
  Ctrl+B works everywhere.

## The document field takes digits and nothing else

Every place that asks for a client's cédula uses `DocumentIdInput`, never a
bare `Input`. There are four: registering a client, editing one, the import
review table, and the modal on the public share link.

**Its label is "Cédula", in every one of them, since 2026-10-04.** It used to be
"Documento" in some and "Cédula/documento" in others, and the error messages
said "la cédula o documento". One word, chosen because it is what both markets
call the thing. A new screen that asks for it writes "Cédula" too — and if the
word ever changes again, `Web/lib/soporte.ts` quotes the label verbatim and has
to change in the same session, in its own repo, with its own deploy.

**The stored value is digits.** No prefix, no dots, no letters. That is what
keeps "pendiente" and "no tiene" out of the column — a shopkeeper in a hurry
will type anything to get past a required field, and junk there is what breaks
matching a person to a record later.

**Venezuela shows a "V-" cue beside the box.** Outside the input, never part of
the value. Colombia shows nothing: a Colombian cédula is plain digits, and half
the businesses on Sevenz are Colombian.

A first version stored the prefix and was dropped before release, on
2026-09-17. Worth knowing why, so nobody rebuilds it:

- Every Venezuelan record carried the same letter, so the field said nothing.
- The country already lives in `clients.document_country`, since migration 035.
- `normalizeDocumentId` had to strip the letter again to compare two records,
  so it was written only to be ignored — and it broke duplicate detection on
  the way in, silently, until a test caught it.

**A value with letters is left exactly as it is.** The field falls back to a
plain box with a note. Showing a foreign "E-12345678" in a digits box would
drop the E the next time anyone saved the form, which is losing a real fact
about a person by accident. Of the 158 documents in production, 154 are already
bare digits and 4 are something else.

## Traps that have actually bitten this codebase

**Un `mx-auto max-w-*` DENTRO de un flex column necesita `w-full`, o la
pantalla se desplaza en horizontal.** `body` es `flex flex-col`, así que cada
`<main>` es un ítem flex. Las márgenes automáticas de `mx-auto` lo convierten
en *shrink-to-fit*: en vez de ocupar el ancho del padre, mide **su propio
contenido**, y lo único que lo frena es el `max-w-*`. Con un hijo ancho —un
carrusel que se desliza, una tabla— el `main` se va a su máximo y **toda la
página se desborda**, no solo ese hijo.

Lo delata una medición de dos números: `document.documentElement.clientWidth`
dice 375 y `main.getBoundingClientRect().width` dice 672, que es
exactamente `max-w-2xl`. Si ves el máximo clavado, es esto.

**`min-w-0` NO lo arregla**, y es el primer intento de cualquiera porque es el
remedio del *otro* problema de flex —el hijo que no se deja encoger—. Aquí el
`main` no está siendo empujado por su hijo: está midiéndose a sí mismo porque
las márgenes automáticas se lo permiten. Lo que lo arregla es `w-full`, que
fija el ancho al del padre y deja al `max-w-*` como el tope que debía ser.

**Mordió el 2026-10-17**, en la pantalla del comprobante del catálogo, al
añadirle el carrusel «Otros productos». Las otras seis pantallas públicas
tenían la misma trampa armada y sin disparar — el hijo más ancho de cada una
cabía por casualidad. Se les puso `w-full` a todas. `/s/[token]` nunca falló
porque ya lo llevaba, y **esa es la única razón**.

**`Input` ignora tu tamaño de fuente desde 768px.** `components/ui/input.tsx`
trae `md:text-sm` en su clase base. Si le pasas `text-2xl` por `className`,
`tailwind-merge` sí elimina el `text-base` que choca —mismo grupo— pero **no
toca `md:text-sm`**, porque una variante responsive es otro grupo. Y Tailwind
emite las variantes responsive DESPUÉS de las utilidades base, así que a partir
de 768px gana la del componente.

Encontrado el 2026-09-07 en la calculadora: los montos, que debían ser lo más
grande de la tarjeta, se renderizaban a **14px en escritorio** y a 24px en
móvil. Llevaba así desde que se escribió. Pasó desapercibido porque toda la
verificación de este proyecto se hace a 375px, donde el bug no existe.

Regla: si le cambias el tamaño de fuente a un `Input`, pasa también la variante
—`text-2xl md:text-2xl`— o no se lo cambias. Y **mide `getComputedStyle` en las
dos anchuras**, no solo en la del teléfono: un tamaño puede estar correcto en
una y perdido en la otra, y una captura de móvil nunca lo va a mostrar.



**Never rely on `flex` and `hidden` in one class list.** Which wins is decided
by stylesheet order, not class order. Render conditionally instead.

**Wide content scrolls in its own box**, never the page:
`min-w-0 overflow-auto`. `min-w-0` is load-bearing — a flex child defaults to
`min-width: auto` and will push the whole page sideways rather than scroll.

**A fixed panel must be bounded to the space it has.** The rate popover grew
past the viewport and its inputs ended up off-screen. Use
`max-h-[var(--radix-popover-content-available-height)]` with `overflow-y-auto`.

**Overlays live at `z-50`.** Anything fixed that must sit under them — the
bottom bar — is `z-40`.

**Radix leaves dialogs mounted after closing**, flipping `data-state` to
`closed`. Test `[role="dialog"][data-state="open"]`, never mere presence, or
whatever you toggle stays toggled forever.

**One `data-tour` marker per visible target.** The tour resolves with
`querySelector`, which returns the first match in the DOM — duplicate the
marker and it can highlight a hidden element, stalling onboarding.

**A third-party component painted one thing with a literal instead of a token,
and only that thing broke.** Sonner routes every part of a toast through
`--normal-bg` / `--normal-text`, which `components/ui/sonner.tsx` maps to our
popover tokens — except the description, hardcoded `#3f3f3f` in light and
`#e8e8e8` in a theme sonner resolves *itself*. `next-themes`' provider is
mounted nowhere in this app, so sonner fell back to `system`, read the phone's
OS preference and picked its dark literal while our tokens stayed light.
Measured 2026-09-08 on the shipped build: title 19.8:1, description **1.23:1**
on the same white card. When a colour and the surface behind it come from two
different sources, they will eventually disagree; state both from the same
token pair (`color-mix(in oklab, var(--popover-foreground) 76%, var(--popover))`)
so the pair cannot come apart.

### Un Server Component no puede pasar una función como `children`

Encontrado el 2026-09-20 construyendo el buscador de Cartera. `ClientSearchSheet`
recibía `children` como render prop —`(close) => <Lista onNavigate={close} />`—
para que la vista previa pudiera cerrar la hoja al abrir un cliente. Compila,
pasa el typecheck, y revienta en ejecución con un **500 en la pantalla
principal**:

```
Error: Functions are not valid as a child of Client Component
```

`app/(app)/dashboard/page.tsx` es un Server Component, y React no puede
serializar una función a través de esa frontera. El typecheck no lo ve porque
no es un error de tipos: el tipo es correcto y el transporte no.

La regla, entonces: **un componente cliente que quiera dar algo a sus hijos
—cerrarse, su estado, lo que sea— lo pasa por contexto, no como prop**, en
cuanto exista la posibilidad de que quien lo monte sea una página. El patrón
render prop sigue siendo válido *entre* componentes cliente: `FilterChip`, en
`client-filters.tsx`, lo usa y funciona, porque quien lo monta es la hoja y no
la página.

### Un `DialogContent` es un `grid`, y su columna `auto` no encoge

`components/ui/dialog.tsx` monta el contenido con `display: grid` y sin
columnas declaradas. Eso crea una columna `auto`, y una columna `auto` **se
dimensiona al `max-content` del hijo más ancho**: si un hijo no puede encoger
por debajo de cierto ancho, la columna entera crece hasta él y arrastra a todos
los demás.

**Medido el 2026-10-10 en la ficha de producto, a 375px:**

| | |
|---|---|
| Ancho útil del diálogo | 343px |
| Ancho de su columna | **349,75px** |
| Scroll horizontal, contando el padding | **39px** |

**El síntoma engaña.** No se sale una fila: se salen **todas a la vez**, por los
mismos 7px, y lo que se ve es que el padding derecho ha desaparecido. Buscar
«qué fila se sale» no lleva a ningún sitio — hay que mirar la columna del grid.

**El arreglo es `grid-cols-[minmax(0,1fr)]`** en el `DialogContent`. `minmax`
con mínimo 0 le quita a la columna el suelo de `min-content`, que es justo lo
que le faltaba para poder encoger.

```tsx
<DialogContent className="grid-cols-[minmax(0,1fr)] max-h-[85vh] overflow-y-auto">
```

**Está puesto solo en esa pantalla, no en el componente compartido**, y eso es
`CT-64`: arreglarlo en `ui/dialog.tsx` lo cerraría para toda la app pero obliga
a volver a mirar cada diálogo que existe. Mientras tanto, cualquier diálogo con
una fila ancha —una etiqueta larga junto a un campo de ancho fijo, por
ejemplo— va a tropezar con esto.

### Un menú de Radix que se queda montado no devuelve el foco

Hermano del anterior, misma causa de fondo y síntoma distinto. Ya está escrito
más abajo que **Radix deja los diálogos montados al cerrarse**, con
`data-state` en `closed`. Lo que no estaba dicho es lo que eso le hace al
**foco**, y vale para los menús igual que para los diálogos.

Un `DropdownMenu` modal trae un `FocusScope` **atrapado**, y su restauración de
foco corre **al desmontar**. Si nunca se desmonta, nunca restaura, y mientras
tanto el atrapamiento sigue vivo: cualquier foco que el código mueva fuera se
lo devuelve al ítem, que ya está oculto.

Medido el 2026-10-09 en `/s/[token]`, abriendo una capa a pantalla completa
desde un ítem del menú:

```js
// al abrir la capa
document.activeElement.getAttribute('aria-label')  // "Más opciones", el ⋮ que
                                                   // la capa acaba de tapar
// forzando el foco a la flecha de volver
document.activeElement.getAttribute('role')        // "menuitem", se lo llevó
// al cerrar la capa
document.activeElement.tagName                     // "BODY"
```

**Por qué importa más de lo que parece:** no se ve. Con el dedo nadie lo nota,
porque el siguiente toque va donde el dedo quiera. Lo sufre quien navega con
teclado o con lector de pantalla, que se queda en un elemento invisible y cuyo
siguiente Tab recorre una página que ya no está delante.

**Qué hacer.** `modal={false}` en el menú, y devolver el foco a mano en cada
salida. Lo primero suelta el `FocusScope` —y de paso quita el
`pointer-events: none` del `<body>`, que es el mecanismo de la trampa de la
sección siguiente—; lo segundo sustituye la restauración que ya no va a correr.
`onCloseAutoFocus` **no** sirve de recambio: corre al desmontar, que es
justamente lo que no pasa. Está hecho así en `components/public/share-settings.tsx`.

La regla general: **al abrir una superficie propia desde un componente de
Radix, el foco es tuyo**, de ida y de vuelta. No se hereda.

### Un popup en portal dentro de un Dialog de Radix no recibe toques

Un Dialog modal de Radix pone `pointer-events: none` en el `<body>` y solo lo
reactiva dentro de su propio contenido. Un popup montado en un portal
**hermano** —de otra librería, o de Radix pero fuera de su árbol de capas—
hereda ese `none`, y los toques lo atraviesan.

Medido el 2026-09-20 con el Combobox de Base UI dentro del buscador de
Cartera, que vive en un `Sheet`, y `Sheet` es Radix Dialog:

```js
getComputedStyle(document.body).pointerEvents  // "none"
getComputedStyle(item).pointerEvents           // "none"
document.elementFromPoint(x, y)                // el chip "Estado", de detrás
```

**Por qué esto es peor que un fallo normal:** la lista se ve perfecta, no hay
error en consola, y con teclado funciona —las flechas y Enter no pasan por el
puntero—. Falla solo al tocar con el dedo, es decir en el teléfono, que es
donde trabajan los tenderos. Una revisión en escritorio lo da por bueno.

**Qué hacer.** Un `Popover` de Radix no lo sufre: es una `DismissableLayer`, y
Radix le devuelve `pointer-events: auto` a sus propias capas. Comprobado en el
selector de país, que es Popover + cmdk dentro del diálogo de nuevo cliente y
funciona sin parche alguno. Un popup que no monta en portal tampoco lo sufre,
porque nunca sale del árbol al que Radix sí enciende los eventos — es lo que
hace hoy el buscador de clientes.

La regla, más allá del componente: **al meter un popup de una librería dentro
de otra, lo primero que se prueba es un toque real** —`elementFromPoint` sobre
el elemento, no una captura—, no que se vea bien.

Base UI se instaló y se quitó el mismo día por esto. La alternativa no fue
"otra librería mejor": fue quitar el portal, que es lo que hacía posible el
fallo.
### Un solo buscador de clientes, en dos formas

La forma la decide **si el resultado se ve desde donde estás escribiendo**, no
el gusto:

- **`ClientSearchInline`** (`client-search-sheet.tsx`) — Clientes, Malas pagas,
  Papelera. Campo y chips en la pantalla, y nada que se despliegue: el
  resultado son las tarjetas de abajo, a dos centímetros del campo. Un
  desplegable ahí enseñaría lo mismo dos veces y taparía justo lo que acaba de
  filtrar.
- **`ClientSearchCartera`** (`client-search-cartera.tsx`) — solo Cartera. Ahí
  la lista queda al final del documento, detrás de las tarjetas de capital y
  la tira de tasas: escribir y no ver nada cambiar se lee como que el buscador
  está roto. Las coincidencias salen justo debajo del campo, flotando sobre la
  pantalla en vez de empujarla.

**Las coincidencias son siempre `ClientResultList`** (`client-result-list.tsx`):
nombre + documento, la misma en Cartera y en el diálogo de "Agregar
movimiento". Vivía como marcado suelto dentro del diálogo y se extrajo el
2026-09-20 al llevarla a Cartera — dos copias de una lista de personas y
cédulas se separan en cuanto alguien retoca una, y el documento es lo que
distingue a tres Marías del mismo barrio.

**Cartera busca Y filtra**, que es lo que la diferencia del diálogo. El diálogo
solo encuentra y abre; en Cartera el texto va al estado compartido, así que la
cartera del final queda recortada al mismo criterio. El efecto secundario que
conviene conocer: hay que vaciar el campo para recuperar la cartera entera, y
por eso el aspa está siempre a mano.

**Mientras la lista está abierta se apartan "Agregar movimiento" y las
tarjetas de capital**
(`HideWhileResults`). La lista flota justo encima de ellos: un toque en el
último resultado que se pase unos píxeles abriría el alta de un movimiento en
vez de la ficha del cliente, y el dueño acabaría escribiendo un fiado cuando
lo que quería era mirar una cuenta.

Se aparta el bloque entero de tarjetas, también la única de un negocio
colombiano: ocupa el mismo sitio que las dos de uno venezolano y la lista la
tapa igual.

Ese "está abierta" se calcula **en el proveedor, una sola vez**, y lo leen el
buscador y el botón. Si cada uno lo dedujera por su cuenta, bastaría que uno
cambiara de criterio para dejar el botón visible bajo una lista abierta — es
decir, para reintroducir justo el error que esto evita. Y el apagado va con
retardo por lo de siempre: el toque desenfoca el campo, y un botón que
reaparece en ese instante vuelve a ocupar el sitio donde el dedo ya está
bajando.

Los chips van **pegados a la lista que ordenan**, nunca junto al campo cuando
los dos están lejos. En Cartera vivieron un rato arriba del todo, a una
pantalla de distancia de lo que tocaban: elegir "Plazo vencido" no enseñaba
ningún cambio.
### Al buscar se aparta el subtítulo, nunca el título

En Clientes, Malas pagas y Papelera, mientras el campo de búsqueda tiene el
foco **y solo en teléfono**, se oculta el subtítulo de la pantalla. El título
se queda, y la barra inferior también. Lo gobierna
`search-focus-context.tsx` (`HideWhileSearching`), porque el campo vive en la
lista y el título lo pinta cada página, que es un Server Component.

**El título nunca se va.** Es lo que dice en qué pantalla estás, y perderlo al
escribir desorienta más de lo que las dos líneas que ocupa llegan a estorbar.
Se probó ocultándolo el 2026-09-20 y se revirtió el mismo día.

Lo que se gana depende de la pantalla: en Papelera el subtítulo son tres
líneas y se nota; en Clientes es una sola y casi no. Se aplica igual en las
tres, porque un comportamiento que cambia de pantalla en pantalla se aprende
peor que uno que siempre hace lo mismo.

**El rótulo "Clientes" solo lo lleva Cartera.** En Malas pagas y Papelera se
borró el 2026-09-20: el título de la pantalla ya dice de qué lista se trata, y
debajo hay tarjetas con nombre y saldo que no necesitan que se las presente.
Cartera sí lo conserva, porque ahí la lista es una sección más entre otras
—capital, tasas— y sin rótulo quedaría pegada a los totales.

Esa cabecera de Cartera es **solo título y salida**: `Clientes` a la izquierda
y "Ver todos" a la derecha. **Los chips van en su propia fila, debajo.**
Estuvieron un rato compartiendo fila con "Ver todos", en el sitio del título,
y se leía como si "Ordenar por" fuese el nombre de la sección.

**El retardo de 180ms al salir no es cosmético, y es la única parte delicada.**
El dueño toca la tarjeta de un cliente; eso quita el foco del campo. Si el
subtítulo volviera en ese instante, el contenido baja ENTRE que el dedo toca y
que el navegador decide sobre qué elemento fue el clic — y abre la ficha del
cliente de arriba. Devolver la cabecera solo después de que el clic se
resuelva lo evita. Al entrar no hay retardo: apartarse tiene que sentirse
inmediato.

Lo que hace este fallo peligroso es que **con ratón no aparece**: un clic de
ratón es instantáneo y gana la carrera. Solo se ve tocando con el dedo. La
prueba, entonces, es tocar la SEGUNDA tarjeta de la lista y comprobar que
abre esa y no la primera. Y sigue haciendo falta aunque ahora se mueva menos:
en Papelera el subtítulo son tres líneas, más que de sobra.

De md hacia arriba no se oculta nada: sobra sitio y no hay teclado que se coma
media pantalla.
## Hay dos capas de color, y elegir la equivocada se ve raro solo en un tema

**La paleta de marca** son tres valores fijos, con el MISMO color en claro y en
oscuro:

| Token | Valor | |
|---|---|---|
| `--brand-primary` | `#272727` | el gris oscuro de la marca |
| `--brand-secondary` | `#DADADA` | el gris claro |
| `--brand` | `#F66B02` | el naranja |
| `--brand-field` | `#525252` | el relleno del buscador de la cabecera |
| `--brand-field-border` | `#A1A1A1` | su borde — **no es decoración**, ver abajo |

Los dos últimos se añadieron el 2026-10-03 con la cabecera del Inicio. No son
colores de marca en el sentido de "irían en una tarjeta impresa": están en esta
capa porque **van sobre una superficie que no se invierte**, que es lo único que
decide. `--brand-field` vale lo mismo que `--chart-3` resuelve hoy, y aun así es
un token aparte: `--chart-3` es un color de GRÁFICO, y el día que alguien retoque
la escala de las barras se llevaría el buscador con ella.

**Los tokens semánticos** —`--primary`, `--secondary`, `--background`,
`--card`…— describen un ROL, no un color, y se invierten con el tema.

Cuál usar se decide con una sola pregunta:

> **¿Va sobre una superficie que NO cambia con el tema?** → la paleta de marca.
> **¿Es "el botón principal", "la superficie secundaria"?** → la semántica.

El caso que lo obliga, y que es fácil de no ver: el texto del buscador de la
cabecera va en `#DADADA` sobre `#272727`. Si usara `--secondary`, en tema
oscuro ese token vale gris oscuro — texto gris oscuro sobre fondo gris oscuro.
**El fallo no aparece en el tema en el que lo construyes**, que es lo que lo
hace caro: se descubre cuando alguien cambia el tema, meses después.

Al revés también: `--primary` adopta `#272727` en claro, pero en oscuro se
invierte a propósito, porque un botón oscuro sobre fondo oscuro no se ve. Si
una superficie no puede invertirse, no es `--primary`, es `--brand-primary`.

## El naranja de la marca es `--brand`, y no es `amber`

`#F66B02` — el mismo de `logo.svg` y de `icon.svg`. Vive en `globals.css` como
`--brand`, así que en clases se usa `text-brand`, `bg-brand`, `ring-brand`.

**Nunca se incrusta el hex suelto en un componente.** Estuvo sin token hasta el
2026-09-18 —solo había grises— y la primera pieza que lo necesitó fue el banner
de feedback de `/s/[token]`. Un hex suelto en un archivo es cómo empieza la
deriva: al segundo sitio ya nadie sabe cuál es el bueno.

**Y no se sustituye por `amber`.** En este código `amber-500/600` ya significa
**"plazo vencido"** — `client-card.tsx`, `balance-card.tsx`,
`credit-score-radial-chart.tsx`. Usarlo para un acento de marca haría que un
aviso de cobro y una invitación se vieran igual.

**Hoy solo va sobre superficies oscuras**, que se ven igual en claro y en
oscuro; por eso `--brand` tiene el mismo valor en los dos temas. Sobre fondo
blanco **no pasa el piso de contraste de abajo**: si algún día hace falta ahí,
hay que oscurecerlo en `globals.css` primero, no en el componente.

## El naranja sobre fondo claro es `--money-due`, no `--brand`

La sección de arriba prometía que si algún día el naranja tenía que ir sobre
blanco habría que oscurecerlo en `globals.css` primero. El 2026-10-04 llegó ese
día: el spec de Figma pintó la cifra del capital en `#F66B02`, que sobre el
blanco de la tarjeta da **2,99:1** — por debajo del 3:1 que WCAG pide **incluso
al texto grande**. Falla por una centésima, que es la peor forma de fallar,
porque nadie lo nota mirando.

`--money-due` es `#EB6100`: el mismo tono y el mismo croma en oklch, con menos
luminosidad. **3,36:1 sobre blanco y 5,88:1 sobre el fondo oscuro**, así que
vale igual en los dos temas y no hace falta invertirlo — es la excepción, no la
regla, y vale porque se midió, no porque se supusiera.

**Solo para la cifra grande del capital, que son 30px.** WCAG llama grande a
≥ 24px y le baja el piso a 3:1. A tamaño de texto normal el piso es 4,5 y este
color da 3,36 — o sea que **encoger esa cifra por debajo de 24px la deja fuera
de norma sin tocar el color**. Quien la use para una etiqueta de 12px habrá
elegido un color que no cumple, y el fallo no se verá.

Se llama como `--money-in` a propósito: no decora, dice de qué dinero se habla.
Y sustituye al `amber-600` que tenía esa cifra, lo cual **de paso arregla una
colisión**: en este código `amber` ya significa «plazo vencido», así que el
total de la cartera se pintaba del color de un aviso de mora.

## El verde de WhatsApp es `--brand-whatsapp`, y solo sirve sobre la cabecera

`#7EC070`, un valor en los dos temas, de la capa de marca. Vive ahí por dónde se
dibuja: desde el spec del 2026-10-04 el botón "Compartir saldo vía WhatsApp"
está DENTRO de la cabecera oscura de la ficha, que es `--brand-primary` y no se
invierte.

**Lo que había era un par que se invertía**, `text-[#128C4A] dark:text-[#25D366]`,
y el valor del tema claro queda a **3,47:1** contra `#272727` con una etiqueta de
17px. O sea: el tema que usa la mayoría era el que fallaba, y nada lo habría
dicho. `#7EC070` queda a 6,87:1.

**El límite, dicho por delante: sobre blanco es 2,17:1.** Este token es para la
cabecera y para nada más. Un botón verde sobre superficie clara necesita su
propio valor más oscuro — el mismo problema que `--money-due` resuelve para el
naranja.

**Y por eso ese botón no es `Button variant="outline"`.** Esa variante trae
`bg-background` —blanco en claro— y su borde es `--border`, que en oscuro es
blanco al 10% y sobre `#272727` se compone en un gris que no se ve. Es un
elemento propio con clases explícitas, igual que los chips de filtro y la flecha
de volver de las otras cabeceras, y por la misma razón.

### Y `variant="ghost"` tampoco. Ni ninguna variante, sobre esa banda

Es la misma trampa un paso más allá, y ya ha mordido tres veces: `outline` con
el botón de WhatsApp (2026-10-04), `emerald-700` con el de «Contactar vía
WhatsApp» (2026-10-17) y `ghost` con el `⋮` de la pantalla del cliente ese
mismo día. **Las tres veces el control se veía perfecto en la pantalla donde
se escribió y quedó ilegible al subirlo a la banda.**

`ghost` pinta `text-foreground`, que en el tema claro es casi negro. Negro
sobre `#272727` no es «poco contraste»: es un icono que no está. El dueño lo
reportó señalando una esquina vacía.

**La regla, entonces: un control que viva sobre `--brand-primary` escribe sus
colores a mano.** Blanco o `--brand-secondary` para el contenido,
`hover:bg-white/10`, y el anillo de foco en `white/40`. Son los mismos tres
que ya usan la flecha de volver de `PublicHeader` y los chips de filtro — si
dos controles comparten banda, comparten tokens, y si uno no se parece al
otro es que uno de los dos está mal.

**Cómo se comprueba, porque «se ve bien» no es una medida**: leer el color
calculado del icono y el fondo del `<header>` en el inspector y sacar el
cociente. El `⋮` arreglado da 14,94:1 sobre `#272727`; antes daba menos de
1,5:1. Un número medido se puede discutir; una impresión no.

## Las tarjetas oscuras son oscuras en los dos temas

Tres piezas de la app son oscuras a propósito: la cabecera del Inicio
(`components/dashboard/home-header.tsx`), el aviso "Instala Sevenz en tu
teléfono" (`components/install-app.tsx`) y el globo del recorrido de
bienvenida (`components/dashboard/tour-tooltip.tsx`). Las tres usan
`bg-brand-primary` y colores de texto `white/N`, no tokens de tema.

**`--brand-primary` vale `#272727` y vale LO MISMO en los dos temas**, igual que
`--brand`. Esa es la propiedad que lo hace seguro: lo que rompe el contraste
sobre un fondo fijo no es usar un token, es usar uno que cambia con el tema.

Fue `bg-[#272727]` literal en los dos archivos hasta el 2026-10-03. Pasó a
token cuando la cabecera del Inicio necesitó ese mismo gris: tres copias de un
hex se separan en cuanto alguien retoca una. La medición de abajo sigue siendo
válida porque el valor no cambió — solo dejó de estar escrito tres veces.

No es descuido. Una pieza oscura en medio de una pantalla clara está diciendo
"esto de aquí es lo nuevo, mírame", y eso solo funciona si contrasta con lo
que la rodea. Con `bg-popover` el globo sería blanco sobre blanco en tema
claro y dejaría de hacer lo único que tiene que hacer.

**Y esa frase tiene una consecuencia que costó descubrir el mismo día que se
escribió: "en medio de una pantalla clara" es una condición, no un adorno.** Al
estrenar la cabecera del Inicio, el aviso de instalación quedó justo debajo de
ella — bloque oscuro, 16px de blanco, bloque oscuro — y los dos se leían como una
sola mancha. El aviso seguía ahí y seguía siendo oscuro; lo que había perdido era
lo único que lo hacía un aviso. Se bajó a debajo de la tarjeta de capital, donde
vuelve a estar rodeado de blanco.

La regla, entonces: **antes de añadir una cuarta pieza oscura, mira qué tiene al
lado.** Dos de estas pegadas no suman énfasis, se lo quitan la una a la otra.

Y por eso el texto tampoco puede ir en tokens: **sobre un fondo fijo, un token
que cambia con el tema es exactamente lo que rompe el contraste sin que nadie
se entere.**

Medido sobre `#272727` el 2026-09-20:

| Color | Ratio | |
|---|---|---|
| blanco (título) | 14,94:1 | pass |
| `white/70` (cuerpo) | 8,04:1 | pass |
| `white/60` (paso, Saltar) | 6,36:1 | pass |
| `--brand` `#F66B02` (acción) | 5,00:1 | pass |

El naranja es el que va más justo. Si alguien aclara ese fondo, es el primero
que cae: vuelve a medirlo antes de tocarlo.

**El globo del recorrido es solo para onboarding.** No es un tooltip de uso
general: para una ayuda contextual normal está el popover del sistema, que sí
sigue el tema.

## La cabecera del Inicio: dos cosas que no se pueden tocar

`components/dashboard/home-header.tsx` y el campo de
`components/dashboard/client-search-cartera.tsx`, desde el 2026-10-03. Es el
único sitio de la app donde un campo de formulario vive sobre una superficie
oscura, y por eso tiene reglas propias. Todo lo de abajo sale de
`npm run qa:contraste`, no de mirarlo.

**1. El borde de 2px del buscador no es decoración.** El relleno del campo queda
a **1,91:1** contra la cabecera, por debajo del 3:1 que WCAG 1.4.11 pide a un
borde con significado. Lo que hace que el buscador se vea NO es su fondo: es el
borde. Quien lo quite por limpiar deja un campo invisible — y el fallo se
reportará como "el buscador no está", no como un problema de color.

**2. El placeholder no se puede atenuar.** Es lo que hace por defecto cualquier
otro input de este repo (`placeholder:text-muted-foreground`), y aquí falla a
CUALQUIER opacidad: 2,64:1 al 50%, 3,65:1 al 70% y todavía **4,24:1 al 80%**,
por debajo del 4,5:1 de texto normal. Va a opacidad completa o no va.

Que el placeholder y el texto escrito sean el mismo `#DADADA` es deliberado y
tiene un coste conocido: por color no se distingue un campo vacío de uno
escrito. Lo que los distingue es el icono — lupa cuando está vacío, aspa cuando
hay texto. La alternativa era el placeholder en blanco (7,71:1), que lo dejaría
MÁS brillante que el valor: justo al revés de lo que significa.

Medido sobre `#272727`:

| | Ratio | Piso | |
|---|---|---|---|
| saludo en blanco | 14,94:1 | 4,5 | pass |
| negocio y última conexión, `white/70` | 8,05:1 | 4,5 | pass |
| anillo de foco `white/40` | 3,65:1 | 3 | pass |
| contador rojo de avisos | 3,14:1 | 3 | pass, **justo** |
| número blanco dentro del contador | 4,76:1 | 4,5 | pass, **justo** |
| relleno del campo | 1,91:1 | 3 | **falla** — lo cubre el borde |
| borde `--brand-field-border` | 5,78:1 | 3 | pass |
| texto y placeholder `#DADADA` en el campo | 5,59:1 | 4,5 | pass |

**La sombra interior no es un riesgo.** Oscurece el borde superior del relleno,
y oscurecer el fondo de un texto CLARO le sube el contraste (de 5,59 a 7,71), no
se lo baja. Lo que empeora es la separación del relleno contra la cabecera — y de
esa, otra vez, se encarga el borde.

## Hay TRES cabeceras oscuras, y comparten la regla del colapso

| Cabecera | Pantallas | Lleva | Qué colapsa |
|---|---|---|---|
| `home-header.tsx` | Inicio | marca, menú, Notificaciones, saludo, negocio, buscador | el saludo y el negocio |
| `screen-header.tsx` | Clientes, Malas pagas, Papelera, Reportes | volver, título, subtítulo, buscador, filtros | el título y el subtítulo |
| `client-detail-header.tsx` | la ficha del cliente | volver, ⋮, foto, nombre, Cédula/Teléfono/Dirección, botón de WhatsApp | la foto, el nombre y los datos |

**Comparten superficie, no estructura.** Inicio no lleva flecha de volver porque
es la pantalla a la que se vuelve.

**La ficha del cliente es la única que SUBE el título al colapsar**, y la razón
es la diferencia entre los dos títulos. En Clientes el título dice "Clientes",
que ya lo sabes cuando llevas tres pantallazos. En la ficha dice de quién es la
cuenta que estás leyendo, que es justo lo único que no puedes reconstruir
mirando las filas. Se dibuja en un sitio o en el otro, **nunca en los dos**: dos
`h1` están mal como marcado y peor como cosa que mantener sincronizada.

**Las cinco rutas de cabecera oscura están listadas en `app-header.tsx`.** Esa
barra se esconde a TODOS los anchos en las cinco, no solo en teléfono. Quien
quite una de las tres componentes tiene que quitar su ruta de esa lista en el
mismo cambio, o esa pantalla se queda sin cabecera ninguna. Lo que sí comparten es **cuándo colapsan**, y
eso vive en `hooks/use-collapse-on-scroll.ts` — una copia, no dos. Las tres
reglas que hay dentro no son obvias y ninguna sobrevive a ser copiada a mano:

- **El umbral de colapso se MIDE, no se elige** — ver abajo, es lo que impide el
  parpadeo.
- **Congelado mientras el buscador tiene el foco**, porque en iOS el teclado
  desplaza la página solo y eso dispara un scroll que el dueño no ha hecho.

### El parpadeo del 2026-10-04, y por qué el umbral no es una constante

Reportado en una lista corta y medido el mismo día. La cabecera oscilaba a ~1 Hz,
para siempre:

| ms | alto | scrollY |
|---|---|---|
| 26 | 268 | 80 |
| 53 | 198 | **10** |
| 99 | 268 | 78 |
| 126 | 198 | **8** |

Esos 70px que pierde el scroll al colapsar son exactamente el alto del bloque que
se oculta, y **no** es la página quedándose sin recorrido: es **scroll
anchoring**. Cuando el contenido por encima del viewport se encoge, Chrome y
Firefox desplazan el scroll lo mismo para que lo que estás mirando no salte. El
hook leía ese scroll ya desplazado, lo veía por debajo del umbral de expansión,
expandía — lo que devolvía los 70px, lo que devolvía el scroll, lo que colapsaba
otra vez. **La decisión cambiaba su propia entrada.**

**La cura es aritmética, no una zona muerta más ancha.** Colapsar mueve el scroll
hacia abajo como mucho el alto `h` del bloque, así que si solo se colapsa por
encima de `h + umbral_de_expansión`, la posición después del desplazamiento nunca
cae bajo ese umbral y el bucle no puede arrancar. Eso hace que el umbral dependa
del contenido — por eso se mide: el subtítulo ocupa dos líneas en Malas pagas y
Papelera y una en Clientes.

**La intuición de «hacerlo más inmediato» empeoraba el fallo**: bajar el umbral
mete el colapso más adentro de la banda que produce el bucle.

En iOS vale por otro motivo: **Safari no implementa scroll anchoring**, así que
allí la posición simplemente no se mueve. En los dos casos el estado es estable
tras un solo cambio.

**Lo que se probó y NO está**: un guardia que se negaba a colapsar en páginas
cortas. Tenía su propio bucle — colapsar acortaba el documento, lo que metía la
página por debajo del guardia, lo que la forzaba abierta, lo que la volvía larga
otra vez. Un guardia contra la oscilación que oscilaba.

**Qué colapsa en cada una**: en Inicio el saludo; en las otras tres el título y
el subtítulo. En las dos se quedan arriba el buscador y lo que haya de
controles — en una lista, filtrar sin tener que subir es lo que se hace una y
otra vez, y el título dice algo que ya sabes para cuando has bajado.

### El borde de los chips también carga peso

El spec dibujó los chips de filtro con borde `#525252` sobre la cabecera:
**1,91:1**, el mismo número que hacía invisible el buscador de Inicio. Y un chip
**no tiene relleno**, así que sin borde visible es una palabra con una flechita
al lado.

Usan `--brand-field-border` (5,78:1) a **1px**, donde el campo lo lleva a 2px.
Un solo color de borde para todos los controles de esa superficie, y el grosor
es lo que dice cuál es el principal.

### El estado de los filtros vive en la pantalla, no en la tabla

Desde el 2026-10-04 las tres montan `ClientFilterProvider`, porque el buscador y
los chips están en la cabecera y la lista está debajo: dos estados separados
dejarían una lista filtrada de una manera y unos chips diciendo otra.
`ClientTable` ya sabía reconocerlo — si el estado le llega por contexto, no monta
su propio `ClientSearchInline`.

**Papelera filtra por el saldo congelado al ocultar**, no por el actual, para que
los filtros cuadren con las cifras impresas en sus tarjetas. Eso llega como el
modo `balances="al-ocultar"` y **no como la función accesora que era**: el
proveedor lo monta un Server Component, y una función no cruza esa frontera.

## La cabecera del Inicio se pega entera, y hay una razón

El primer intento fue sin JavaScript: `sticky` en la fila de la marca y `sticky`
en el buscador, dejando que el saludo se fuera solo entre las dos. Cero estado,
cero salto. **No funciona**, y el motivo es el que más cuesta ver de `sticky`:

> Un elemento `sticky` solo se pega **dentro de su bloque contenedor**.

Si ese contenedor es el div oscuro —168px de alto—, al pasar de 168px de scroll
las dos filas se despegan y se van con él. La cabecera se quedaría arriba
exactamente hasta el momento en que empieza a hacer falta.

Pegando el bloque ENTERO, su contenedor pasa a ser la columna de la pantalla, que
llega hasta el final. El precio es que el saludo se esconde con estado, y eso
trae dos guardias que no son afinado fino:

- **Histéresis** (colapsa a 64px, se expande por debajo de 24). Con un solo
  umbral, el salto que produce el propio colapso puede devolver el scroll justo
  por debajo de él, que vuelve a expandir, que vuelve a saltar.
- **No colapsa si la página no tiene hacia dónde bajar.** Esconder el saludo
  acorta el documento ~56px; en la cartera de un dueño con dos clientes eso basta
  para que el navegador recorte el scroll y la cabecera se reabra sola.

Y una tercera cosa, que es de iPhone: **mientras el buscador tiene el foco, el
scroll no cuenta.** En iOS, abrir el teclado redimensiona la ventana y desplaza
la página para traer el campo a la vista — un scroll que el dueño no ha hecho.
Sin ese congelado, tocar el buscador colapsa la cabecera y mueve el campo justo
cuando el dedo acaba de aterrizar en él. El `focused` que lo decide es **el
mismo** que decide si se pinta la lista de coincidencias
(`client-filter-context.tsx`), no uno nuevo: dos ideas de "está buscando" en la
misma pantalla acaban desincronizadas, y el síntoma sería el campo moviéndose
bajo el dedo.

## La barra de abajo: cuatro destinos, un menú, y nada que escriba

`components/dashboard/mobile-nav.tsx`. Cinco huecos — Inicio, Reportes,
Catálogo, Clientes, Menú — y **ninguno de ellos escribe nada**. Agregar salió de la barra
el 2026-10-03 y pasó a un botón flotante, por una razón que vale para cualquier
barra futura:

> En una fila de cuatro cajas idénticas, tres que navegan y una que abre un
> formulario, **lo único que escribe se ve igual que lo que solo te mueve.**
> Flotando, es el único control que evidentemente no es un destino.

**El activo se marca con pastilla Y subrayado.** La Entrega 3 salió solo con
subrayado; el spec de Figma del 2026-10-04 pedía solo la pastilla gris
`#F5F5F5` (que es `--muted`), y el dueño resolvió el choque con «las dos
cosas». No es indecisión, y medirlo lo explica:

| | Ratio contra el blanco | |
|---|---|---|
| La pastilla `#F5F5F5` | **1,09:1** | prácticamente invisible |
| El subrayado | 19,79:1 | sólido |

**La pastilla sola no marca nada en un teléfono barato al sol** — es un gris al
4% sobre blanco, lo primero que desaparece. Da la sensación de bloque
seleccionado cuando se ve, y cuando no se ve, no deja nada. El subrayado es lo
que carga el significado; la pastilla lo acompaña.

**La raya está siempre en el DOM**, transparente cuando no toca. Pintarla solo
en el activo subiría 5px todas las etiquetas al cambiar de pantalla — cuatro
alturas distintas durante una sola navegación. La pastilla sí puede ir y venir,
porque envuelve el contenido en vez de ponerse debajo.

**El botón flotante vive DENTRO de `MobileNav`, no en su propio archivo.** No es
pereza: las cuatro condiciones que apagan la barra —hay un diálogo abierto, el
teclado está arriba, hay una libreta en revisión, estamos en la ficha de un
cliente— le aplican exactamente igual. Un componente aparte tendría que copiar
las cuatro, y el día que una cambiara, el botón sobreviviría a un teclado del
que la barra sí se apartó.

## NADA PEGADO AL BORDE INFERIOR SOBREVIVE AL TECLADO. NUNCA.

**Si una pantalla tiene un campo que se escribe y algo pegado abajo —un botón,
un aviso, una barra, una casilla—, eso se esconde mientras el teclado está
arriba.** No es una mejora: es un requisito, y el dueño lo ha tenido que pedir
**tres veces**.

| Cuándo | Qué tapaba | Qué se hizo |
|---|---|---|
| 2026-10-18 | «Registrar y finalizar» sobre el campo Documento | Nació `StickyActions` |
| 2026-10-20 | «Pagar» y el aviso de WhatsApp sobre el teclado numérico | `abono-monto.tsx` llevaba las clases COPIADAS a mano en vez de montar `StickyActions` |
| 2026-10-21 | Lo mismo, llegando desde «Pagar» del detalle de un fiado | El componente sí montaba `StickyActions`; lo que falló fue el hook |

Sus palabras la tercera vez: *«te lo he dicho mil veces»*. Tenía razón.

### Por qué se repite, que es lo que hay que entender

**Cada vez ha fallado por un motivo distinto, y ninguno se parecía al
anterior.** Por eso arreglar el caso no bastó ninguna de las dos primeras
veces:

1. La primera no había componente.
2. La segunda había componente y una pantalla tenía su copia a mano. Las clases
   eran casi iguales —`gap-3` contra `gap-4`— así que a la vista no se
   distinguía del original, pero no heredaba lo único que el original añade.
3. La tercera el componente estaba bien montado y **el detector de teclado se
   quedó ciego**: calibra una referencia al montar y solo la sube, así que una
   pantalla que nace con el teclado arriba —o con el viewport sin estabilizar
   tras una navegación— graba la referencia mal y ya no detecta nada.

### Las tres cosas que hay que hacer, y las tres hacen falta

1. **Montar `StickyActions`**, nunca copiar sus clases. Si hace falta algo que
   no tiene, se le añade a él.
2. **Meter DENTRO todo lo que va pegado abajo**: el botón, el aviso de
   WhatsApp, la casilla del permiso, los mensajes de error que acompañan. En la
   captura del 2026-10-21 lo que tapaba el campo no era solo el botón.
3. **Probarlo con el teclado abierto llegando por cada puerta.** La del
   2026-10-21 entró por una NAVEGACIÓN (`/abonos/nuevo/<id>/monto` desde el
   detalle), no por un cambio de paso, y esa diferencia fue justo la que
   rompió el detector.

### Lo que va dentro de `StickyActions` no puede ser dueño de una hoja

`StickyActions` **desmonta** a sus hijos con el teclado arriba (`return null`), no los esconde.
Así que un botón de ahí dentro que guarde en su estado una hoja abierta, y la dibuje, la pierde
en cuanto algo de esa hoja abre el teclado: un buscador, el formulario de «Crear».

Pasó el 2026-12-22 en «Agregar al pedido» (`order-add-product.tsx`): el dueño tocaba «Buscar
producto» o «Crear» y la hoja se cerraba antes de escribir nada. **La forma que funciona** es la
de la barra de navegación con «Registrar»: el estado y la hoja viven en un componente de fuera
(`OrderAddProductProvider`, que envuelve la barra), y el botón de dentro solo la abre. Un aviso
sin campos (un `AlertDialog` de confirmar) no sufre esto, porque no abre el teclado.

### El detector mira DOS señales, y no es redundancia

`useKeyboardOpen` combina:

- **La referencia histórica** — el alto de la ventana la última vez que no
  había nada enfocado. Es lo que funciona en los Android que redimensionan la
  ventana entera.
- **La superposición** — `documentElement.clientHeight − visualViewport.height`.
  En iOS el teclado se superpone: el viewport visual encoge y el de maquetación
  no. **No tiene memoria**, así que es la que salva el caso de nacer con el
  teclado ya arriba.

Basta con que **una** diga que hay teclado. Cada una cubre el sistema donde la
otra no ve nada, y la segunda existe porque la primera puede nacer mal
calibrada — que es exactamente lo que pasó el 2026-10-21.

### Y no se puede comprobar en el panel del navegador

El emulador de viewport **desenfoca el campo al cambiar de tamaño**, así que
simular un teclado ahí apaga la condición que se quiere medir. Está comprobado
con un control en `/clients/nuevo`. **La única prueba válida es un teléfono
real**, y hasta entonces la fila de QA dice «no probado», no «pasa».


**Y una consecuencia que hay que respetar al añadir un hueco:** desde que la
barra lleva «Menú», la cabecera del Inicio ya no lleva hamburguesa en teléfono
—solo de `md` hacia arriba, donde no hay barra— y `/reportes` se salió de la
barra superior en teléfono por lo mismo. Dos puertas al mismo cajón en la misma
pantalla no es redundancia útil, es una de las dos sin explicación.

### Pasó de cuatro huecos a cinco el 2026-10-09, y lo que eso costó

**Decisión del dueño**, del frame `1175:5881`: Catálogo entra en la barra.

Aquí estaba escrito que la barra tenía cuatro y **por qué cuatro**: cuatro es lo
que alcanza un pulgar sin leer, y proteger ese presupuesto fue parte del motivo
por el que «Agregar» se fue a un flotante el 2026-10-03. **Esa razón no se
borra, se queda anotada debajo de la nueva**, porque era una medida y no un
gusto — y si algún día esto se revierte, el argumento ya está aquí.

Lo que se midió al cambiarlo:

| | Ancho de cada hueco a 375px |
|---|---|
| Cuatro huecos | 93px |
| **Cinco huecos** | **75px** |

75px sigue por encima del mínimo táctil de 44px con holgura, pero es el número
que hay que volver a mirar si alguien reporta toques errados. No se añade un
sexto sin medir otra vez.

**Lo que compró el hueco:** el catálogo es la pantalla que el tendero abre *a
media venta*, con un cliente delante preguntando un precio. El menú lateral son
dos toques y una lectura; la barra es uno.

**Y Catálogo SALIÓ del menú lateral en el mismo cambio.** Estuvo ahí un solo
día. Dejarlo en los dos sitios era el atajo obvio y es exactamente lo que el
párrafo de arriba desaconseja: dos puertas al mismo cajón.

#### Fue y volvió dos veces más. Las tres decisiones, con su fecha

Lo de arriba sigue siendo el argumento; lo de abajo es lo que hay hoy.

| Cuándo | Qué | Por qué |
|---|---|---|
| 2026-10-09 | Entra en la barra, sale del lateral | Es la pantalla que se abre a media venta: la barra es un toque |
| 2026-10-12 | **Se esconde de las dos** | No se lanza todavía. `CATALOGO_VISIBLE = false`, un interruptor y no borrar líneas |
| 2026-10-14 | **Vuelve, y a los DOS sitios** | Decisión del dueño al retomarlo con el frame `1192:4185` |

**La decisión del 14 desplaza la del 9, no la anula.** El catálogo es hoy la
única pantalla con dos puertas, y es deliberado: en el teléfono se llega por la
barra, de un toque, y el lateral es por donde se busca lo que todavía no se usa
a diario — que es exactamente donde mira un tendero que aún no tiene el hábito
de una función nueva. Cuando lo tenga, la del lateral sobra, y ese es el
momento de volver a leer el párrafo de arriba.

Medido otra vez el 2026-10-14 al devolverlo: cinco huecos, **75px cada uno a
375px**, el mismo número de la tabla. Y en el lateral va **entre Malas pagas y
Papelera**, no al final: el `gapBefore` de Papelera marca dónde acaban las
pantallas del día a día y empiezan las ocasionales, y el catálogo es de las
primeras.

### El alto de la barra vive en `--nav-bar-h`, y no en tres clases sueltas

Frame `1421:15026`, 2026-10-18. La barra mide **88px**: 8 de aire arriba, los
64 de la fila de los cinco, y 16 abajo — los 8 del frame más 8 que el dueño
pidió para *«levantarlo del widget inferior del teléfono»*. Encima de todo eso
va `env(safe-area-inset-bottom)`, que en un iPhone añade los 34 de su raya y en
un Android o un escritorio vale 0 — que es justo el caso que se veía pegado al
filo.

**Esa medida la tienen que saber otros dos sitios**: la franja que `AppMain`
reserva debajo de cada pantalla, y el `bottom` del botón flotante. Estaban
escritos a mano como `4rem` en tres clases distintas. Tres copias de un número
que tiene que cuadrar al píxel: el día que la barra crece y una no se entera, el
último botón de una pantalla queda debajo de ella.

**Por qué una variable CSS y no una constante de TypeScript**: Tailwind genera
las clases leyendo el texto de los ficheros, así que `` `pb-[calc(${ALTO}+…)]` ``
no existe en la hoja de estilos. Una variable CSS **sí** viaja dentro de una
clase literal: `pb-[calc(var(--nav-bar-h)+env(safe-area-inset-bottom)+1rem)]`
es texto fijo, y el valor cambia en un solo sitio.

### Los tres estados de un elemento de la barra

Del mismo frame, y los tres los pidió el dueño el 2026-10-18:

| Estado | Qué se ve |
|---|---|
| Seleccionado | Chip `bg-muted`, borde inferior de 4px en `foreground`, rótulo en tinta |
| Normal | Sin chip, icono y rótulo en `muted-foreground` |
| Pulsado | El chip aparece en `bg-muted/60` mientras el dedo está encima |

**El subrayado es del chip, no una pastilla aparte.** Hasta ese día eran dos
cajas apiladas con un hueco entre ellas, y la rayita medía 24px fuera cual
fuera el rótulo. Con `border-b-4` mide lo que mide el chip, siempre. Y el borde
se pinta **transparente** cuando no está seleccionado en vez de no ponerse: así
los cinco chips miden igual y el rótulo no sube cuatro píxeles al cambiar de
pantalla.

**El pulsado no es adorno.** Entre tocar y que llegue la pantalla no pasaba
NADA visible, y en un teléfono lento eso se lee como que el toque no entró. Va
con el `active:` de CSS, que dispara con el dedo sin JavaScript y sin esperar
al enrutador — al revés que el círculo girando, que solo aparece cuando Next ya
empezó a navegar.

**No hay `hover:`**, a propósito: la barra es `md:hidden`, así que solo existe
donde no hay ratón, y ahí un `hover` se queda pegado después de tocar.

#### Lo que NO se marca, y por qué

- **Una subruta no marca a su padre.** En `/clients/123`, `/malas-pagas`,
  `/papelera` o `/profile` no se enciende ninguno. Decisión del dueño el
  2026-10-18, preguntada antes de tocarlo: esas pantallas son destinos propios,
  no la sección.
- **Menú nunca se marca.** Abre una hoja que tapa la pantalla, y esa hoja
  desmonta la barra entera — marcarla no se lo enseñaría a nadie. Cambiar eso
  significa cambiar cómo se desmonta la barra, que es justo lo que colgó la app
  el 2026-10-18 (ver el apartado del componente que se desmonta solo).

#### El icono relleno al seleccionar: medido, y no sale con lucide

El dueño lo pidió el 2026-10-18. **`fill="currentColor"` sobre los iconos de
lucide no sirve**, y no es una opinión: se renderizaron los cinco y se miraron.
`Home` se convierte en un pentágono sólido sin tejado, `ChartColumn` en una
esquina irreconocible y `Package` en un hexágono liso sin las aristas de la
caja. Solo `Users` aguanta, y `Menu` no cambia porque no tiene ningún trazo
cerrado.

La razón es estructural: los iconos de lucide son **trazos**, no siluetas.
Rellenarlos rellena el hueco que el trazo dibujaba. Tenerlos rellenos exige
otro juego de iconos — Material Symbols, que es el que usa el frame y sí trae
contorno y relleno del mismo icono — y eso es cambiar la familia de iconos de
la barra, no un atributo. Queda pendiente de decisión.

### El flotante cambia de etiqueta según la pantalla

En `/productos` el botón flotante dice **«Crear producto»** y navega a
`/productos?nuevo=1`; en el resto dice «Agregar» y navega a
`/dashboard?nuevo=1`. Sigue siendo **el mismo botón**, por la razón de arriba:
las cuatro condiciones que lo apagan viven en `MobileNav`.

Esto arregla un fallo encontrado rindiendo la pantalla el 2026-10-09: el
catálogo tenía su propio botón «Agregar producto» mientras el flotante decía
«Agregar» y abría **Registrar movimiento**. Dos controles, una palabra, dos
cajones distintos — y el flotante es el grande.

**La pantalla destino abre su diálogo desde el marcador `?nuevo=1`**, igual que
Inicio. Ese mecanismo tiene dos trampas ya documentadas en
`client-search-dialog.tsx` y las dos costaron una entrega: un pestillo de una
sola vez hace que solo funcione el primer toque, y limpiar el marcador con
`history.replaceState` en vez del router deja al router creyendo que sigue en
`?nuevo=1`, así que el siguiente toque gira el spinner y no abre nada.

### El flotante cambió otra vez el 2026-10-18: ahora dice «Registrar» y abre una hoja

El rótulo y el destino los cambió el dueño ese día. Fuera del catálogo ya no
navega a ningún sitio: abre una hoja con **Nuevo cliente**, **Fiado o venta** y
**Abono** (frame `1389:11227`). Dentro del catálogo sigue diciendo «Crear
producto» y navegando a `?nuevo=1`, que es el único camino que todavía navega
desde ese botón.

**Por qué dejó de llevar a un sitio**: con la venta dentro de Sevenz ya no hay
una acción por defecto evidente. Mientras era solo un libro de fiados,
«Agregar» podía significar «agregar un movimiento» sin ambigüedad; ahora el
tendero que viene a anotar un abono y el que viene de vender son el mismo
número de tenderos, y un botón que elija por ellos se equivoca con la mitad.

## La fila de la flecha es UN componente: `ScreenBackRow`

Notificaciones, Mi negocio, Subir libreta, la ficha de un pedido y todo el
flujo de registrar comparten la misma cabecera: barra pegada arriba, de borde
a borde, con línea inferior y la flecha a la izquierda. Es
`components/dashboard/screen-back-row.tsx` y se usa tal cual.

**Hasta el 2026-10-18 eran cuatro copias escritas a mano**, carácter a
carácter, del mismo `sticky top-0 z-20 -mx-4 -mt-4 … border-b … px-4 py-3`. No
fue descuido: `app-header.tsx` incluso lo documentaba —*«any new screen that
copies the "-mx-4 -mt-4 … sm:hidden" back-arrow row belongs in this list
too»*— y aun así la quinta copia iba a entrar con la venta. Lo cortó el dueño:
*«los headers… deben ser el mismo componente ya aplicado en la pantalla
Notificaciones»*.

Dos cosas que el componente guarda y conviene no redescubrir:

- **Los márgenes negativos no son decorativos.** `AppMain` envuelve toda
  pantalla en `p-4`; `-mx-4 -mt-4` cancelan ese padding para que la barra
  llegue a los bordes, y su propio `px-4` lo devuelve para que la flecha quede
  alineada con el contenido de debajo. Si `AppMain` deja de poner `p-4`, esto
  se sale de la pantalla.
- **`soloEnTelefono` por defecto es `true`**, porque en las cuatro pantallas
  originales esta barra SUSTITUYE a la cabecera de la app, que vuelve a partir
  de `sm`. El flujo de registrar lo pasa a `false`: ahí `app-header.tsx`
  esconde su barra a todas las anchuras, así que sin esto un escritorio se
  queda sin salida.

## `AppMain` ya pone los 16px laterales. No se vuelven a poner.

Toda pantalla vive dentro de `<main class="… p-4 …">`. Un `p-4` propio en la
raíz de la pantalla no sustituye a ese: **se suma**, y el resultado son 32px de
margen lateral en vez de 16.

**Pasó en las tres pantallas del flujo de registrar a la vez**, y se descubrió
con el inspector abierto, no leyendo código: el dueño señaló el `.p-4` y dijo
*«los que agregaste son muy altos»*. Preguntado cuánto quería, contestó 16px —
exactamente lo que `AppMain` ya ponía. El arreglo no fue cambiar un número:
fue quitar el segundo.

Por eso una pantalla nueva empieza con `flex flex-col gap-4` y **sin padding**,
y solo añade `py-*` donde haga falta ritmo vertical.

### El aire debajo del último botón: 40px en el flujo de registrar

A petición del dueño el 2026-10-18: *«para que los botones no queden tan
pegados a la parte inferior del teléfono ni el widget»*. Son 2,5rem, los pone
`AppMain` y se miden hasta lo que haya debajo — el filo de la pantalla donde no
hay barra, la barra donde la hay.

**No es el nuevo valor de toda la app.** En una pantalla de lista los 16px de
siempre son correctos, porque lo último no es un botón sino una fila más. Aquí
lo último SÍ es el botón que cierra la venta.

Y el contenedor del botón no vuelve a pagar su propio `pb`: con `py-4` encima,
los 40 se convierten en 56. En el flujo, `pt-4`.

### Una clase de Tailwind NO se puede componer con una variable

```tsx
// NO: esta clase no existe en la hoja de estilos y el padding no se aplica.
const aire = cond ? "2.5rem" : "1rem";
className={`pb-[calc(env(safe-area-inset-bottom)+${aire})]`}
```

Tailwind genera CSS **leyendo el texto de los ficheros**. Una clase formada en
tiempo de ejecución no aparece en ese texto, así que no se genera. No da error
de tipos ni de compilación: la pantalla sale sin ese padding y parece que el
cambio no se hizo. Las variantes se escriben enteras, una por rama, aunque sean
cuatro líneas casi iguales — ver `app-main.tsx`.

## La tarjeta de producto del asistente es clara, no un mosaico oscuro

Frame `1389:8364`, 2026-10-18. La foto va en su propio recuadro arriba (127px)
y el texto en tinta debajo, sobre blanco y con borde.

**Lo que se gana sobre la versión anterior**, que era la foto a sangre con el
nombre en blanco encima de un degradado: ese degradado existía para garantizar
el contraste pasara lo que pasara en la imagen. Era una defensa contra la foto,
y costaba oscurecer la mitad de abajo de TODAS las fotos, tuvieran o no el
problema. Separando los dos, el texto ya no depende de la imagen y la imagen se
ve entera.

Tres decisiones del dueño el mismo día, preguntadas antes de construir:

- **El «+» no es un botón**, aunque sobre blanco lo parezca mucho más: abre el
  detalle, igual que toda la tarjeta. Un solo blanco que tocar, y la cantidad,
  la moneda y el escalón se eligen en la hoja. (Además, un `<button>` dentro de
  otro no es HTML válido.)
- **La bandera de la moneda se queda** aunque el frame dibuje el precio pelado:
  un negocio venezolano vende en dólares y en euros, y sin ella «$10,00» y
  «€10,00» se distinguen por un carácter al final de la línea.
- **El «· al mayor» se va**: el escalón se ve entero en el detalle, con su
  cantidad mínima al lado, y ahí sí significa algo.

Y el recuadro gris sin foto lleva las iniciales del producto, no se queda liso:
un gris plano se lee como una imagen que todavía está cargando. Ver «UN PRODUCTO
SIN FOTO ENSEÑA SUS INICIALES».

### Un `startsWith` de ruta alcanza a las pantallas que todavía no existen

**`/ventas` dejó de significar «el asistente» el 2026-10-18**, el día que nació
`/ventas/<id>`, el resumen de la venta (frame `1389:8595`). Hasta esa mañana la
barra de abajo y la cabecera lo escondían todo con un
`pathname.startsWith("/ventas")`, y era correcto: no había más que el asistente
debajo de ese prefijo.

**La ruta nueva heredó el escondite sin que nadie lo decidiera.** El frame del
resumen dibuja la barra, y esa pantalla **no tiene cabecera**: sin la barra se
queda sin ninguna salida. El `startsWith` no falla, no avisa y no sale en
ningún diff — la regla que escondía la barra está en `mobile-nav.tsx`, y quien
escribe la pantalla nueva no tiene razón para abrir ese archivo. Es el mismo
fallo que ya le pasó a `/papelera`, al catálogo y al propio asistente, pero al
revés: ahí sobraba una barra, aquí faltaba.

**La regla, entonces**: al añadir una ruta bajo un prefijo que ya aparece en
`mobile-nav.tsx` o en `app-header.tsx`, se abren los dos y se decide si el
prefijo todavía dice lo que quería decir. Hoy son
`startsWith("/ventas/nueva")` para el asistente —ni barra ni flotante— y
cualquier otra `/ventas/` para el resumen, que lleva barra y **no** flotante:
«Registrar» empieza OTRA venta, encima del resumen de la que se acaba de hacer.

### La imagen que se comparte es OTRO frame, no una deducción del de la pantalla

Lo que se comparte y lo que se mira no son la misma pieza, y la diferencia no
se adivina: el resumen de una venta tiene **dos frames** —`1414:12447` la
pantalla, `1414:12570` la imagen— y lo que cambia entre ellos es justo lo que
depende de dónde se mira cada una.

| | Pantalla | Imagen |
|---|---|---|
| Barra de abajo | sí | no |
| Botón «Compartir» | sí | no |
| Logo, aviso antifraude, `sevenz.site` | no | sí |
| Datos del comprador | sí | sí |

La pantalla la mira el tendero dentro de Sevenz; la imagen acaba en un chat
donde no se ve nada más nuestro, que es exactamente la situación para la que
existe el aviso. Un mensaje sobre dinero, con cifras y sin firma, es lo que
manda quien nos imita.

**Lo que costó deducirlo en vez de pedirlo, el 2026-10-18.** La primera versión
de la imagen se construyó sin frame propio, copiando el recibo del carrito
(`lib/cart/recibo-imagen.ts`). De ahí salió bien el logo y bien el pie —los dos
siguen— y mal **el nombre del negocio**, que el recibo del carrito sí lleva y
este no. El dueño lo vio al día siguiente: *«¿de dónde salió ese label que dice
"Secuence"?»*. Era su `owners.business_name` en dev, debajo del logo, en una
imagen que él nunca había dibujado.

**Y la razón por la que el recibo del carrito sí lo lleva sigue siendo buena
ALLÍ**, que es lo que hace esto fácil de repetir: ese lo manda un **comprador**
que quizá no recuerda a qué tienda pidió. Este lo manda el **tendero** a su
propio cliente, por su propio chat. Copiar una decisión correcta a un sitio
donde su motivo no se cumple es cómo entra un dato que nadie pidió.

### Dibujar una tarjeta en canvas: el borde va DESPUÉS del contenido

Las cifras de la imagen y las de la pantalla salen de las mismas funciones
—`formatPriceAmount`, `formatCantidad`, `formatBs`, `priceIn`, `formatDocumentId`,
`telefonoLegible`—, así que pueden separarse en maqueta pero nunca en número.
Lo que sí hay que resolver a mano es la altura.

**El borde de cada tarjeta se traza después del contenido, con la altura que de
verdad ocupó.** La primera versión la sumaba aparte —una expresión con un
sumando por fila— para poder pintarlo primero, y se quedó doce píxeles corta:
la última fila de la tarjeta de euros salió montada sobre su propio borde. En
un canvas no hay `height: auto`; lo más parecido es no adelantarse. Se puede
porque la tarjeta es solo un trazo —no rellena—, así que no tapa el texto que
ya está debajo.

**Y un canvas no tiene `text-decoration`**: un subrayado se mide con
`measureText` y se traza a mano. `sevenz.site` lo lleva porque sin él queda
igual que el aviso de encima y deja de leerse como el sitio al que se puede ir
a comprobar que Sevenz existe, que es su único trabajo ahí.

### Un componente que se desmonta solo no puede ser el padre de lo que provoca ese desmontaje

**Colgó la app entera el 2026-10-18**, el mismo día que se construyó la hoja, y
no se parece a un bucle de render normal: React no avisa de «máximo de
actualizaciones», porque el ciclo no pasa por un `setState` dentro de un
render — pasa por el DOM y por un `MutationObserver`.

La hoja se montó **dentro** de `MobileNav`, que hace `return null` cuando hay un
diálogo encima (`useOverlayOpen`). El ciclo:

1. El botón abre la hoja.
2. Radix monta `[role="dialog"][data-state="open"]`.
3. El observer lo ve → `overlayOpen` pasa a `true`.
4. La barra hace `return null` —esconderse cuando hay un diálogo encima es
   justo su trabajo— y con ella **se desmonta la hoja**.
5. El observer ve que ya no hay diálogo → `overlayOpen` vuelve a `false`.
6. La barra se vuelve a montar, el estado «abierta» sigue en `true`, la hoja se
   abre otra vez → paso 2.

A velocidad de microtarea. El navegador se queda sin hilo.

**La regla, que vale para cualquier overlay y no solo para esta hoja**: si un
componente se desmonta bajo cierta condición, no puede contener aquello que
provoca esa condición. El `return null` y el disparador van en **niveles
distintos** — en `mobile-nav.tsx` el estado vive en un envoltorio y la barra y
la hoja son hermanas.

Lo mismo aplica a `HideWhileResults`, que también desmonta a sus hijos. Hoy no
puede entrar en bucle porque depende de la lista de coincidencias y no de que
haya un diálogo abierto, pero un overlay cuyo estado viva debajo de él
desaparecería al abrirse la lista.

## `flex-1` dentro de una columna estira a lo alto, y eso rompió un gráfico

Vale para cualquier componente que se mueva de sitio. `WeeklyLendingChart` lleva
`flex-1` en su caja exterior porque nació compartiendo una FILA dentro de la
tarjeta de capital. Puesto tal cual en `/reportes`, que es una columna
`flex flex-1 flex-col`, ese mismo `flex-1` creció **a lo alto**: un gráfico con
180px de dibujo se convirtió en una tarjeta de 560px, casi toda vacía.

No es un fallo del gráfico — es que `flex-1` no significa «ancho», significa
«reparte el eje principal», y el eje principal cambia con el contenedor. La
solución fue envolver cada gráfico en su propia fila
(`<div className="flex">`), para que ese `flex-1` siempre reparta anchura.

**La regla general:** antes de mover un componente con `flex-1` a otra pantalla,
mira en qué dirección fluye el contenedor nuevo. Si no es la misma, envúelvelo.

## Una casilla se ve: blanca, con borde de 3:1, y nunca sobre gris

**Desde el 2026-11-09.** Los tenderos reportaron que no encontraban la casilla
del permiso de WhatsApp en «Nuevo cliente». El borde de `Checkbox` era
`border-input` sin relleno: alrededor de 1,25:1 sobre blanco, y menos todavía
sobre el `bg-accent` de la fila que la contenía. Para el dueño la casilla «está
toda en gris».

- **El borde de un control va a 3:1 como mínimo** (WCAG 1.4.11). `Checkbox` usa
  `border-muted-foreground` (4,74:1 sobre blanco, medido) y `bg-background`, así
  que es blanca en cualquier superficie. Se arregló **en el componente** y llega
  a las catorce pantallas que lo montan.
- **La fila que la acompaña es blanca con borde**, no `bg-accent`. Es
  `ConsentCheckboxRow` (`whatsapp-consent-field.tsx`), y las altas lo montan en
  vez de copiar sus clases: hubo tres copias a mano, y por eso las tres fallaron
  igual.
- **Lo mismo vale para cualquier control nuevo** (radio, interruptor, campo): un
  borde `border-input` sobre un fondo gris no se ve, aunque el contraste del
  texto pase.

## Una elección se marca; una acción se pulsa

Si dos botones representan **un valor elegido** —no dos acciones distintas—,
son un `RadioGroup`, no dos `Button variant="outline"`. La píldora de
`TipoButtons` (`movement-currency-field.tsx`) es la forma: `h-10`,
`rounded-full`, borde, y el `RadioGroupItem` dentro del `<label>`.

**Por qué, con el caso que lo provocó.** "¿En qué moneda está esta libreta?"
en `/import` tenía dos botones sueltos, "Todo en USD" y "Todo en EUR". Pulsar
uno aplicaba la moneda a las veinticinco filas y **no dejaba ninguna marca**:
la pantalla se veía exactamente igual antes y después, y la única prueba de
que había funcionado estaba en la columna de moneda, a un scroll largo de
distancia. Con un radio, el punto relleno responde la pregunta que el título
acaba de hacer.

**El valor se deduce del dato, no se guarda aparte.** En ese caso sale de las
filas: si todas coinciden, esa es la elegida; si la libreta mezcla —se
permite, cambiando filas sueltas—, **no se marca ninguna**. Marcar una sería
mentir sobre las demás, y un radio que miente es peor que dos botones mudos.

## Un icono de marca entra con `currentColor`, no con su color

`components/icons/whatsapp.tsx` es el patrón. Un SVG que llega de diseño trae
su color escrito dentro (`fill="#126400"` en este caso). Al meterlo en la app
ese color se cambia por `currentColor` y el archivo original se guarda tal cual
en `public/icons/`, con un comentario en el componente diciendo que los dos
tienen que moverse juntos.

**Por qué, y no es purismo.** El mismo icono sale hoy en cinco sitios con
cuatro colores distintos: verde esmeralda en "Contactar vía WhatsApp" del
enlace público, `--brand-whatsapp` en "Compartir saldo" desde el
2026-10-04 —antes `#128C4A`—, y el color
del texto en el botón de la cabecera del cliente y en "Escríbenos para
reactivarla". Con el color clavado, los cinco serían el mismo verde oscuro —
y en tema oscuro ese verde cae sobre un fondo casi negro, que es justo el sitio
donde nadie lo habría mirado. Medido el 2026-09-20: con `currentColor`, el
icono del enlace público pasa solo de `emerald-700` a `emerald-400` al cambiar
de tema, exactamente igual que el texto al que acompaña.

**El `viewBox` no se cuadra.** El de WhatsApp es 21×24. Con `size-4` la caja
mide 16×16 y el dibujo entra centrado a 14×14, porque `preserveAspectRatio`
vale `xMidYMid meet` por defecto: se comprobó que `escalaX === escalaY`. Pasarlo
a `0 0 24 24` para que llene la caja lo deformaría, y recortarlo a mano es
reescribir el trazado que mandó diseño.

**El icono va al lado que ya tenga su pareja.** "Contactar vía WhatsApp" en
`/s/[token]` lo lleva detrás del texto porque "Compartir saldo vía WhatsApp"
en la ficha del cliente ya lo llevaba así: son los dos lados del mismo trato y
espejados se leían como dos cosas distintas.

## En un canvas no hay `currentColor`: se elige la VARIANTE, no se repinta

La regla de arriba sirve en el DOM. En un `<canvas>` —la tarjeta que se comparte
desde la calculadora, en los dos repos— no existe: un SVG dibujado con
`drawImage` llega con los colores que trae escritos, y no hay cascada que los
cambie.

La tentación es recolorearlo al vuelo: leer el SVG como texto, `replaceAll` del
hex por el claro, y dibujarlo. **No se hace.** Eso ata un literal hexadecimal
del código a un literal hexadecimal dentro de un archivo que nadie abre, y los
dos tienen que seguir siendo iguales para siempre.

**Lo que costó, el 2026-10-14.** El 2026-09-30 se exportó un logo nuevo y se
cambió la constante del código a `#171717`; el SVG se quedó en `#272727`. El
`replaceAll` dejó de encontrar nada —sin error, sin aviso— y el logo oscuro se
pintó sobre la tarjeta oscura: **1,20:1**, ilegible. Lo encontró el dueño
mirando una imagen ya compartida, que es el único sitio donde se veía.

**La forma correcta**: `public/` ya tiene las dos variantes, y se carga la que
toca. `logo-secundary.svg` es la de fondos oscuros, `#DADADA`, que sobre
`#171717` da **12,82:1**. No hay nada que sincronizar, así que no hay nada que
pueda separarse.

Lo mismo vale para cualquier asset que se dibuje en un canvas: si hace falta en
dos tonos, son dos archivos.

**Y se comprueba generando la tarjeta de verdad**, no reimplementándola en la
consola: se intercepta `navigator.share`, se queda uno con el `File` que produjo
el propio código de la app y se cuentan los píxeles. Una reimplementación prueba
que el SVG es legible; solo la tarjeta real prueba que el código la usa.

## Un filtro nombra su VALOR, y lleva su rótulo al lado

Un chip de filtro dice **lo que está filtrando ahora mismo**, no cómo se llama
el campo. El del historial ponía «Tipo» mientras no había filtro, y pasó a
poner **«Todos»** el 2026-10-16, a petición del dueño.

La diferencia no es cosmética: «Tipo» contesta *«¿qué controla este botón?»*,
una pregunta que se deja de hacer en cuanto se ve una vez. «Todos» contesta
*«¿qué estoy mirando?»*, que sigue viva cada vez que se vuelve a la pantalla —
y es la que importa, porque una lista filtrada que parece completa es la forma
de que alguien concluya que un movimiento no existe.

Y para que no se pierda qué controla, **a su izquierda va un rótulo en gris**:

```tsx
<div className="flex shrink-0 items-center gap-2">
  <span className="text-xs text-muted-foreground">Filtrar por</span>
  <FilterChip label={etiqueta} active={tipo !== "todos"} />
</div>
```

El rótulo es **hermano del chip, no parte de él**: el chip se rellena cuando
hay un filtro activo, y un «Filtrar por» resaltado se leería como parte del
valor elegido.

### Y si dos pantallas montan el mismo filtro, es UN componente

`FiltroDeTipo` estaba copiado **byte a byte** en el historial del tendero y en
el del cliente (`/s/[token]`). Seguían idénticos solo porque nadie había tocado
uno. Este encargo tocaba los dos, que es exactamente la primera edición que los
habría separado — y el del cliente es el que nadie de este lado mira. Vive en
`components/dashboard/movement-type-filter.tsx` y lo montan las dos.

**La señal de alarma, para la próxima**: si estás a punto de hacer el mismo
cambio en dos archivos, el cambio no es el problema; la copia sí.

## Los botones del flujo de registrar van en una barra pegada: `StickyActions`

Petición del dueño el 2026-10-18: *«todos los botones del flujo Registrar deben
mantenerse visibles en la parte inferior de la pantalla»*. Los monta el
asistente de venta (pasos 2, 3 y 4) y «Nuevo cliente».

**Lo que se gana no es comodidad.** Estaban al FINAL de la columna: en el
carrito con ocho líneas, o en el paso 4 con el formulario de alta debajo, «Ir a
pago» y «Finalizar» solo aparecían tras recorrer la pantalla entera. El tendero
que ya decidió cobrar tenía que buscar el botón que cierra la venta, con el
cliente delante.

### `sticky` y no `fixed`, que es la decisión que importa

Un `fixed` flota fuera del flujo, así que hay que **reservarle sitio a mano** en
`AppMain` — tantos píxeles como mida la barra. Esa cuenta se descuadra el día
que una pantalla ponga dos botones en vez de uno, y este flujo ya tiene las
dos: `/clients/nuevo` pone dos, el carrito pone uno.

`sticky` ocupa su sitio en la columna: el contenido nunca queda debajo porque el
navegador ya lo tuvo en cuenta, y la altura la decide el contenido real. Con
`mt-auto` se va al fondo cuando la pantalla sobra, y se pega al borde inferior
mientras haya scroll.

### El aire de abajo vive en la barra, y `AppMain` deja de ponerlo

Los 40px que el dueño pidió —«para que los botones no queden tan pegados a la
parte inferior del teléfono ni el widget»— los pone `StickyActions`. En esas dos
rutas `AppMain` baja a **solo el área segura del iPhone**: con su `1rem` de
siempre, el hueco medido salía de **56px**, no de 40. Se vio midiendo en
pantalla, no leyendo el código.

Es la misma trampa que la del `p-4` doblado de unos días antes: dos sitios
poniendo el mismo espacio, cada uno convencido de ser el único.

## El teclado se detecta por el FOCO, no midiendo el viewport

`hooks/use-keyboard-open.ts`. Lo miran las dos barras pegadas al borde
inferior: la de navegación y la de botones del flujo de registrar.

**La primera versión no funcionaba en Android y estuvo meses rota sin que
nadie lo notara.** Medía `visualViewport.height < window.innerHeight * 0.75`,
que vale en iOS —ahí el teclado se superpone, el viewport visual encoge y el
de maquetación no— y **no vale en Android**, donde el navegador suele
redimensionar los dos: la proporción se queda cerca de 1 y la condición no se
cumple nunca.

No se notó porque las pantallas donde se habría visto esconden la barra de
navegación por otros motivos. Apareció cuando una segunda barra empezó a usar
el mismo hook en una pantalla que sí la enseña. El dueño lo reportó **dos
veces**: la primera lo tapé sin saberlo añadiendo la señal del buscador —que
es un evento de foco, y por eso sí funcionaba— y la segunda ya no hubo dónde
esconderlo.

**La señal que manda es: hay un campo de texto con el foco.** Es lo que de
verdad significa «el teclado está arriba», no depende de cómo redimensione
cada navegador, y es un evento en vez de una medida. La del viewport se queda
como red de seguridad, comparando contra el **máximo visto** y no contra
`innerHeight`.

Tres detalles que cuestan una tarde si se redescubren:

- **Solo en `pointer: coarse`.** En un escritorio no hay teclado que tape
  nada, y esconder la barra en cada clic sobre un campo sería un parpadeo.
- **Un `select` no cuenta.** Abre una rueda, no un teclado. Si contara, la
  barra desaparecería al tocar el selector de documento o el prefijo del
  teléfono.
- **En `focusout` el `activeElement` todavía no se ha actualizado.** Hay que
  esperar un tick, y de paso eso evita el parpadeo al saltar de un campo al
  siguiente.

## Con un buscador enfocado no hay barra ni botón flotante

Desde el 2026-10-18. **Esto revierte una decisión del 2026-09-20, y las dos
quedan escritas** porque la nueva no invalida el razonamiento de la vieja.

Entonces se decidió **dejar** la barra, y se midió en las dos versiones:
*«quitarla gana 64px más, pero deja al dueño sin navegación justo cuando más
probable es que quiera salir de donde está»*. El comentario sigue en
`search-focus-context.tsx` y el argumento sigue siendo bueno.

**Lo que cambió no es el criterio, es el problema.** Aquello pesaba sitio para
LEER. Esto es que la barra y el botón flotante se ponen **encima** de la lista
de resultados y tapan el primero: el desplegable sale debajo del campo y
«Registrar» flota justo sobre él. No es incomodidad, es un resultado que no se
puede tocar. El dueño lo reportó con una captura.

`useKeyboardOpen` ya lo cubría en un teléfono de verdad. Lo que no cubre es el
campo enfocado **sin teclado** —un escritorio estrecho, un teclado físico, un
móvil que no cambia el viewport visual— que es exactamente la captura.

**La reserva de `AppMain` no se toca**, y eso no es un descuido: su franja es
incondicional a propósito, porque un padding que apareciera y desapareciera con
la barra haría saltar la página bajo el dedo del dueño. La barra se va; el
hueco se queda.

**El buscador oscuro del Inicio avisa por su cuenta.** No usa `SearchField`
—es el de 50px con su propia maqueta— así que llama a `useSearchFocus` él
mismo. Un buscador nuevo que no lo haga seguirá tapado por la barra, y no
habrá ningún error que lo diga.

### Una tarjeta sin acción no lleva flecha

`ClientCardBody` dibujaba el `>` siempre. La misma tarjeta se reutiliza en dos
sitios donde **no se puede tocar** —la hoja de «Ver cuenta de …» y el cliente
ya elegido del paso 4 de la venta— y ahí la flecha prometía una pantalla que
no existe. Desde el 2026-10-18 lleva `conFlecha`, por defecto `true`, y esos
dos lo pasan a `false`.

Es el precio de compartir una tarjeta entre cuatro pantallas: lo que en tres de
ellas es correcto, en la cuarta es una promesa falsa. Reutilizarla sigue
mereciendo la pena —el tendero ya aprendió a leerla— pero cada sitio nuevo
tiene que decidir si la suya abre algo.

## Las tres filas del historial, y qué dice cada color

| Fila | Color | Signo | Qué le hace al saldo |
|---|---|---|---|
| Fiado | `--destructive` | `+` | Lo **sube** |
| Abono | `blue-600` / `blue-400` | `−` | Lo **baja** |
| De contado | `emerald-700` / `emerald-400` | ninguno | **No lo toca** |

Decisión del dueño el 2026-10-18: *«verde y cambiar abono a azul»*. Hasta ese
día el verde era del abono y el contado no salía en el historial.

**El contado no lleva signo, y eso no es un olvido.** Un `+` o un `−` prometen
un movimiento del saldo, y una venta pagada entera no mueve nada: no escribe
en `movements` (migración `124`), así que ni el saldo, ni el puntaje de
crédito, ni las gráficas de fiado la ven. La fila existe para que el tendero y
su cliente sepan que esa compra ocurrió, no para explicar una deuda.

**Y el verde es el 700, no el 600.** `emerald-600` sobre blanco da **3,67:1**,
por debajo del piso de 4,5:1 de más abajo; el 700 da 5,37:1. O sea que el
verde que llevaba el abono **llevaba fallando el contraste desde siempre**, y
el cambio a azul lo arregla de rebote: `blue-600` da 5,26:1. No se heredó aquí
el fallo por parecerse a lo de antes.

**La gráfica de fiado se movió con él.** Su serie «Abono» pasó de
`emerald-500` a `blue-500` el mismo día: dos pantallas que pintan «abono» de
dos colores distintos son la clase de diferencia que nadie reporta y todos
notan.

### Una venta de contado no es un movimiento, y la lista las MEZCLA

No se arregla metiendo la venta en `movements`: `recalc_client_running_balance`
no tiene fila neutra, así que un tipo nuevo se leería como abono y **restaría
del saldo**. Lo que hace el historial es juntar las dos fuentes al pintar y
ordenarlas por fecha — ver `lib/ventas-de-contado.ts`.

Tres reglas que salen de ahí y conviene no redescubrir:

- **Una fila por moneda.** Una venta puede llevar café en dólares y refresco en
  euros, y el historial es por libro. Y cada fila lista **solo los productos de
  SU libro**: la primera versión repartía los de la venta entera y las dos
  filas afirmaban llevar lo que llevaba la otra. Se vio en pantalla.
- **Solo las pagadas enteras.** Una venta con parte fiada ya aparece como su
  cargo; añadirle fila de contado la enseñaría dos veces.
- **La fila no se abre.** `MovementDetailPopover` está escrito sobre un
  movimiento —su id, su saldo acumulado, su comprobante, su plazo— y una venta
  no tiene nada de eso. Es de solo lectura hasta que exista su propia ficha.

## Y va del lado del BORDE: la bandera mira hacia donde empuja el contenedor

**Si el importe está alineado a la IZQUIERDA de su contenedor, la bandera va
delante. Si está alineado a la DERECHA, la bandera va detrás.** Regla del
dueño el 2026-10-24: *«las banderas que acompañan los saldos estarán alineadas
del lado izquierdo del label si el label está alineado a la izquierda de su
contenedor, y del lado derecho del label si el label está al lado derecho»*.

Dicho de otra forma: **la bandera siempre queda en el borde exterior**, tocando
el lado por el que la cifra está empujada. Lo que decide es la alineación del
contenedor, **no** qué clase de dato es ni en qué pantalla está.

| Lo que hace el contenedor | La bandera |
|---|---|
| `items-start`, o una columna a la izquierda | **Delante** del importe |
| `items-end`, `justify-end`, o el lado derecho de un `justify-between` | **Detrás** del importe |
| `items-center` sin empuje a ningún lado | Delante, que es el orden de lectura |

Los frames `1548:11049`, `1548:11062` y `1548:11075` —las tres filas del
historial— lo dibujan así: importe a la derecha, bandera después.

### Dos tarjetas de la MISMA pantalla pueden llevarla a lados distintos

Y eso no es una incoherencia, es la regla funcionando. En el paso 3/4 de una
venta conviven las dos:

- **«Total en Bolívares»** es un `justify-between`: el rótulo a la izquierda y
  la cifra a la derecha, así que su bandera va **detrás**.
- **«Total en Dólares»**, justo debajo, pone rótulo y cifra en una columna
  alineada a la **izquierda**, así que su bandera va **delante**.

Si al leer dos tarjetas seguidas parecen contradecirse, mira hacia qué borde
empuja cada una antes de «arreglar» ninguna.

### Esto NO se comprueba a ojo: se mide

Hay 86 banderas en 38 ficheros. Recorrerlas leyendo JSX es cómo se cuela la
que está mal, y además una lista de pantallas nunca está completa. Lo que sí
lo está es preguntárselo al DOM — pégalo en la consola de cualquier pantalla:

```js
[...document.querySelectorAll('img[alt^="Bandera"]')].map((f) => {
  const g = f.parentElement, p = g?.parentElement;
  if (!g || !p) return null;
  const hijos = [...g.children], i = hijos.indexOf(f);
  const gr = g.getBoundingClientRect(), pr = p.getBoundingClientRect();
  const izq = gr.left - pr.left, der = pr.right - gr.right;
  const al = Math.abs(izq - der) < 4 ? 'centro' : der < izq ? 'derecha' : 'izquierda';
  // Solo las banderas que acompañan un IMPORTE: un chip de moneda suelto
  // («USD», «EUR») no es un saldo y esta regla no lo gobierna.
  if (!/\d/.test((g.textContent || ''))) return null;
  const mal = (al === 'derecha' && i !== hijos.length - 1) || (al === 'izquierda' && i !== 0);
  return mal ? { al, texto: g.textContent.trim() } : null;
}).filter(Boolean)
```

**Array vacío = esa pantalla cumple.** Filtra a propósito las banderas sin
cifra al lado: un chip de moneda no es un saldo, y contarlo dispara quince
falsos positivos solo en Inicio.

## La bandera va en el MONTO, no en su equivalencia

**Una cifra lleva bandera cuando es la que el tendero va a decir en voz alta.
La línea gris de debajo, que traduce esa misma cifra a otra moneda, no.**

Decisión del dueño el 2026-10-23, confirmada al día siguiente de pedir lo
contrario: *«en la equivalencia en Bolívares no agregues la bandera, solo en
el monto principal en dólares o euros»*.

**Las dos peticiones quedan anotadas, porque la primera no era un capricho.**
El 2026-10-23 por la mañana pidió justamente añadirla, y la razón sigue siendo
cierta: en una bodega venezolana la deuda en dólares y la de euros se escriben
con cifras parecidas, una encima de la otra, y el símbolo de un carácter al
principio es lo único que las separa. Lo que cambió es que, aplicada también a
las equivalencias, la bandera de Venezuela salía tres o cuatro veces por
pantalla y dejaba de distinguir nada: cuando todo lleva marca, la marca no
marca.

**Dónde está la frontera, que es lo que hay que saber para aplicarla:**

- ✅ **Monto principal** — «Debe $21,50», «+€100,00», «Total en Bolívares
  Bs. 4.431,13». Lleva bandera. La de bolívares también, cuando los bolívares
  son LA cifra y no la traducción de otra.
- ❌ **Equivalencia** — «Bs. 19.053,88 hoy» debajo de «$21,50», o «≈ Bs. …»
  debajo del campo. Sin bandera: la moneda ya la dice el «Bs.» y la cifra de
  arriba ya dijo cuál es la principal.

**Y ESTO DESPLAZA A UN FRAME, que es la razón de escribirlo aquí.** El
`1564:11586` —dentro del bloque `1564:11567` que el dueño pasó ese mismo día—
**sí dibuja** la bandera junto a «Bs. 000.000.000 hoy». Se le señaló y
confirmó omitirla. Sin esta nota, el siguiente que abra ese frame la va a
volver a poner, con toda la razón del mundo y sin forma de saber que ya se
decidió.

## Toda opción de moneda lleva su bandera

**Donde se elige una moneda, cada opción lleva la bandera de esa moneda delante del
nombre.** Regla del dueño el 2026-12-27, con la captura de «¿En qué moneda guardas los
costos de esta factura?»: *«Los chips de las monedas deben tener la bandera de cada
moneda. Escríbelo como regla»*.

- **Vale para cualquier control que ofrezca monedas**: chips, radios, pestañas,
  desplegables y filtros. En un desplegable o un filtro, también cuando está cerrado con
  una moneda elegida.
- **El orden es** el círculo del radio, si lo hay, la bandera y el nombre.
- **Siempre con `CurrencyFlagIcon`** (`className="size-4 shrink-0"`). Ya tiene bolívares,
  dólares, euros, pesos y USDT. Nunca un emoji ni una imagen suelta.
- **Las opciones que no son una moneda** («Todas», «No se ve») van sin nada.
- **El nombre se queda**: la bandera lo acompaña, no lo sustituye.

No cambia la regla de arriba: la línea gris que traduce una cifra a otra moneda sigue sin
bandera. Allí se lee un importe; aquí se elige una moneda.

**Qué faltaba ese día**, tras buscar en toda la app: esta pregunta, la moneda en
«Corregir factura», la de los precios en «Importar excel» y el filtro «Moneda» del
historial cuando está puesto. Las demás ya la llevaban, y por eso las cuatro parecían un
olvido y no un criterio.

## Dos filtros, debajo del título, y solo uno nombra su campo

**2026-10-23**: *«el filtro "Filtrar por" agreguemos un filtro por estado,
también en la vista del cliente. Bajemos los filtros para abajo del título de
la sección "Historial de transacciones"»*.

**Van debajo y no al lado.** El de tipo iba a la derecha del título, en la
misma línea. Con dos chips ahí ya no caben a 375px sin partir el título en dos
renglones, así que bajan los dos juntos, en una fila con un solo «Filtrar por».

**Los dos salen de `FiltrosDelHistorial`**, un componente y no dos sueltos en
cada lista: es el único sitio donde consta que el rótulo se escribe una vez y
que el orden es tipo y luego estado. Las dos pantallas que lo montan no pueden
ordenarlos distinto ni duplicar el rótulo.

### Sin rótulo «Filtrar por»

Se fue el 2026-10-23. Con un solo chip explicaba para qué servía; con tres,
los chips se explican entre ellos y el rótulo solo gastaba ancho en la única
fila que tiene que caber a 375px.

### El chip sin filtro: «Todas» en uno, «Estado» y «Moneda» en los otros

La regla del 2026-10-16 es que **el chip nombra su VALOR y no su campo** —
«Todas» contesta «qué estoy mirando» en vez de «para qué sirve esto». Vale con
un chip. Con dos, los dos decían «Todas» y no había forma de saber cuál era
cuál; se vio en pantalla al montarlos.

Así que el de tipo se queda como estaba y **el de estado nombra su campo
mientras no filtre nada**. En cuanto se elige algo vuelve a nombrar su valor:
«Plazo vencido», nunca «Estado: Plazo vencido». La regla sigue valiendo donde
importa, que es cuando hay un filtro puesto y hay que poder leerlo de un
vistazo.

### Un filtro ofrece solo lo que esa lista tiene

Igual que `conAbono` en el de tipo, y por lo mismo: ofrecer «Pagado» a un
cliente que no tiene ninguno saldado da una lista vacía por un filtro que no
podía dar otra cosa. Los estados disponibles se cuentan **sobre las filas del
tipo ya elegido**, así que con «Fiado» puesto desaparece «A favor», que solo
llevan los abonos.

**Y el filtro mira el MISMO chip que se dibuja**, no una regla paralela: los
dos salen de `pieDeLaFila`. Si el filtro juzgara por su cuenta, elegir «Plazo
vencido» devolvería filas que no llevan ese chip — peor que no filtrar.

## El contador del chip: el del cliente arriba, el de cada libro en su tarjeta

**2026-10-23, corrigiendo lo que se había hecho esa misma mañana.** El chip de
la sección «Por cobrar» cuenta los fiados vencidos **del cliente entero**; el
de cada tarjeta de moneda, **los de ese libro**.

Durante unas horas el de arriba contó solo los del libro que ganaba, y el dueño
lo cazó con Camilo delante: decía «Plazo vencido (2)» y en el historial se le
veían tres, dos en euros y uno en dólares. *«Debería contar los totales»*.

**La razón, que es la que hay que recordar**: son dos preguntas distintas. El
chip de arriba responde sobre el CLIENTE —cuántos fiados suyos hay que ir a
cobrar—; el de la tarjeta, sobre ese libro. Un contador que mezcla las dos no
contesta ninguna.

## La fila del historial lleva UN chip, y dice en qué va ese fiado

**Encargo del dueño el 2026-10-23**, con la captura de un fiado «Dentro del
plazo» cuya fila no lo decía: *«los estados de las cuotas también deberían
mostrarse en el mismo lugar que "Pagado" o "A favor", eso permitirá al tendero
tener ese cue visual sin tener que entrar a cada fiado para ver cuál es el más
crítico»*.

**Un chip por fila, nunca dos, y siempre en el mismo sitio**: debajo de la
equivalencia en bolívares del pie «Por cobrar».

**Y en las tarjetas de «Por cobrar» de cada moneda el contador empieza en
UNO**, no en dos como en las listas. Lo reclamó el dueño al verlas sin número:
su cliente tenía UN vencido en cada libro y las dos tarjetas salían sin cifra,
que desde fuera se lee como que el contador no se puso. En una lista un «(1)»
le pondría número a casi todas las filas y dejaría de destacar al que tiene
cinco; entre dos tarjetas es información.

| Fila | Chip |
|---|---|
| Fiado con plazo, con deuda | «Dentro del plazo» o «Plazo vencido» |
| Fiado **sin** plazo, con deuda | **«Sin plazo»** — decisión del dueño el mismo día |
| Fiado saldado | «Pagado» |
| Abono con el saldo del libro a favor | «A favor» |
| Abono normal · venta de contado | ninguno |

**«Sin plazo» no es un estado del plazo** —no hay fecha que comparar, y
`estadoDelFiado` devuelve `null`— pero la fila tiene que decir algo: si el chip
existe para ver de un vistazo cuál es el fiado más crítico, uno sin fecha es
justo el que hay que ir a arreglar, y dejarlo en blanco lo escondía. Toma
etiqueta y color de `ClientStatus.sin_plazo`, el mismo ámbar que «Plazo
vencido».

### Esto DEVUELVE algo que se había quitado, y las dos decisiones valen

El chip estuvo en esta fila el 2026-10-20 y **se retiró el 2026-10-21** al
reescribirla contra el frame `1512:10061`, que no lo dibuja. La razón vieja era
buena y se deja escrita.

**Lo que cambió es para qué sirve la fila.** Entre una fecha y otra el
historial ganó el pie «Por cobrar» en todas sus filas, así que dejó de ser un
registro de lo que pasó y pasó a ser desde dónde se decide a quién cobrar. Con
eso, el estado de cada fiado deja de ser decoración: es trabajo que antes
obligaba a abrir fiado por fiado.

**Y por eso no se vuelve a poner mirando el frame**: si alguien abre el
`1512:10061` dentro de seis meses va a ver una fila sin chip y va a tener razón
sobre el dibujo. Esta nota es la que dice que la pantalla ya no es esa.

### Se calcula en la lista, no se pasa como prop

Lo único que `estadoDelFiado` necesita y la fila no tuviera ya es el pendiente
del fiado, y ese llega por `pendientePorFiado`. Calcularlo dentro del
componente hace que **las tres pantallas que lo montan** —la ficha del tendero,
el enlace del cliente y «Ver cuenta de…»— lo hereden sin que nadie tenga que
acordarse de pasar nada. La ficha lo calculaba por su cuenta y ese cálculo se
borró: era un segundo sitio donde mantenerlo.

## Un saldo a favor no lleva menos, y cada libro responde por el suyo

**Dos reglas que salieron del mismo encargo** (2026-10-23) y que se rompen
juntas, así que van juntas.

**1. La cifra va en absoluto; el signo lo dice el chip.** Un saldo a favor
salía `-$158,50` en verde, y su equivalencia `Bs. -140.467,00`. Dos menos
para decir lo que una palabra dice mejor. Donde el rótulo ya lo dice —«A
favor en Dólares», en la vista del cliente— el `Math.abs` ya estaba desde el
2026-10-21; lo que faltaba era el resto de la app, donde el rótulo es neutro
(«Por cobrar») y el chip es quien tiene que decirlo.

La regla NO es «sin negativos»: es **«no dos veces»**. Donde no haya ni
rótulo ni chip que marquen la dirección, el menos es lo único que la dice y
se queda.

**2. Una pantalla con un libro por moneda lleva un chip POR LIBRO**, y el
estado general del cliente es **el peor de ellos**, nunca el de la suma.

Lo pidió el dueño con el caso delante: *«puede tener un saldo a favor en
dólares pero un plazo vencido en euros»*. Antes había un solo chip calculado
sobre los dos saldos convertidos a dólares, y una clienta con 158,50 $ a
favor y 3,50 € en deuda salía **«A favor»**, con la deuda en euros invisible
en toda la pantalla. Los dos libros no se suman en ningún otro sitio de la
app; el chip era el último que todavía lo hacía.

**Cómo se monta**, y es lo que impide que las dos pantallas se separen:
`estadoPorLibro()` en `lib/estado-del-plazo.ts` es la ÚNICA derivación, y la
llaman tanto la ficha del dueño como `/s/[token]`. El chip que ve el cliente
no puede contradecir al que ve su bodeguero, porque sale de la misma función
con la misma forma de datos.

**Y una lectura fallida NO es una lista vacía.** Es la trampa de esto y cabe
en una línea: sin fiados abiertos, un saldo en deuda sale «Sin plazo» —un
chip inventado con cara de correcto—. Las dos pantallas pasan `null` cuando
la consulta falla y entonces **no dibujan chip**, que es la pantalla de ayer
y no miente.

### La excepción a «no dos veces»: la tarjeta del cliente repite, y es a propósito

En `/s/[token]` el rótulo no es neutro —lo pone `getBalanceLabel`— así que un
saldo a favor sale **«A favor en Dólares»** y el chip debajo dice **«A favor»**
otra vez. Lo mismo con «Sin deuda». Es la misma palabra dos veces en la misma
tarjeta, o sea justo lo que la regla de arriba prohíbe.

**Decisión del dueño el 2026-10-23**, preguntado con la captura delante y con
las tres salidas sobre la mesa —quitar el chip cuando no aporte, volver el
rótulo neutro como en la pantalla del tendero, o dejarlo—: **se deja**. Cada
tarjeta lleva su chip sin excepción, que es lo que él pidió, y la repetición
se asume como refuerzo.

**La razón vieja queda escrita porque sigue siendo buena**: «no dos veces»
nació de que «A favor en Dólares · −$158.50» decía la dirección dos veces **y
se contradecía una**. Aquí no hay contradicción —las dos dicen lo mismo— y esa
es la diferencia que hace que la excepción no rompa la regla. Si algún día se
revierte, esto es lo que hay que volver a mirar.

## Toda pantalla de transacción registrada lleva la barra de navegación

**Las tres —abono, fiado y venta— con barra abajo.** Son
`/abonos/[movementId]`, `/ventas/[saleId]` y lo que venga detrás. Regla del
dueño el 2026-10-24: *«Todas las pantallas de registros exitosos de
transacciones (abono, fiado y venta) deben tener el navbar»*.

**La lleva `mobile-nav.tsx`, no la pantalla**, así que una pantalla de éxito
nueva la hereda sin hacer nada — y lo que hay que vigilar es justo lo
contrario de lo habitual: que nadie la **excluya** ahí por arreglar otra cosa.

### Lo que esto cuesta, medido, para que nadie lo redescubra

La barra ocupa **723-812 a 375px**, y en estas pantallas las acciones caen
dentro. En reposo —sin desplazar— esto es lo que pasa:

| Pantalla | Botón | En reposo |
|---|---|---|
| Abono registrado | «Compartir» 722-762 | tapado |
| Abono registrado | «Ver cuenta de…» 778-818 | tapado |
| Venta de contado | «Ver ‹nombre›» 723-763 | tapado |

**Y «tapado» aquí no es estético: `elementFromPoint` en el centro de esos
botones devuelve un icono de la barra, o sea que no se pueden pulsar.**

**Lo que lo hace vivible, y hay que conservarlo**: `app-main.tsx` les reserva
**5,5rem** abajo, así que **desplazadas hasta el final las acciones quedan
despejadas**. Si alguien quita ese aire «porque sobra espacio», los botones
dejan de ser alcanzables también al final del scroll, y entonces no hay
salida. El aire es parte de la regla, no decoración.

**Y la salida nunca puede faltar**: las tres pantallas llevan cabecera con
«Abrir menú». Importa sobre todo en la **venta de mostrador**, que no tiene
cliente y por tanto tampoco botón «Ver ‹nombre›»: sin menú, el tendero se
quedaría sin ninguna forma de salir.

### Las dos decisiones, porque la de hoy desplaza a la de esta mañana

El **2026-10-24 por la mañana** la barra se quitó de estas pantallas, con esa
medición delante — tres botones muertos en reposo. **Por la tarde el dueño
pidió devolverla**, y esa es la que vale.

La razón de la primera no era mala y por eso se anota: un botón que no se
puede pulsar se ve desde fuera como «le di y no hizo nada», que es un síntoma
que no se parece en nada a su causa. Lo que pesa más para el dueño es que
estas pantallas **no son un flujo a medias, son el final**, y de ellas el
tendero sale a otro sitio: quitarle la navegación justo ahí lo deja mirando
un resumen sin puertas.

**El botón flotante «Registrar» NO vuelve.** Lo quitó él el mismo día por la
misma medición, y lo que pidió por la tarde fue la barra, no el botón. Son
dos cosas fijas sobre el mismo borde y se decidieron por separado — que es
precisamente lo que hizo falta medir una por una para verlas.

## Una elección obligatoria con chips nace vacía y se marca en rojo como un campo

**Regla del dueño, 2026-12-17**, para «¿Cómo paga?» de la venta y del pedido: *«las opciones de
¿Cómo paga? están todas deseleccionadas por defecto y es obligatorio seleccionar una, sino
selecciona se marcan en rojo igual a input de método de pago»*.

- **Ningún chip encendido al abrir.** Un chip que ya viene marcado es una decisión que nadie
  tomó, y un toque en el botón la guarda.
- **El botón no se deshabilita por eso**: al tocarlo sin elegir, los chips se ponen en rojo con
  el mismo borde y anillo que un `Select` con `aria-invalid` (`border-destructive ring-3
  ring-destructive/20`), sale debajo «Selecciona …» en `text-xs text-destructive` con
  `role="alert"`, y la pantalla sube hasta ellos. Si además falta el método de pago, se marcan
  los dos a la vez y se sube al primero.
- **El dibujo es `ChipDePago` con `invalido`.** Nunca se copian sus clases: los dos primeros
  chips de «¿Cómo paga?» eran una copia, y el rojo habría llegado solo al tercero.
- **Lo que ya dice cómo se pagó abre elegido**: un pago guardado que se reabre para cambiarlo.

## Toda alerta de validación marca en rojo el campo que la causa

**Regla del dueño, 2026-12-17**, a la segunda vez que lo pidió el mismo día. Primero los chips de
«¿Cómo paga?» (la sección de arriba); después los precios del producto: *«El input "Precio dólar"
y/o "Precio euros" debe mostrarse en error cuando se muestra alerta "Debe mostrarse al menos un
precio al detal", lo mismo cuando queda vacío cuando el precio al mayor no está agregado»*. A la
segunda: *«sí escríbelo como regla»*.

**La regla**: un aviso de validación nunca sale solo. El campo, chip o control que lo provoca se
pone en rojo a la vez, y si son varios (los precios de un escalón en dos monedas), todos.

- **El rojo es el de `aria-invalid`**: `Input` y `SelectTrigger` ya lo dibujan (`border-destructive
  ring-3 ring-destructive/20`) con `aria-invalid={true}`. Un chip usa `ChipDePago` con `invalido`.
  Nunca se copian esas clases a mano.
- **El aviso va debajo, con `role="alert"`**, en `text-xs` o `text-sm text-destructive` según la
  pantalla, y **el cursor o la pantalla van al primer campo marcado**.
- **El rojo y el aviso se van juntos** en cuanto el campo tiene un valor válido. Un aviso que sigue
  ahí con el campo ya lleno se lee como que el dato está mal.
- **El botón no se deshabilita para evitar el aviso**: se deja tocar, y el toque es lo que marca.
  Un botón gris no dice qué falta.

**Ejemplo**: `producto-flujo.tsx`, paso de precios. `faltaPrecio` guarda el escalón que faltó,
`PriceRows` pasa `invalido` a cada `PriceRow` de ese escalón, y el aviso y el rojo desaparecen
cuando `tienePrecio()` vuelve a ser verdad.

**Por qué merece regla propia.** Un aviso sin campo marcado obliga al tendero a buscar a qué se
refiere, en una pantalla donde suele haber varios campos parecidos (dólar y euro, detal y mayor).
Y se pierde pantalla a pantalla: cada formulario escribe su aviso a su manera, y el rojo solo llega
a los que alguien recordó.

## Todo campo de DINERO agrupa los miles mientras se teclea

**El tendero escribe `1000000` y tiene que leer `1.000.000`.** Pedido por el
dueño el 2026-10-24 para toda la app: *«moneda debería ser con lo último que
definimos para todo el app, es decir, al digitar se debe ver "1.000.000" y no
"1000000"»*.

**Se monta `useGroupedAmount`** (`hooks/use-grouped-amount.ts`), nunca una copia
de sus clases ni de su lógica:

```tsx
const { ref: refMonto, onChange: alTeclearMonto } = useGroupedAmount(monto, setMonto);

<Input type="text" inputMode="decimal" value={monto}
       ref={refMonto} onChange={alTeclearMonto} />
```

El hook nació de tres copias idénticas a mano —`abono-monto`, `abono-reparto`
y `nueva-venta`—, tan idénticas que un diff entre ellas no enseñaba nada. Es
la misma lección que `StickyActions`, unas secciones más arriba.

### `type="number"` es INCOMPATIBLE, y no es una preferencia

Un campo numérico **se niega a sostener «1.000.000»**: el navegador lo
considera un valor inválido y deja el campo vacío. Así que agrupar obliga a
`type="text"` con `inputMode="decimal"`, que mantiene el teclado numérico del
teléfono — lo único que `number` aportaba aquí.

Con él se van `min`, `max` y `step`. **No se pierde validación**: el tope lo
comprueba `amountRule` con su mensaje en español —el del navegador salía en
inglés, que es por lo que estos formularios llevan `noValidate`— y el servidor
lo vuelve a comprobar.

### QUIÉN LEE EL CAMPO IMPORTA MÁS QUE EL FORMATO, y es donde está el dinero

**El orden es al revés de lo que parece: primero se arregla el lector, después
se agrupa.** Agrupar cambia el TEXTO que queda en el campo, y de ese texto sale
el número que se guarda. Hay tres lectores y cada uno tiene su sitio:

| Lector | Cuándo | Qué hace |
|---|---|---|
| `parseTypedAmount` | El texto salió de un campo agrupado | Los puntos son miles, la coma es el decimal. Sin adivinar |
| `parseMoneyInput` | El texto cruzó la red, un borrador, otra pantalla | Decide por la forma: con coma, convención de campo; sin ella, `parseAmount` |
| `parseAmount` | Texto libre, un pegado | Adivina. Es su trabajo y está documentado |

**`Number(...)` no es ninguno de los tres.** `Number("1.000.000")` es `NaN`, y
lo que el `NaN` produce depende de quién lo reciba: un `|| 0` lo convierte en
CERO —el monto se vacía solo al pasar de tres cifras—, un guarda lo descarta
—el botón deja de hacer nada, en silencio— y una validación contesta «El monto
solo puede tener números» sobre un campo con un millón bien escrito.

**Y `parseAmount` tampoco vale sobre un campo agrupado**, que es el que más
cuesta de ver. Su regla para texto libre es «un separador solo con tres dígitos
detrás son miles» —cierta para «12.000»— y en un campo agrupado lee **«1,234»
como MIL DOSCIENTOS TREINTA Y CUATRO**. Mil veces el importe acordado, sin un
error, sin un rojo, sin nada que mirar. Medido el 2026-10-24, no razonado; la
suite `npm run qa:agrupado` lo vigila.

### Un campo cuyo estado es un NÚMERO necesita un espejo de texto

Un número no recuerda cómo se escribió: repintado desde él, «1.500» vuelve a
ser «1500» en la siguiente tecla y la agrupación se pierde sola. Así que el
componente guarda el TEXTO aparte y escribe el número al leerlo
(`editar-movimiento.tsx`, `movement-products-field.tsx`).

**Y si el espejo está indexado por posición, se BORRA al añadir o quitar una
fila.** Al quitar una, las de debajo se corren: sin el borrado, el texto de la
fila 3 se pinta sobre la 2 — un precio que el tendero no escribió, encima de un
producto que no es el suyo. Vaciarlo no pierde nada, cada campo vuelve a
formatear su propio número.

### El signo menos se conserva, y hay un campo que lo necesita

El saldo de apertura de una libreta acepta un importe **negativo** a propósito:
una página puede arrancar con el negocio debiéndole al cliente. El filtro de
caracteres del formateador se comía el menos hasta el 2026-10-24 — con la
agrupación puesta y sin eso, esa libreta habría pasado a ser imposible de
escribir.

### Qué NO agrupa

Cantidades (unidades en el carrito, inventario, cantidad mínima al mayor), la
tasa de cambio, cédulas, teléfonos, plazos en días y los filtros numéricos. No
son dinero, y un par de ellos llevan guardas que cuentan dígitos y chocarían
con los puntos.

**`/admin` se queda fuera a propósito**: sus campos siguen con `type="number"`,
solo los ve el dueño de Sevenz, y el navegador ya le impide escribir un
separador.

### El ancho hay que mirarlo

Agrupar alarga el texto. Dos campos se quedaron cortos y se midieron: el precio
de una línea de producto pasó de `w-20` a `w-24`, y el saldo de apertura de
`w-32` a `w-36` —con signo, «-1.234.567,89» no cabía—. A 375px, comprobado sin
desbordar ni el campo ni la página.

## `1.000` ES EL ESTÁNDAR DE TODA LA APP, en pantalla y al teclear

**Punto de miles, coma decimal. En cualquier moneda, en cualquier pantalla, en
el PNG que se comparte y en el mensaje de WhatsApp.** Decisión del dueño el
2026-10-24: *«ese formato de miles 1.000 será el estándar para toda el app»*.

```
$1.234.567,89     €1.234.567,89     Bs. 1.234.567,8912     $ 1.234.567,89 (COP)
```

**No es una convención nueva: es la que ya tenían dos de las tres monedas.** El
peso se formateaba en `es-CO` y el bolívar en `es-VE` desde el primer día — los
dos con punto. El dólar y el euro eran la excepción, en `en-US`, así que la
tarjeta del Inicio decía **«$11,283.19»** y justo debajo **«Bs. 9.999.468,75»**:
dos formas de escribir dinero a dos renglones de distancia.

### Un sitio, y solo uno

| Moneda | Función | Dónde |
|---|---|---|
| USD y EUR | `formatDisplayCurrency` | `lib/exchange-rate/format.ts` |
| VES | `formatBs` / `formatBsAmount` | `lib/exchange-rate/format.ts` |
| COP | `formatCurrency` | `lib/format.ts` |
| Cualquiera, por su código | `formatPriceAmount` | `lib/products/price.ts` |
| Dentro de un campo | `formatAmountForInput(x, { miles: true })` | `lib/products/price.ts` |

### El bolívar lleva CUATRO decimales; dólares y euros, los que elige cada negocio

Decisión del dueño el 2026-11-17: *«Calculadora y montos en bolívares debe tener 4 decimales
en toda la app porque así lo exige la ley»*, y preguntado como elección, *«Todo, y se teclean
4»*. Vale para las tasas (`$1 = Bs. 915,7476`), las equivalencias (`Bs. 42.954,0643 hoy`),
los montos tecleados, la calculadora, el historial de tasas, la vista del cliente, el PNG y el
mensaje de WhatsApp. Los campos en bolívares aceptan cuatro al teclear.

- **Se formatea con `formatBs` / `formatBsAmount`** y se redondea con **`roundBs`**, los dos
  en `lib/exchange-rate/format.ts`, que leen `BS_DECIMALS`. Nunca `* 100) / 100` sobre una cifra
  en bolívares: así se queda en dos sin que nada avise.
- **Los pesos siguen en dos; dólares y euros van en 2 o 3**, según «Mi negocio» (2026-12-18). Un número sin símbolo que no es bolívar —USDT, una
  moneda escrita a mano— va con `formatPlainAmount`, nunca con `formatBsAmount`.
- **Lo guardado antes con dos se lee igual**: `Bs. 1.000,00` pasa a `Bs. 1.000,0000`, que es
  la misma cifra. No se reescribe nada.
- **La base también**: `get_shared_balance` y el pedido del catálogo redondean a cuatro desde la
  migración `216`. Una función nueva que devuelva bolívares redondea a cuatro.

**Nunca se escribe un importe con `toFixed`, con `toLocaleString` suelto ni con
un `Intl.NumberFormat` nuevo.** Un formateador de más es la forma exacta de que
media app vuelva a las comas sin que nadie lo note.

### Y NO se hace con `style: "currency"`. Medido, no supuesto

Ningún locale da «$1.234.567,89» con el símbolo pegado delante. El 2026-10-24,
sobre el ICU de este Node:

| Locale | USD |
|---|---|
| `es-VE` | `USD 1.234.567,89` |
| `es-CO` | `US$ 1.234.567,89` |
| `de-DE` | `1.234.567,89 $` |
| `es-ES` | `1.234.567,89 US$` |

Todos cambian el símbolo, lo mueven al final, o las dos cosas. Así que se hace
con un **formateador de número** (`es-VE`, dos o tres decimales en dólares y euros, los que elige cada negocio desde el 2026-12-18; cuatro en bolívares) y el **símbolo
literal delante** — que es el patrón que `formatBs` lleva documentado desde el
primer día, por esta misma razón. La ventaja práctica: lo único que cambia
respecto a lo que había son los separadores; el símbolo y su posición se quedan
donde estaban, así que ninguna maquetación se mueve.

**El signo menos va DELANTE del símbolo**: `-$1.234,56`, nunca `$-1.234,56`.
Eso lo hacía solo `style: "currency"` y a mano hay que escribirlo. Es una red
de seguridad, no el camino normal: un saldo a favor se enseña con `Math.abs` y
el chip «A favor» (regla de `CLAUDE.md`, 2026-10-23).

### Un campo de solo lectura se escribe como el que se teclea

Si dos campos están pegados dentro del mismo control, uno editable y otro
calculado, **los dos usan el mismo escritor**. La fila del euro de un producto
decía `€2,230,987.52` mientras la de al lado decía `2.500.000`, y lo que lo
delataba estaba en el propio control: **romper el vínculo de esa fila la pasaba
a `formatAmountForInput(..., { miles: true })`**, o sea que pulsar el candado
cambiaba el formato del mismo número. La moneda no se pierde al quitar el
símbolo — la fila la nombra en su rótulo y la repite su bandera.

### Lo que este cambio NO toca, y por qué se puede desplegar sin miedo

**Nada guardado cambia.** Es formato de salida: no hay migración, no hay
columna, y **ningún lector del repo vuelve a leer una cadena ya formateada**
(comprobado con `grep` el 2026-10-24; si algún día lo hubiera, sería el único
sitio por donde esto podría romper un saldo). Los importes se guardan como
números y se escriben al dibujar.

**El peor escenario no es el cambio: es hacerlo a medias.** Hoy la app es
consistente dentro de cada moneda; si esto se aplicara a unas pantallas y a
otras no, el tendero vería dos convenciones para la MISMA moneda, que es peor
que la incoherencia que esto viene a quitar. Por eso vive en una función y no
en las pantallas.

## «Registrar» ES UN COMPONENTE, y toda pantalla monta el mismo

**`RegisterButton` en escritorio, el flotante de `MobileNav` en teléfono. Nadie
dibuja su propio botón de registrar.** Instrucción del dueño el 2026-10-24, con
las capturas de `/clients` y `/malas-pagas` rodeadas en rojo: *«usa el mismo
componente en todas las pantallas para que en un futuro al cambiar el botón en
una pantalla se cambie a todas»*.

```tsx
{/* Solo escritorio: en teléfono esta acción vive en el botón flotante. */}
<div className="hidden md:block">
  <RegisterButton />
</div>
```

**El envoltorio `hidden md:block` no es decoración**: sin él, en un teléfono
salen DOS «Registrar», el flotante de la barra y éste.

### Lo que estaba pasando, y por qué no se vio durante semanas

Inicio abrió la hoja de tres opciones desde el 2026-10-18. `/clients` y
`/malas-pagas` siguieron dibujando el **disparador de `ClientSearchDialog`** —un
botón «Agregar movimiento» que abría el diálogo viejo «Agregar transacción»—
porque ese botón no lo pone la página: **lo pone el diálogo**, cuando se monta
sin `hideTrigger`. Quien cambió Inicio no tenía ninguna razón para abrir esas
dos pantallas.

Es el mismo patrón que la cabecera de `app-header.tsx`, unas secciones más
arriba: **un elemento que una pantalla hereda sin pedirlo es el que nadie
revisa.** La defensa es la misma — un componente con nombre, montado a
propósito, en vez de algo que aparece solo.

### El nombre del componente dice lo que hace

Se llamaba `NewSaleButton`, de cuando abría el asistente de venta. Abre
`RegisterSheet`, que ofrece tres cosas y solo una es una venta. Con un botón
que vive en tres pantallas, **un nombre que miente es lo que hace que el
siguiente escriba otro botón** en vez de montar éste.

### La hoja navega a rutas absolutas, así que da igual desde dónde se abra

«Nuevo cliente» va a `/clients/nuevo`, «Fiado o venta» a `/ventas/nueva` y
«Abono» a `/dashboard?nuevo=abono`. Esa última es la única que necesita algo al
otro lado —el buscador de clientes de Inicio— y por eso Inicio monta
`ClientSearchDialog` con `hideTrigger`: **sin disparador visible, solo para
contestar al marcador**. Una pantalla que monta `RegisterButton` no necesita
montar nada más.

## El diálogo «Agregar transacción» ya no existe. No se reescribe

**Borrado el 2026-10-24 por orden del dueño**, después de que él encontrara su
botón todavía vivo en `/clients` y `/malas-pagas`: *«está mal, ese flujo ya no
debe existir»*.

Era un formulario que preguntaba **cuánto** y nada más. Las tres cosas que un
tendero registra pasaron a preguntar algo antes:

| Lo que se registra | Dónde vive hoy | Qué pregunta primero |
|---|---|---|
| Un cliente nuevo | `/clients/nuevo` | Sus datos. Sin movimiento |
| Un fiado o una venta | `/ventas/nueva` | Qué se llevó |
| Un abono | `/abonos/nuevo` | Qué fiado paga |

**Por qué no basta con «dejarlo por si acaso»**, que es la tentación: las tres
pantallas nuevas guardan cosas que aquél no sabía guardar — el fiado al que
apunta un abono, las líneas de producto de una venta, los bolívares tecleados
por línea de un reparto. Una puerta vieja que escribe movimientos sin nada de
eso no es una alternativa más: **es una forma de meter en la base filas que el
resto de la app ya no sabe explicar.**

### Lo que se fue con él

`add-movement-dialog.tsx` entero, el paso de alta de `client-search-dialog.tsx`
y las acciones `addMovement` y `createClientWithMovement`. Unas 2.400 líneas.

### Y lo que se quedó, que es lo que hay que saber antes de tocarlo

- **El buscador de cliente del abono.** `?nuevo=abono` lo abre, se elige a
  alguien y se aterriza en `/abonos/nuevo?cliente=<id>`. Su carcasa de abrir y
  cerrar tiene **tres fallos reales resueltos dentro** —el marcador que no se
  limpiaba, el `replace` que cancelaba el `push`, el campo de teléfono que
  sobrevivía a un cierre— y cada uno está explicado donde ocurre. Reescribirla
  «limpia» es volver a pisarlos.
- **Los dos botones de la ficha del cliente**, que ahora son
  `ClientActionsRow`: dos enlaces y nada más. Los dibujaba el diálogo, que
  llevaba meses montándose entero para eso.

### La señal de que esto va a volver a pasar

Un botón que **no lo dibuja la pantalla sino un componente que ella monta** es
el que nadie revisa. Pasó aquí —seis días con dos flujos vivos— y pasa con la
cabecera de `app-header.tsx`, unas secciones más arriba. Cuando quites una
puerta, busca quién más la dibujaba, no solo quién la abría.

## LOS BOTONES DE ABAJO VAN A 40px DEL BORDE DEL TELÉFONO

**Todo botón que cierre una pantalla —«Registrar pedido», «Confirmar y
continuar», «Pagar», «Registrar y finalizar»— deja 40px (`2.5rem`) entre él y
el filo inferior**, además del área segura del iPhone.

Pedido por el dueño el **2026-10-18** para el flujo de venta —*«para que los
botones no queden tan pegados a la parte inferior del teléfono ni el
widget»*— y **otra vez el 2026-10-25** para el de registrar un pedido.

### Por qué hizo falta pedirlo dos veces, que es lo que de verdad enseña

**La regla estaba escrita, pero en el sitio equivocado**: solo en comentarios
de `components/dashboard/sticky-actions.tsx` y `components/dashboard/app-main.tsx`.

Y eso la hace invisible exactamente para quien la va a romper. Una pantalla
nueva que **no** monta `StickyActions` no tiene ninguna razón para abrir esos
dos archivos; cae en la última rama del `cn` de `AppMain` —los 16px de
cualquier pantalla— y nadie se entera hasta que alguien la mira en un
teléfono. Es la misma forma de fallar que la cabecera duplicada, que está más
arriba en este documento.

Lo que lo arregla no es acordarse: es que la regla viva **aquí**, que es el
archivo que `CLAUDE.md` manda leer antes de escribir UI.

**OJO, NO CONFUNDIR CON LOS OTROS 40px DE ESTE DOCUMENTO.** Más abajo hay una
regla de que todo botón etiquetado **mide** 40px de alto (`h-10`). Son dos
cosas distintas con el mismo número, y buscar «40px» aquí devuelve la otra
primero — que es parte de por qué esta parecía ya escrita.

### Dónde se pone, según la pantalla

| La pantalla… | Quién pone los 40px |
|---|---|
| …monta `StickyActions` | La propia barra (`pb-[calc(env(safe-area-inset-bottom)+2.5rem)]`). `AppMain` NO debe añadir nada o salen 80. |
| …termina en botones dentro de la columna | `AppMain`, metiendo su ruta en la rama de `2.5rem`. |
| …dibuja la barra de navegación | La barra ya ocupa ese borde; aquí manda la regla del botón flotante, más arriba. |

**Y `StickyActions` necesita que su contenedor tenga alto que repartir.** Baja
con `mt-auto`, así que el `<div>` raíz de la pantalla lleva `flex-1` o la
barra se queda pegada al contenido con media pantalla vacía debajo. Reportado
así el 2026-10-25 en el paso «2/4 Confirmar pedido».

## EL DOCUMENTO DEL CLIENTE SE ESCRIBE SIEMPRE CON SU LETRA

**«V-32.256.369», nunca «32256369».** En toda la app: la del tendero, la del
cliente, los PNG que se comparten y los mensajes de WhatsApp. Regla del dueño
del 2026-10-23, al dar de alta dos personas con el mismo número y distinta
letra: *«en todos los lugares donde se maquete el documento del cliente debe
incluir el prefijo»*.

**Se escribe con `formatDocumentId(documento, tipo)`**, de `lib/format.ts`.
Nunca pegando el valor de la columna.

### Y SE ESCRIBE AUNQUE EL FRAME LA OMITA

**Añadido por el dueño el 2026-10-25**, al encontrarla por TERCERA vez:
*«Nuevamente hay un error al escribir el documento. Obviaste el prefijo del
tipo de documento. No debes obviarlo así el frame lo omita»*.

Esa última frase es la regla nueva, y es la que faltaba. Un frame es una
maqueta con datos de relleno: su «00.000.000» no es una decisión de no poner
la letra, es un hueco. **Replicar el frame al detalle —que es otra regla de
este repo— no autoriza a borrar un dato que identifica a una persona.** Donde
las dos reglas chocan, gana esta.

**La señal de que estás a punto de romperla**: el frame enseña un documento
sin letra y tú estás copiando ese texto. Ahí es donde hay que parar y
preguntar de dónde sale la letra en los datos de verdad.

### LA LETRA PUEDE NO ESTAR EN LA COLUMNA DEL TIPO

Lo que hizo fallar la tercera vez, y no era un `formatDocumentId` olvidado:
la llamada era correcta y **lo que llegaba nulo era el tipo**.

`catalog_orders` lo guarda de dos formas: hay filas con «V-24242424» metido
dentro de `customer_document` y otras con los dígitos pelados y el tipo
vacío. Pasarle ese par a `formatDocumentId` en crudo pierde la letra en el
segundo caso — y en la misma tarjeta se veía «Cédula: 21.054.832» arriba y
«V-21.054.832» en el recuadro de abajo, que lee la ficha.

**CORRECCIÓN DEL 2026-10-25, y el error era mío**: aquí llegó a decir que *«el
carrito del cliente no siempre captura `customer_document_type`»*. **Es
falso.** El carrito tiene su selector V/E/J desde la migración `156`, lo manda
como `p_customer_document_type`, y `create_catalog_order` lo valida contra el
país y lo guarda. Comprobado contra dev creando un pedido real: entra «J» y
queda «J».

Lo que yo había mirado eran filas **anteriores** a esa migración —todas las de
dev son del 17 de octubre y la `155` corrió el 24— así que no probaban nada
sobre el camino de hoy. **Un dato viejo no es un defecto actual**, y escribirlo
como causa manda al siguiente a arreglar algo que funciona. Lo cazó el dueño.

La búsqueda en tres sitios de abajo **se queda** igualmente: sigue siendo lo
correcto para los pedidos viejos, que existen y se abren.

**Para un documento que viene de un PEDIDO, la letra se busca en este orden:**

1. La columna del tipo.
2. **La letra pegada al propio documento** — eso lo resuelve `partirDocumento`
   de `lib/orders/order-client-match.ts`, que devuelve `{digits, letter}`.
3. La ficha emparejada, cuando hay exactamente una. Es lícito: el
   emparejamiento se hizo por los dígitos.

**Y si no hay ninguna, no se inventa.** Salen los dígitos y nada más. Poner
la «V» por defecto es afirmar algo que nadie dijo, y este producto distingue
a dos personas por esa letra.

### Esta regla ya se escapó DOS veces, y la segunda explica cómo

La primera fue el 2026-10-23: dieciséis sitios dibujaban el documento y varios
lo hacían en crudo. La defensa que se montó entonces sigue siendo la buena —
**el segundo parámetro de `formatDocumentId` es obligatorio, sin valor por
defecto**, así que TypeScript obliga a cada sitio a decir de dónde saca la
letra. Eso encontró dos pantallas que el barrido a mano no vio.

La segunda fue el 2026-10-24, y TypeScript no podía cazarla: la pantalla «Tu
pedido quedó registrado» recibe el documento como **una cadena ya hecha**
dentro de un objeto `comprador`, así que ahí no hay nada que formatear — el
error estaba cuatrocientas líneas antes, donde ese objeto se construye.

**La lección, y es la regla práctica:**

> **Formatea en el ORIGEN, donde el documento y su letra están juntos. No en
> cada sitio que lo dibuja.**

De ese valor colgaban **tres** superficies —la pantalla, el PNG que el cliente
se queda en el chat y el mensaje de WhatsApp—. Arreglar la que se ve deja las
otras dos diciendo otra cosa, y la que se ve es la única que alguien mira.

### Cómo se busca, que no es mirando pantallas

Una lista de pantallas nunca está completa; una de columnas sí. Son dos
parejas:

| Columna | Su letra |
|---|---|
| `clients.document_id` | `clients.document_type` |
| `catalog_orders.customer_document` | `catalog_orders.customer_document_type` |

```sh
grep -rn "document_id\|customer_document" --include=*.tsx --include=*.ts app components lib
```

Y para cada sitio que lo DIBUJA, la pregunta es si llama a `formatDocumentId`
o si recibe una cadena que alguien formateó antes. Si es lo segundo, el sitio
a revisar es ese alguien.

### Cuando no hay letra

`null` es el estado normal de todo lo anterior a las migraciones `154` y
`155`: a esos clientes nunca se les preguntó. `formatDocumentId` lo resuelve
—escribe los dígitos agrupados y nada más— y no se inventa una letra. Una `V`
puesta por defecto convierte «no lo sé» en una afirmación sobre la cédula de
alguien.

## UN INTERRUPTOR QUE ESCONDE CHROME SE APAGA SOLO

**Si un estado hace desaparecer la barra de navegación, el botón flotante o
cualquier cosa que el tendero usa para salir, ese estado tiene que saber
apagarse sin que nadie se lo pida.**

Reportado por el dueño desde **producción** el 2026-10-25, y descrito como un
fallo del catálogo: *«en ocasiones el botón flotante "Crear producto" se
desaparece al igual que el navbar (…) debo salirme y volver a entrar (…) no
siempre resuelve el problema a la primera»*.

**No era del catálogo, y eso es la mitad de la lección.** El interruptor es
`SearchFocusProvider`, que encienden los buscadores de CLIENTES de Inicio y
Cartera, y lo lee `mobile-nav.tsx` para esconder barra y flotante mientras se
busca. El proveedor vive en `app/(app)/layout.tsx`, **por encima de todas las
pantallas**: encendido en Inicio, el catálogo nace sin barra y sin botón sin
que nada del catálogo tenga la culpa. Por eso «a veces» y por eso el dueño
miraba la pantalla equivocada.

**Por qué se quedaba encendido**: sólo se apagaba en `onBlur`. **Quitar del DOM
un elemento enfocado no dispara ningún evento** —ni `blur` ni `focusout`, por
especificación— así que navegar con el buscador enfocado lo dejaba encendido
para el resto de la sesión. Salir y volver es navegación de cliente y no
desmonta el proveedor; sólo una recarga entera lo reiniciaba, y ni eso si el
navegador devolvía el foco al campo al restaurar la página.

**Las dos capas del arreglo, y las dos hacen falta:**

1. **El campo apaga al desmontarse** (`useEffect(() => () => setFocused(false), […])`).
   Es instantáneo y deja la intención escrita donde vive el campo.
2. **El proveedor se cura solo**, con un reloj que comprueba si el foco sigue
   en un campo de texto. Es la red para el buscador que mañana olvide el punto
   1 — y para el caso que no emite evento, que es justo el que falla.

**Y el reloj NO puede ir más rápido que el retardo de salida.** El proveedor
espera 180ms antes de apagar para que un toque sobre un resultado se resuelva
antes de que la pantalla se recoloque; sin eso se abre la ficha del cliente de
arriba. Un reloj más rápido reintroduce ese fallo por la puerta de atrás. Hoy
son 500ms contra 180.

**La regla general, que es lo que se generaliza**: cualquier estado que
esconda navegación se pregunta *«¿qué pasa si quien lo encendió desaparece sin
avisar?»*. Si la respuesta es «se queda encendido», está roto — aunque la ruta
que lo enciende sea otra pantalla y aunque el síntoma aparezca a tres
pantallas de distancia. Es hermana de la lección de `use-keyboard-open.ts`:
**el foco sobrevive al teclado, y mirarlo a secas deja una pantalla muerta.**

## UNA CIFRA QUE SALE DEL NAVEGADOR SE SUSCRIBE. SIEMPRE

**Si un número en pantalla sale de `localStorage` o `sessionStorage`, y algo
de esa misma pantalla puede cambiarlo, el componente que lo dibuja tiene que
estar suscrito.** No es una optimización: sin suscripción la cifra se queda
congelada en la que se leyó al montar.

**Ha costado dos fallos, los dos con dinero delante, los dos en el mismo mes:**

| Fecha | Qué se vio | Qué pasaba de verdad |
|---|---|---|
| 2026-10-25 | «Agregar» en la hoja de editar una línea «no hace nada» | Guardaba; la pantalla de detrás no se enteraba |
| 2026-10-26 | La tarjeta decía «Cantidad: 1» con 4 puestas | Se registró la venta con 4, mirando una tarjeta que decía 1 |

### Por qué no se nota, y por qué `router.refresh()` no lo arregla

`localStorage` y `sessionStorage` **no avisan a la pestaña que escribe**. El
evento `storage` del navegador se dispara solo en las OTRAS pestañas — está
pensado para sincronizar ventanas, no para esto. Así que si nadie avisa a
mano, nadie se entera.

Y la salida que parece obvia es la que no puede funcionar: **`router.refresh()`
vuelve a pedirle la pantalla al SERVIDOR, y el servidor no ve el
almacenamiento del navegador.** La pantalla se repinta entera con el mismo
dato viejo, lo cual además hace parecer que el problema está en otro sitio.

### La regla, de dos piezas

1. **Todo módulo que escriba exporta su propia suscripción** y avisa desde su
   única función de escritura. Los dos que hay lo hacen:
   `lib/cart/store.ts` (el carrito del cliente) y
   `lib/orders/borrador-de-registro.ts` (registrar un pedido).
2. **Quien NO se suscribe lo dice con un nombre**: `leerUnaVezAlEntrar`, de
   `lib/suscripcion-de-almacenamiento.ts`. Escribir el `() => () => {}` a mano
   está prohibido, y **`npm run qa:suscripciones` falla si alguien lo hace**.

Ese guion **no lleva lista de excepciones a propósito** — una lista hay que
mantenerla y una desactualizada falla en silencio, que es el mismo fallo que
cierra. La excepción se declara importando la función, y su nombre dice cuál
es; `grep leerUnaVezAlEntrar` las enumera todas.

### Cuándo NO suscribirse es correcto

- ✅ El valor **inicial** de un campo de formulario, cacheado en un `useRef`:
  a partir de ahí manda el campo y esta pantalla es la única que escribe.
- ✅ Algo que no cambia nunca: qué sistema operativo es el teléfono.
- ✅ Algo escrito en **otra** página, antes de que el componente existiera.
- ❌ **Nunca** una cifra dibujada que otra parte de la misma pantalla toca.

## MI NEGOCIO ES UN MENÚ: TODA OPCIÓN NUEVA ES UNA FILA QUE ABRE SU PANTALLA

**Decisión del dueño el 2026-12-28.** Pidió arreglar Mi negocio porque *«hay tarjetas con
títulos dentro, otras con títulos fuera, otros que son inputs sueltos, etc. debe ser todo
consistente para que deje de ser confuso el buscar opciones dentro de esa sección»*, y eligió
**«Menú que abre pantallas»**. Figma: archivo Sevenz.site, página Foundations, sección «Mi
negocio · propuesta: un menú que abre pantallas (2026-12-28)».

**La regla**: `/profile` solo tiene filas (`components/dashboard/mi-negocio-menu.tsx`): icono,
nombre, una línea con su estado y la flecha, agrupadas bajo «Tu negocio», «Ajustes» y «Tu
cuenta». **Un ajuste nuevo —un interruptor, un campo, una tarjeta— no se pega en el menú.** Va
como una fila más, que abre su propia pantalla bajo `/profile/…`, con la flecha de volver al
menú y el título de la fila como título de la pantalla.

- **Dentro, sin título repetido.** El bloque no lleva otro rótulo con el nombre de la pantalla:
  así nació la «tarjeta con título dentro» que el dueño pidió quitar (`PaymentMethodsCard` y
  `CodigosDeBarrasCard` lo perdieron ese día).
- **La línea de la fila dice el estado**, calculado en el servidor
  (`lib/mi-negocio/summaries.ts`): «Activado», «2 de 2 personas · Plan Pro». Si algo pide
  atención, como una eliminación de cuenta pedida, la línea va en rojo.
- **Una pantalla con formulario** lleva su propio «Guardar cambios» en `StickyActions` y la
  flecha con guardia (`CarteraBackButton` con `href`). Las demás guardan al instante, como antes.
- **La flecha de volver sale a TODAS las anchuras** (`ScreenBackRow soloEnTelefono={false}`), y la barra
  de la app se esconde ahí también en pantalla ancha: una sola barra. Pedido por el dueño el 2026-12-28,
  *«Pon la flecha de volver también en pantalla ancha»*. Equipo y sus pantallas, igual. El menú no la
  lleva en pantalla ancha: allí es un destino del menú lateral.
- **Su ruta entra en `lib/mi-negocio/routes.ts`**, que es de donde leen `app-main.tsx` (sin barra
  de abajo y sin el relleno doble del pie) y las puertas desde otras pantallas.
- **Lo que llega de otro sitio va a su pantalla, no al menú**: el aviso del resumen semanal
  abre Notificaciones, y los enlaces de Personalizar catálogo abren Datos del negocio o Seguridad.

**El primer candidato ya está anunciado**: el interruptor del chat de ventas por WhatsApp
(`MS-58`) va «en Mi negocio». Según esta regla es una fila, probablemente dentro de
Notificaciones o con su propia pantalla, y se le pregunta al dueño cuál.

## Contrast floor

Text must clear **4.5:1** against the surface it actually sits on, and UI
borders that carry meaning must clear 3:1 — WCAG 2.2 AA, criteria 1.4.3 and
1.4.11. Measure it against the *computed* background, not the page background:
a toast, a popover and a card can all be different surfaces.

Measured on white (`#ffffff`) as of 2026-09-08:

| Token | Colour | Ratio | |
|---|---|---|---|
| `--foreground` / `--popover-foreground` | `#0a0a0a` | 19.8:1 | pass |
| toast description (after the fix) | `#3a3a3a` | 11.37:1 | pass |
| `--muted-foreground` | `#737373` | 4.74:1 | pass, with no margin |
| `--destructive` | `#e7000b` | 4.77:1 | pass, with no margin |
| `--ring` (light) | `#868686` | 3.64:1 | pass — was `#a1a1a1` at 2.59:1 |
| `--ring` (dark) | `#a1a1a1` | 7.63:1 | pass — was `#737373`, darker than the light one |
| `--secondary` (light) | `#dadada` | 12.81:1 con su `-foreground` | pass — era `#f5f5f5` |

`--muted-foreground` clears the bar by 0.24. Do not darken the surface behind
it or lighten the token without re-measuring; it is the one that will fail
first.

**No lo midas a mano: `npm run qa:contraste`.** Convierte los tokens de oklch a
sRGB, aplica la fórmula de WCAG 2.2 y saca el ratio de cada par real —
incluidos los que llevan opacidad, que son los que mienten. Tarda un segundo y
no necesita base de datos. Esta tabla se escribió a mano y por eso envejeció:
el script existe para que no vuelva a pasar.

**Measure the colour that gets DRAWN, not the token.** The ring row above said
2.58:1 and failed for months, and the real number was worse: every one of the
twelve components applied it as `focus-visible:ring-ring/50`, at half opacity,
so what a person actually saw was **1.54:1 in light and 1.87:1 in dark** — the
dark theme passed on the token and failed on the screen. Fixed 2026-09-14 by
dropping the `/50` everywhere and re-picking both tokens. A token measured
without its opacity is not a measurement.

The focus ring is also the one token whose failure nobody reports: it is
`focus-visible`, so it only appears when navigating by keyboard, and everyone
testing with a finger never sees it at all.

## UNA PANTALLA COMPLETA SE APUNTA EN CUATRO LISTAS, NO EN UNA

Escrito el 2026-10-26, al montar la ficha del producto (`/productos/<uuid>`,
frame `1730:14329`). `CLAUDE.md` ya avisa de dos de ellas y el comentario de
`mobile-nav.tsx` de tres. **Son cuatro**, y cada una falla distinto:

| Archivo | Si falta la ruta… |
|---|---|
| `components/dashboard/app-header.tsx` | Salen **dos cabeceras** y la marca aparece dos veces en la misma pantalla |
| `components/dashboard/mobile-nav.tsx` | La barra de abajo se dibuja **ENCIMA** del último botón y no se puede pulsar |
| `app-main.tsx` · `enAsistenteDeVenta` | Queda reservada la altura de una barra que no se dibuja: una franja muerta |
| `app-main.tsx` · `conBarraDeBotones` | `main` suma sus 16px a los 40 del pie y quedan 56 |

**Ninguno de los cuatro da un error.** Los cuatro dan una pantalla que se ve
casi bien, y el peor —el segundo— se reporta como «le di y no hizo nada», que
no se parece en nada a su causa.

### La pregunta vive en un módulo, no copiada cuatro veces

`lib/products/routes.ts` es el precedente: una función, `isProductDetailRoute`,
que los cuatro llaman. Copiar el patrón en cada archivo es exactamente cómo se
desincronizan — y la cabecera que no tocaba se ha añadido sola **seis veces**
justamente porque cada lista se mantiene a mano.

**Y ojo con el comodín**: `/^\/productos\/[^/]+$/` casa también con
`/productos/ordenes`, que es una LISTA y sí lleva cabecera en pantalla ancha.
Un id es siempre un uuid, así que la forma del uuid es lo que distingue.

### Una pantalla a sangre se come el relleno de `main` con `-m-4`

`app-main.tsx` le pone `p-4` a TODAS las pantallas. Una cuya foto llega a los
bordes lo cancela en su propio `<div>` raíz con `-m-4`, y vuelve a poner sus
16px donde los quiere. Medido el 2026-10-26: sin eso la foto empezaba en x=16
—con marco blanco alrededor— y el contenido llevaba 32px a los lados en vez de
los 16 de la regla.

**Se cancela en la pantalla, no en `app-main.tsx`**: ese archivo lo usan todas,
y una excepción allí sería una quinta lista que mantener.

## EL CAMPO DE CÓDIGO DE BARRAS: «ESCANEAR» FUERA, LA «X» DENTRO

**Patrón del dueño del 2026-11-23**, tras probar el escáner en su teléfono: *«Icon button en
input del código de barras escaneado debería estar fuera del input y con label "Escanear" y
estilo del botón outlined, así no seleccionar "X" por error. Establecer como patrón y corregir
en todas las interfaces»*, y *«falta "X" para limpiar el input, corregir patrón en todas las
interfaces»*.

Vive en un solo componente, `components/barcode/barcode-field.tsx`, y toda pantalla que pida un
código lo monta; nunca se copian sus clases.

- **«Escanear» es un botón propio, fuera del campo**: `variant="outline"`, icono más la palabra,
  y toma la altura del campo de al lado (`items-stretch`), mida lo que mida el formulario. Antes
  era un icono dentro del campo junto a la «X», y estaban tan cerca que se pulsaba la otra.
- **Solo en el teléfono** (`md:hidden`): en web el código entra con la pistola, que escribe
  directo en el campo, y en web no hay botón de cámara en ningún sitio (decisión del dueño del
  mismo día).
- **La «X» va dentro del campo siempre que tenga algo, y lo borra.** En una fila vacía que no es
  la única, quita la fila. Antes solo aparecía con dos filas, así que un código solo no se podía
  limpiar.
- **El campo nunca recibe el foco al abrir un formulario.** Un código recién escaneado con el
  foco encima, seleccionado, se borra con la primera tecla. El foco va al nombre.

## DEJAR PRESIONADA UNA TARJETA ABRE SU MENÚ, Y EN WEB ES EL CLIC DERECHO

**Pedido por el dueño el 2026-12-11** para clientes, productos del catálogo y promociones; en web
eligió *«Clic derecho»*. Una tarjeta nueva que represente una cosa con acciones propias lo monta
igual: `useLongPressMenu` + `LongPressMenu` (`components/dashboard/long-press-menu.tsx`). Nunca
una copia del gesto.

- **El gesto es `useLongPress`** (500 ms, 10 px de tolerancia, sin el menú nativo de iOS), no el
  `ContextMenu` de Radix: ese cancela con cualquier `pointermove` y un dedo que tiembla en un
  iPhone no llega a abrirlo. Se probó el mismo día y se descartó por eso.
- **Cada opción es la pieza de la ficha, no una copia**: `useShareBalance`, `useProductShare`,
  `TrashClientDialog`, `TrashProductDialog`, `EndPromotionDialog`. Si la ficha cambia, el menú
  cambia con ella.
- **Lo destructivo va al final, en rojo y tras un separador**, aunque el encargo lo nombre en
  medio. Un menú que se abre donde cae el dedo no puede tener «borrar» entre dos opciones de
  todos los días.
- **El menú y sus diálogos van JUNTO a lo que se presiona, nunca dentro.** React propaga los
  eventos de un portal por el árbol de componentes: un menú montado dentro de la tarjeta manda sus
  toques a la tarjeta, que arranca otra pulsación o se come el clic de la opción. Si la tarjeta
  lleva un botón con su propio menú (el ⋮ de las promociones), el gesto va en el enlace, no en el
  `<li>` que contiene a los dos.
- **Una pantalla con pasos a la que se llega desde el menú sabe volver a esa lista**
  (`lib/payment-origin.ts` para el abono). Es la regla de «VOLVER REGRESA A DONDE SE ENTRÓ».

**No se comprueba en el panel del navegador** más allá de eventos de puntero simulados: la fila de
QA dice «no probado en un teléfono real» hasta que alguien lo haga en un iPhone y un Android.

## Before calling UI work done

Render it and **measure at 375px**, not just at desktop width. Check
`scrollWidth > clientWidth` for horizontal overflow, and check the longest
realistic content — a long name, a long amount — not the happy path. Every
layout bug in this file was found by rendering, none by reading.

The browser preview emulates **width only**. It has no home indicator, no iOS
keyboard and no collapsing Safari toolbar, so `env(safe-area-inset-*)`,
keyboard behaviour and fixed-element stability can only be confirmed on a real
phone. Say so rather than reporting them as verified.
