// The walks of `back-after-finish.mjs`: each one enters a registration by one of its doors, fills
// it on the real screens, finishes it, and returns the address it was opened from.
const TEXT = (t) => `document.body.innerText.includes(${JSON.stringify(t)})`;
const pick = async (c, selector, option) => {
  await c.tap(`document.querySelector(${JSON.stringify(selector)})`, `desplegable ${selector}`);
  await c.sleep(300);
  await c.click(option);
  await c.sleep(300);
};
const methodByLabel = `document.getElementById([...document.querySelectorAll('label')].find((l) => l.textContent.trim().startsWith('Método de pago'))?.htmlFor)`;

async function sell(c, { withClient }) {
  await c.click("Agregar ZZ harina");
  await c.until("carrito", TEXT("Ir a pago"));
  await c.click("Ir a pago");
  await c.click("De contado");
  await pick(c, "#pago-metodo-USD", "Efectivo");
  if (withClient) await c.click("Finalizar");
  else {
    await c.click("Continuar");
    await c.until("cliente", TEXT("Información del cliente"));
    await c.type("input[placeholder^='Buscar']", "ZZ Pedro");
    await c.click("ZZ Pedro");
    await c.click("Finalizar");
  }
  await c.path(/^\/ventas\/[0-9a-f-]{36}/);
}

async function pay(c) {
  await c.until("método", `!!${methodByLabel}`);
  await pick(c, "#" + (await c.evaluate(`${methodByLabel}.id`)), "Efectivo");
  await c.click("Pagar y finalizar");
  await c.path(/^\/abonos\/[0-9a-f-]{36}/);
}

async function fillClient(c, finish) {
  const doc = String(10000000 + Math.floor(Math.random() * 9e7));
  await c.type("#name", `ZZ Nuevo ${doc}`);
  await c.type("#document_id", doc);
  await c.click("Continuar");
  await c.until("paso 2", TEXT("Información de deuda"));
  await c.click(finish);
}

async function fillOrder(c) {
  await c.click("Registrar pedido");
  await c.path(/\/confirmar/);
  await c.click("Confirmar y continuar");
  await c.path(/\/pago/);
  await c.click("De contado");
  await pick(c, "#pago-metodo-USD", "Efectivo");
  await c.click("Pagar $");
  await c.path(/\/cliente/);
  await c.click("Registrar y finalizar");
  await c.path(/^\/ventas\/[0-9a-f-]{36}/);
}

async function fillProduct(c) {
  await c.type("#producto_nombre", `ZZ queso ${Date.now().toString(36)}`);
  await c.type("#producto_cantidad", "10");
  await c.click("Continuar");
  await c.type("#producto_costo", "3");
  await c.click("Continuar");
  await c.until("paso 3", "!!document.querySelector('#producto_descripcion')");
  await c.click("Continuar");
  await c.click("Crear producto");
  await c.until("guardado", "!/nuevo/.test(location.pathname)");
}

async function fillPromotion(c) {
  await c.type("#promo-name", "ZZ promo");
  await c.click("Siguiente");
  await c.type("input[aria-label='Porcentaje de descuento']", "10");
  await c.click("Siguiente");
  await c.click("Activar promoción");
  await c.path(/^\/productos\/promociones\/[0-9a-f-]{36}/);
}

const FLOWS = [
  { key: "venta", name: "Venta de contado desde Inicio", run: async (c) => {
    await c.visit("/ventas/nueva");
    await sell(c, { withClient: false });
    return "/dashboard";
  } },
  { key: "venta-cliente", name: "Venta desde la ficha del cliente", run: async (c) => {
    await c.visit(`/clients/${c.client}`);
    await c.visit(`/ventas/nueva?cliente=${c.client}&desde=perfil`);
    await sell(c, { withClient: true });
    return `/clients/${c.client}`;
  } },
  { key: "abono", name: "Abono desde la ficha del cliente", run: async (c) => {
    await c.visit(`/clients/${c.client}`);
    await c.visit(`/abonos/nuevo?cliente=${c.client}&desde=perfil`);
    await c.type("input[placeholder='00']", "3");
    await pay(c);
    return `/clients/${c.client}`;
  } },
  { key: "abono-dirigido", name: "Abono desde el detalle de un fiado", run: async (c) => {
    await c.visit(`/transacciones/${c.debt}`);
    await c.visit(`/abonos/nuevo/${c.debt}/monto`);
    await c.type("input[placeholder='00']", "2");
    await c.until("método", `!!${methodByLabel}`);
    await pick(c, "#" + (await c.evaluate(`${methodByLabel}.id`)), "Efectivo");
    await c.click("Pagar");
    await c.path(/^\/abonos\/[0-9a-f-]{36}/);
    return `/transacciones/${c.debt}`;
  } },
  { key: "cliente", name: "Cliente nuevo", run: async (c) => {
    await c.visit("/clients/nuevo");
    await fillClient(c, "Registrar y finalizar");
    await c.path(/^\/clients\/[0-9a-f-]{36}/);
    return "/dashboard";
  } },
  { key: "cliente-venta", name: "Cliente nuevo y su venta", run: async (c) => {
    await c.visit("/clients/nuevo");
    await fillClient(c, "Continuar con venta");
    await c.path(/^\/ventas\/nueva/);
    await sell(c, { withClient: true });
    return "/dashboard";
  } },
  { key: "producto", name: "Producto nuevo desde el catálogo", run: async (c) => {
    await c.visit("/productos");
    await c.visit("/productos/nuevo");
    await fillProduct(c);
    return "/dashboard";
  } },
  { key: "producto-editar", name: "Editar un producto", run: async (c) => {
    await c.visit("/productos");
    await c.visit(`/productos/${c.product}`);
    await c.visit(`/productos/${c.product}/editar`);
    for (let i = 0; i < 3; i++) { await c.click("Continuar"); await c.sleep(600); }
    await c.click("Guardar");
    await c.until("guardado", "!/editar/.test(location.pathname)");
    return `/productos/${c.product}`;
  } },
  { key: "pedido", name: "Pedido registrado como venta", run: async (c) => {
    const id = await c.order();
    await c.visit("/productos/ordenes");
    await c.visit(`/productos/ordenes/${id}`);
    await fillOrder(c);
    return `/productos/ordenes/${id}`;
  } },
  { key: "abono-manual", name: "Abono repartido a mano", run: async (c) => {
    await c.visit(`/clients/${c.client}`);
    await c.visit(`/abonos/nuevo?cliente=${c.client}&desde=perfil`);
    await c.type("input[placeholder='00']", "4");
    await c.click("Repartir manualmente");
    await c.until("hoja", "!!document.querySelector('[role=dialog]')");
    await c.click("Pagar");
    await c.path(/\/monto/);
    await c.type("input[placeholder='00']", "4");
    await c.sleep(400);
    await c.click("Pagar");
    await c.path(/^\/abonos\/nuevo\?/);
    await pay(c);
    return `/clients/${c.client}`;
  } },
  { key: "promocion", name: "Promoción nueva", run: async (c) => {
    await c.visit("/productos");
    await c.visit("/productos/promociones");
    await c.visit("/productos/promociones/nueva");
    await fillPromotion(c);
    return "/productos/promociones";
  } },
  { key: "apartado", name: "Venta en apartado", run: async (c) => {
    await c.visit("/ventas/nueva");
    await c.click("Agregar ZZ harina");
    await c.until("carrito", TEXT("Ir a pago"));
    await c.click("Ir a pago");
    await c.click("Apartado");
    await pick(c, "#apartado-retencion", "Retener el 10 %");
    await c.sleep(500);
    await c.click("Continuar");
    await c.until("cliente", TEXT("Información del cliente"));
    await c.type("input[placeholder^='Buscar']", "ZZ Pedro");
    await c.click("ZZ Pedro");
    await c.click("Finalizar");
    await c.path(/^\/ventas\/apartado\/[0-9a-f-]{36}/);
    return "/dashboard";
  } },
  // THE CUSTOMER'S OWN REGISTRATION: an order sent from the catalogue. Its confirmation takes the
  // cart's place in the same entry, so there is nothing to close; this watches that it stays so.
  { key: "pedido-cliente", name: "Pedido enviado por el cliente en el catálogo", run: async (c) => {
    await c.open(`/c/${c.catalog}`);
    await c.visit(`/c/${c.catalog}/${c.product}`);
    await c.click("Agregar $");
    await c.sleep(800);
    await c.visit(`/c/${c.catalog}/carrito`);
    await c.click("Completar orden");
    await c.type("#orden_nombre", "ZZ Carmen");
    await c.type("#orden_documento", "7654321");
    await c.type("[role=dialog] input[type=tel]", "4121119999");
    await c.click("Enviar pedido");
    await c.until("confirmación", TEXT("quedó registrado"));
    return null;
  } },
  { key: "excel", name: "Productos creados desde un Excel", run: async (c) => {
    await c.visit("/productos");
    await c.visit("/productos/importar-excel");
    await c.upload("input[type=file]", "productos.csv", "nombre,precio,cantidad\nZZ arroz " + Date.now().toString(36) + ",2.5,10\nZZ pasta " + Date.now().toString(36) + ",1.8,5\n");
    await c.path(/paso=columnas/);
    await c.click("Continuar");
    await c.path(/paso=productos/);
    await c.click("Crear 2 productos");
    await c.until("aviso", "!!document.querySelector('[role=alertdialog]')");
    await c.click("Crear");
    await c.click("Ver mi catálogo");
    await c.path(/^\/productos$/);
    return "/dashboard";
  } },
  // «CREAR DESDE FOTO (AI)», with «Finalizar» since 6273cdf2 (owner, 2026-12-30: «Siempre, y
  // pregunta si falta algo»). The reading is the suite's (see `fake` in back-after-finish.mjs), so
  // the photo is a blank PNG and no AI quota is spent. Back from the catalogue lands like the Excel
  // flow: `finishFlow` also closes the catalogue entry the flow was opened from.
  { key: "foto-pendientes", name: "Crear desde foto, terminando con productos sin crear", run: async (c) => {
    await readPhoto(c, [line("ZZ arroz"), line("ZZ pasta")]);
    await c.click("Finalizar");
    await c.until("aviso", "!!document.querySelector('[role=alertdialog]')");
    await c.check(`${c.width}px · Crear desde foto: el aviso cuenta los que faltan`, await c.evaluate(TEXT("Te faltan 2 productos por crear")), await c.evaluate("document.querySelector('[role=alertdialog]')?.innerText"));
    await c.click("Seguir aquí");
    await c.until("sigue en la lista", "!document.querySelector('[role=alertdialog]') && location.pathname === '/productos/crear-con-ai'");
    await c.click("Finalizar");
    await c.until("aviso otra vez", "!!document.querySelector('[role=alertdialog]')");
    await c.click("Terminar");
    await c.path(/^\/productos$/);
    await c.fake(null);
    return "/dashboard";
  } },
  { key: "foto-sin-pendientes", name: "Crear desde foto, sin productos pendientes", run: async (c) => {
    await readPhoto(c, []);
    await c.click("Finalizar");
    await c.path(/^\/productos$/);
    await c.fake(null);
    return "/dashboard";
  } },
];
export default FLOWS;

// A loose product as the reading returns it: no pack question, so a line only waits to be created.
const line = (nombre) => ({ id: crypto.randomUUID(), nombre, texto_crudo: nombre, cantidad: 2, costo_unitario: 1.5, costo_total: 3, presentacion: null, unidades_por_presentacion: null, kilos_por_presentacion: null, nombre_unidad: null, requiere_revision: false, observaciones: [] });
const BLANK_PNG = "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAI0lEQVR4nGP8//8/AymAiSTVDKMaiANMRKqDg1ENxACSQwkAVW0DHeN02ZEAAAAASUVORK5CYII=";
async function readPhoto(c, productos) {
  const blank = { numero: null, fecha: null, hora: null, moneda: "USD", total: null, tasa: null };
  const nada = (keys) => Object.fromEntries(keys.map((k) => [k, null]));
  await c.visit("/productos");
  await c.visit("/productos/crear-con-ai");
  await c.evaluate("[...document.querySelectorAll('button')].find((x) => /^Saltar/.test(x.textContent.trim()))?.click(); 1");
  // Turned on only now, right before the photo. With it on before the navigations, the first walk
  // of a run got stuck on its way to /productos in three runs of 2026-12-30; with it here, none did
  // in the next three. The cause was not proven.
  await c.fake("*/api/extract-productos*", {
    reading: {
      tipo: "ticket", comprobante: blank,
      proveedor: nada(["nombre", "rif", "telefono", "redes", "direccion", "correo", "ciudad", "estado", "pais", "sitio_web", "vendedor", "datos_bancarios", "condiciones_de_pago", "otros_datos", "texto_completo"]),
      compra: nada(["cajero", "metodo_de_pago", "comprador", "identificacion_comprador", "factura_fiscal", "iva", "monto_iva", "subtotal", "descuentos", "monto_descuento", "garantia", "plazo_devoluciones", "politicas"]),
      productos, textos_visibles: [], observaciones: [],
    },
    matches: {}, receiptKey: null, alreadyAddedAt: null, invoice: null, invoiceId: null, officialRate: null, country: "VE",
  });
  await c.upload("#ai-photos", "ticket.png", Buffer.from(BLANK_PNG, "base64"));
  await c.until("lectura", `/Ver resultados \\(${productos.length} /.test(document.body.innerText)`);
  await c.click("Ver resultados");
  await c.until("lista", TEXT("Productos leídos"));
}

// THE EDGES: what must keep working, and the doors into the history that are not «<» from a fresh
// success screen. Each returns the list of [what, passed, detail].
export async function edges(c) {
  const out = [];
  const back = async () => { await c.evaluate("history.back()", 0).catch(() => {}); await c.sleep(1800); };
  const has = (t) => c.evaluate(TEXT(t));

  // An OPEN flow still goes back one step at a time.
  await c.open("/dashboard");
  await c.visit("/ventas/nueva");
  await c.click("Agregar ZZ harina");
  await c.until("carrito", TEXT("Ir a pago"));
  await c.click("Ir a pago");
  await c.until("pago", TEXT("De contado"));
  await back();
  out.push(["a media venta, «<» vuelve del pago al carrito", (await has("Ir a pago")) && /nueva/.test(await c.where()), await c.where()]);
  await back();
  out.push(["y del carrito al producto", /nueva/.test(await c.where()) && !(await has("Ir a pago")), await c.where()]);
  await back();
  out.push(["y del producto a Inicio", (await c.where()) === "/dashboard", await c.where()]);

  // Two sales in a row: the second one is a new flow, open until it ends.
  await c.visit("/ventas/nueva");
  await sell(c, { withClient: false });
  const first = await c.where();
  await c.visit("/ventas/nueva");
  await c.click("Agregar ZZ harina");
  await c.until("carrito", TEXT("Ir a pago"));
  await back();
  out.push(["una segunda venta también retrocede por pasos", /nueva/.test(await c.where()) && !(await has("Ir a pago")), await c.where()]);
  await sell(c, { withClient: false });
  const second = await c.where();
  await back();
  out.push(["terminada la segunda, «<» va al comprobante de la primera", (await c.where()) === first, await c.where()]);
  await back();
  out.push(["y de ahí a Inicio", (await c.where()) === "/dashboard", await c.where()]);

  // A browser's forward button.
  await c.evaluate("history.forward()"); await c.sleep(1800);
  out.push(["adelante salta el registro cerrado y llega al comprobante", (await c.where()) === first, await c.where()]);
  await c.evaluate("history.forward()"); await c.sleep(1800);
  out.push(["y otra vez adelante, al segundo", (await c.where()) === second, await c.where()]);

  // The success screen reloaded.
  await c.reload();
  await back();
  out.push(["recargado el comprobante, «<» sigue sin reabrir la venta", (await c.where()) === first, await c.where()]);

  // «CANCELAR» after a client created on the way: the client is saved, so its form stays closed.
  await c.open("/dashboard");
  await c.visit("/clients/nuevo");
  await fillClient(c, "Continuar con venta");
  await c.path(/^\/ventas\/nueva/);
  await c.click("Agregar ZZ harina");
  await c.until("carrito", TEXT("Ir a pago"));
  await c.click("Ir a pago");
  await c.until("pago", TEXT("De contado"));
  await c.click("Cancelar");
  await c.until("aviso", "!!document.querySelector('[role=alertdialog]')");
  await c.click("Cancelar venta");
  await c.sleep(2500);
  out.push(["cancelada la venta de un cliente recién creado, sale a Inicio y no al cliente", (await c.where()) === "/dashboard", await c.where()]);

  // The warning of «Mi negocio» about unsaved changes uses the history too, and still stops «<».
  // On «Datos del negocio» since 2026-12-28, when Mi negocio became a menu.
  await c.visit("/profile/datos");
  await c.type("#business_name", "ZZ otro nombre");
  await c.sleep(500);
  await back();
  out.push(["«Mi negocio» con cambios sin guardar sigue avisando antes de salir", (await c.where()) === "/profile/datos" && (await c.evaluate("!!document.querySelector('[role=alertdialog],[role=dialog]')")), await c.where()]);

  // The flow opened from scratch, as from a link: the history before it belongs to another page.
  await c.open("/dashboard");
  await c.open("/ventas/nueva");
  await sell(c, { withClient: false });
  await back(); await c.sleep(1500);
  out.push(["abierta la venta desde un enlace, «<» sale a lo que había antes", (await c.where()) === "/dashboard", await c.where()]);
  return out;
}

// «<» HALF WAY THROUGH A FLOW WHOSE STEPS LIVE IN MEMORY («Nuevo cliente», «Crear promoción»): one
// step back with everything typed still there, never out of the flow. The sale is in `edges`.
export async function steps(c) {
  const out = [];
  const back = async () => { await c.evaluate("history.back()", 0).catch(() => {}); await c.sleep(1800); };
  const has = (t) => c.evaluate(TEXT(t));
  const value = (selector) => c.evaluate(`document.querySelector(${JSON.stringify(selector)})?.value ?? null`);
  const open = "!!document.querySelector('[role=dialog]')";
  const say = async (what, pass) => out.push([what, pass, await c.where()]);
  const doc = String(10000000 + Math.floor(Math.random() * 9e7));

  // ── New client ──
  await c.open("/dashboard");
  await c.visit("/clients/nuevo");
  await c.type("#name", "ZZ María");
  await c.type("#document_id", doc);
  await c.click("Continuar");
  await c.until("paso 2", TEXT("Información de deuda"));
  await c.type("#deuda_monto", "25");
  await back();
  await say("cliente nuevo: «<» del paso 2 vuelve al 1 con el nombre escrito", (await c.where()) === "/clients/nuevo" && !(await has("Información de deuda")) && (await value("#name")) === "ZZ María");
  if ((await c.where()) === "/clients/nuevo") {
    await c.click("Continuar");
    await c.until("paso 2 otra vez", TEXT("Información de deuda"));
    await say("cliente nuevo: al seguir, la deuda escrita sigue ahí", (await value("#deuda_monto")) === "25");
    await c.click("Volver al paso anterior");
    await c.sleep(800);
    await back();
    await say("cliente nuevo: tras la flecha de la pantalla, un solo «<» sale a Inicio", (await c.where()) === "/dashboard");

    // Somebody else took that document between the two steps: the form returns to step 1 by itself,
    // and the reason has to survive the rewind of the history.
    const other = String(10000000 + Math.floor(Math.random() * 9e7));
    await c.visit("/clients/nuevo");
    await c.type("#name", "ZZ José");
    await c.type("#document_id", other);
    await c.click("Continuar");
    await c.until("paso 2", TEXT("Información de deuda"));
    c.must(await c.admin.from("clients").insert({ owner_id: c.owner, name: "ZZ Gemelo", document_id: other, document_type: "V" }), "cliente gemelo");
    await c.click("Registrar y finalizar");
    await c.until("aviso de cédula repetida", TEXT("Ver cuenta de ZZ Gemelo"));
    await c.sleep(1200);
    await say("cliente nuevo: si vuelve solo al paso 1 por una cédula repetida, el aviso se queda", (await has("Ver cuenta de ZZ Gemelo")) && (await c.evaluate("!!document.querySelector('form p.text-destructive')")));
    await back();
    await say("cliente nuevo: y de ahí «<» sale a Inicio", (await c.where()) === "/dashboard");
  }

  // ── Promotion ──
  const form = "/productos/promociones/nueva";
  await c.open("/dashboard");
  await c.visit("/productos/promociones");
  await c.visit(form);
  await c.type("#promo-name", "ZZ pasos");
  await c.click("Siguiente");
  const pct = "input[aria-label='Porcentaje de descuento']";
  await c.type(pct, "15");
  await c.click("Excluir productos");
  await c.until("hoja de productos", open);
  await back();
  await say("promoción: con la lista de productos abierta, «<» solo la cierra", (await c.where()) === form && !(await c.evaluate(open)) && (await value(pct)) === "15");
  if ((await c.where()) !== form) return out;
  await c.click("Excluir productos");
  await c.until("hoja de productos", open);
  await c.click("Listo");
  await c.sleep(800);
  await c.click("Siguiente");
  await c.until("resumen", TEXT("Activar promoción"));
  await back();
  await say("promoción: «<» del resumen vuelve a los descuentos, con el 15 %", (await c.where()) === form && (await value(pct)) === "15");
  await back();
  await say("promoción: y de los descuentos a los datos, con el nombre", (await c.where()) === form && (await value("#promo-name")) === "ZZ pasos");
  await back();
  await say("promoción: y de los datos a Promociones", (await c.where()) === "/productos/promociones");
  return out;
}
