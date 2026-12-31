// THE SALE CARD OF THE CHAT (MS-58, D85 to D88): the arithmetic and the reading, with no database.
//
// The card decides what the chat says and what «Guardar venta» saves (`lib/sales-chat/card.ts`).
// This runs frames V1 and V2 of «Chat de ventas · MS-58 · venta por chat, sin formulario» with
// their own figures (BCV 950,0484 that day, a $20 mobile payment = Bs. 19.000,968), and the edges
// the form used to guard: two payments that must add up, a price said in bolívares, a written
// profit, a price with two readings, the last payment carrying what is missing.
//
// Pure: no network, no database, nothing to clean up. Runs anywhere:
//   npm run qa:chat-tarjeta
const C = await import("../lib/sales-chat/card.ts");
const { validarIntencion } = await import("../lib/sales-chat/understand.ts");
const T = await import("../lib/sales-chat/text.ts");

const filas = [];
const check = (nombre, pasa, detalle = "") => {
  filas.push(pasa);
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${pasa || !detalle ? "" : `  — ${JSON.stringify(detalle).slice(0, 300)}`}`);
};

const usdEur = 2;
const rates = { usd: 950.0484, eur: 1100 };
const cat = {
  productos: [
    { id: "11111111-1111-1111-1111-111111111111", name: "Vans Hilary", stock: 5 },
    { id: "22222222-2222-2222-2222-222222222222", name: "Vans Old Skool", stock: 2 },
    { id: "33333333-3333-3333-3333-333333333333", name: "Harina PAN", stock: 40 },
    { id: "44444444-4444-4444-4444-444444444444", name: "Harina Juana", stock: 10 },
  ],
  monedas: ["USD", "EUR"],
  rates,
  clientes: [
    { id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", name: "Jesús Pérez" },
    { id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", name: "Jesús Gómez" },
    { id: "cccccccc-cccc-cccc-cccc-cccccccccccc", name: "María Rodríguez" },
  ],
};
const catalogoVans = { unitPrice: 75, unitCost: 45, stock: 5, supplier: "Distribuidora Caracas" };

// Since 2026-12-30 an amount with no currency is held and asked («Siempre preguntar»), and ONE
// product alike is asked too («Preguntar siempre»). The cases below were written for a message that
// said «$» and a shopkeeper who taps «Es este»: `sumar` says both. The new behaviour is tested below,
// with `C.sumarALaTarjeta` called as it comes.
const conUSD = (e) => (e.venta && e.venta.moneda === undefined ? { ...e, venta: { ...e.venta, moneda: "USD" } } : e);
const elegir = (t, k) => {
  let out = t;
  out.lineas.forEach((l, i) => {
    if (C.sinNombrar(l) && l.opciones.length === 1) out = C.elegirProducto(out, i, k.productos.find((x) => x.id === l.opciones[0].id));
  });
  return out;
};
const sumar = (t, e, k = cat) => elegir(C.sumarALaTarjeta(t, conUSD(e), k, usdEur), k);

// ── V1: the capture, then the product's photo, then the text. One sale.
const captura = { monto: 19000.968, moneda: "VES", referencia: "89248772", banco: null, metodo: "pago móvil", fecha: "2026-12-29", hora: "3:38 p. m." };
let t = sumar(C.tarjetaVacia("USD"), { fotos: [{ path: "o/chat/1.jpg", kind: "pago" }], pagoLeido: captura });
check("V1 · 1 la captura sola: sin producto, la tarjeta todavía no se dibuja", !C.todasNombradas(t) && t.pagos.length === 1 && t.pagos[0].metodo === "mobile_payment" && t.pagos[0].bs === 19000.968, t);
check("V1 · 1 lo que falta es el producto", C.cuentas(t, usdEur, rates).faltan[0]?.startsWith("¿Qué vendiste?"), C.cuentas(t, usdEur, rates).faltan);

const leido = { descripcion: "Unas zapatillas Vans", nombre: "Zapatillas Vans", busqueda: ["vans", "zapatillas"], texto: null, venta: null };
t = sumar(t, { fotos: [{ path: "o/chat/2.jpg", kind: "producto" }], productoLeido: leido });
const opciones = t.lineas[0]?.opciones.map((o) => o.name) ?? [];
check("V1 · 2 la foto del producto: se parecen Vans Hilary y Vans Old Skool, ninguno elegido", t.lineas.length === 1 && !t.lineas[0].productId && opciones.includes("Vans Hilary") && opciones.includes("Vans Old Skool") && !opciones.includes("Harina PAN"), opciones);

// «Vendido: vans Hillary / Talla: 36 / 55$ BCV cashea inicial 20$ pago móvil Leonardo / Ganancia: 13.25$», as the model reads it.
const dicho = validarIntencion({
  tipo: "venta",
  ventas_distintas: 1,
  venta: {
    productos: [{ nombre: "vans Hillary", cantidad: 1, precio: 55, precio_es: "unidad" }],
    cliente: null, pago: null, metodo: null, moneda: "USD",
    pagos: [{ metodo: "pago móvil", monto: 20 }, { metodo: "cashea", monto: null }],
    proveedor: "Leonardo", ganancia: 13.25, costo: null, comision: null, plazo_dias: null, cuotas: null,
    nota: "Talla: 36. Venta a tasa BCV.",
  },
});
check("V1 · 3 el modelo lee los dos pagos, el proveedor y la ganancia", dicho?.tipo === "venta" && dicho.venta.pagos?.length === 2 && dicho.venta.proveedor === "Leonardo" && dicho.venta.ganancia === 13.25 && !dicho.masDeUna, dicho);
t = sumar(t, { venta: dicho.venta });
t = { ...t, lineas: t.lineas.map((l) => C.conElCatalogo(l, catalogoVans)) };
let c = C.cuentas(t, usdEur, rates);
check("V1 · 3 «vans Hillary» con errata elige Vans Hilary", t.lineas[0].productId === cat.productos[0].id && t.lineas[0].nombre === "Vans Hilary", t.lineas[0]);
check("V1 · 3 precio $55,00, leído del chat, no el del catálogo", t.lineas[0].precio === 55 && t.lineas[0].precioDe === "chat", t.lineas[0]);
check("V1 · 3 pagos: Pago móvil $20,00 + Cashea $35,00 (el último lleva lo que falta)", c.montos[0] === 20 && c.montos[1] === 35 && t.pagos[1].metodo === "cashea", c.montos);
check("V1 · 3 los bolívares de la captura van al pago móvil, tal cual", t.pagos[0].bs === 19000.968 && t.pagos[1].bs === null, t.pagos);
check("V1 · 3 costo de esta venta: $55 − $13,25 = $41,75 (decisión «Costo de esta venta»)", c.lineas[0].costo === 41.75, c.lineas[0]);
check("V1 · 3 ganancia $13,25 · 32 % sobre el costo", c.ganancia === 13.25 && c.pct === 32, { g: c.ganancia, p: c.pct });
check("V1 · 3 proveedor Leonardo, dicho en el chat", t.lineas[0].proveedor === "Leonardo" && t.lineas[0].proveedorDe === "chat", t.lineas[0]);
check("V1 · 3 nota «Talla: 36. Venta a tasa BCV.»", t.nota === "Talla: 36. Venta a tasa BCV.", t.nota);
check("V1 · 3 lista para guardar, sin avisos (Bs. 19.000,968 = $20 a BCV)", c.listo && c.faltan.length === 0 && c.avisos.length === 0, { faltan: c.faltan, avisos: c.avisos });
const filasV1 = C.filasDeTarjeta(t, c, usdEur, rates);
const rot = (r) => filasV1.find((f) => f.rotulo === r);
check("V1 · filas en el orden del frame", filasV1.map((f) => f.rotulo).join("|") === "Producto|Precio|Pagos|Costo|Ganancia|Proveedor|Cliente|Nota|Fotos", filasV1.map((f) => f.rotulo));
check("V1 · Producto: «Del catálogo. Quedan 5; al guardar quedarán 4.»", rot("Producto")?.ayuda === "Del catálogo. Quedan 5; al guardar quedarán 4.", rot("Producto"));
check("V1 · Precio: rebaja de $20,00, −27 %", /En tu catálogo: \$75,00 \(rebaja de \$20,00, −27 %\)/.test(rot("Precio")?.ayuda ?? ""), rot("Precio"));
check("V1 · Pagos: «Pago móvil $20,00 + Cashea $35,00» y la captura cuadra ✓", rot("Pagos")?.valor === "Pago móvil $20,00 + Cashea $35,00" && /✓/.test(rot("Pagos")?.ayuda ?? "") && /Cashea te paga los \$35,00 después/.test(rot("Pagos")?.ayuda ?? ""), rot("Pagos"));
check("V1 · Ganancia: «$13,25 · 32 % sobre el costo»", rot("Ganancia")?.valor === "$13,25 · 32 % sobre el costo", rot("Ganancia"));
check("V1 · Cliente: «Venta de mostrador»; Fotos: «2 fotos»", rot("Cliente")?.valor === "Venta de mostrador" && rot("Fotos")?.valor === "2 fotos");

// ── V2: «fueron 50, le hice rebaja». The card is rebuilt; Cashea drops to what is missing.
const v1 = t;
t = sumar(t, { venta: { productos: [{ nombre: "", cantidad: null, precio: 50, precioEs: "unidad" }], quitar: null } });
c = C.cuentas(t, usdEur, rates);
check("V2 · el precio pasa a $50,00 sin nombrar el producto", t.lineas.length === 1 && t.lineas[0].precio === 50 && t.lineas[0].productId === cat.productos[0].id, t.lineas);
check("V2 · Cashea pasa a $30,00, lo que falta", c.montos[0] === 20 && c.montos[1] === 30, c.montos);
check("V2 · la ganancia escrita sigue fijando el costo: $41,75, ganancia $8,25 · 20 %", c.lineas[0].costo === 41.75 && c.ganancia === 8.25 && c.pct === 20, c);
check("V2 · la versión anterior no cambia (cada versión es su propio borrador)", v1.lineas[0].precio === 55);

// The text the grey card and the search read, and back.
const resumen = C.resumenDeTarjeta(t, c, usdEur);
const deVuelta = C.filasDelResumen(resumen);
check("V2/V4 · el resumen se lee de vuelta: Venta, Pagos, Ganancia", deVuelta[0]?.valor === "Vans Hilary × 1 · $50,00" && deVuelta[1]?.rotulo === "Pagos" && deVuelta[2]?.valor === "$8,25", deVuelta);

// ── The edges the form used to guard.
let p = sumar(C.tarjetaVacia("USD"), {
  venta: { productos: [{ nombre: "harina pan", cantidad: 2, precio: 3, precioEs: "unidad" }], pagos: [{ metodo: "efectivo", monto: 2 }, { metodo: "pago móvil", monto: 2 }] },
});
c = C.cuentas(p, usdEur, rates);
check("Dos pagos que no cuadran: no se puede guardar, y dice cuánto falta", !c.listo && c.faltan.some((f) => /Los pagos no cuadran\. .*faltan \$2,00/.test(f)), c.faltan);

p = sumar(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "harina pan", cantidad: 1, precio: 3000, precioEs: "unidad" }], moneda: "VES", metodo: "efectivo" } });
// Until 2026-12-30 it was dropped; now it is converted at the BCV rate and the payment keeps the Bs.
check("Un precio dicho en bolívares: el precio a tasa BCV ($3,16) y el pago con los Bs. 3.000 tal cual", p.lineas[0]?.precio === 3.16 && p.lineas[0].precioBs === 3000 && p.pagos[0]?.bs === 3000 && p.pagos[0].bsDelPrecio, { l: p.lineas[0], pagos: p.pagos });

p = sumar(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "harina", cantidad: 2, precio: 6, precioEs: "unidad" }], metodo: "efectivo" } });
check("«harina» con dos productos: pregunta cuál, no elige sola", !p.lineas[0].productId && p.lineas[0].opciones.length === 2 && !C.todasNombradas(p), p.lineas[0]);

p = sumar(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "Vans Hilary", cantidad: 2, precio: 150, precioEs: "dudoso" }], metodo: "efectivo" } });
c = C.cuentas(p, usdEur, rates);
check("D48 · «2 Vans en 150»: pregunta si es el total o cada uno", p.lineas[0].precio == null && p.lineas[0].precioDudoso === 150 && c.faltan.some((f) => /total de los 2 o cada uno/.test(f)), c.faltan);
p = C.elegirPrecio(p, 0, "total", usdEur);
check("D48 · «en total» deja $75,00 cada uno", p.lineas[0].precio === 75 && p.lineas[0].precioDudoso == null, p.lineas[0]);

p = sumar(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "Gorra roja de colección", cantidad: 1, precio: 12, precioEs: "unidad" }], metodo: "efectivo", costo: 7 } });
c = C.cuentas(p, usdEur, rates);
// V6 (owner's decision of 2026-12-29, «Igual que V6»): written, with nothing alike, it is no longer
// created on save without asking (D40); it waits for «Crear producto», and with a cost said, only that.
check("V6 · escrito y sin parecidos: no se crea solo al guardar, pregunta", !p.lineas[0].nuevo && !p.lineas[0].productId && p.lineas[0].dicho === "Gorra roja de colección" && p.lineas[0].dichoDe === "chat" && !C.todasNombradas(p) && !c.listo, { l: p.lineas[0], c });
check("V6 · con su costo dicho, «Venderlo sin crearlo» no se ofrece, y se dice por qué", !C.puedeVenderSinCrear(p, 0) && C.porQueHayQueCrearlo(p, 0) === "costo", p.lineas[0]);

p = sumar(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "Harina PAN", cantidad: 1, precio: 3, precioEs: "unidad" }], pago: "fiado", cliente: "Jesús" } });
c = C.cuentas(p, usdEur, rates);
check("Fiado a «Jesús» con dos Jesús: pregunta cuál, no se puede guardar", !p.cliente && p.clienteOpciones.length === 2 && !c.listo, p.clienteOpciones);
p = C.elegirCliente(p, cat.clientes[1]);
check("Fiado: elegido Jesús Gómez, plazo de 15 días, lista", C.cuentas(p, usdEur, rates).listo && p.plazoDias === 15, C.cuentas(p, usdEur, rates).faltan);

p = sumar(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "Harina PAN", cantidad: 1, precio: 3, precioEs: "unidad" }], metodo: "zapatos" } });
check("Un método que no existe se pregunta con sus palabras", C.cuentas(p, usdEur, rates).faltan.some((f) => f.includes("«zapatos»")), C.cuentas(p, usdEur, rates).faltan);
check("«cashea» no se lee como efectivo", C.metodoDicho("cashea", "USD") === "cashea" && C.metodoDicho("cash", "USD") === "cash");

p = sumar(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "Harina PAN", cantidad: 2, precio: 3, precioEs: "unidad" }, { nombre: "Vans Old Skool", cantidad: 1, precio: 70, precioEs: "unidad" }], metodo: "efectivo" } });
p = sumar(p, { venta: { productos: [], quitar: "vans old skool" } });
check("«quita las Vans»: sale de la venta", p.lineas.length === 1 && p.lineas[0].nombre === "Harina PAN", p.lineas.map((l) => l.nombre));

p = sumar(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "Harina PAN", cantidad: 1, precio: 3, precioEs: "unidad" }], metodo: "punto", comision: 0.5 } });
p = { ...p, lineas: p.lineas.map((l) => C.conElCatalogo(l, { unitPrice: 3, unitCost: 2, stock: 40, supplier: null })) };
c = C.cuentas(p, usdEur, rates);
check("Comisión dicha: se resta de la ganancia ($3 − $2 − $0,50)", c.ganancia === 0.5, c);

const bsMal = { ...captura, monto: 18000 };
p = sumar(C.tarjetaVacia("USD"), { pagoLeido: bsMal, venta: { productos: [{ nombre: "Vans Hilary", cantidad: 1, precio: 20, precioEs: "unidad" }] } });
c = C.cuentas(p, usdEur, rates);
// Since V10 (2026-12-30) a capture SHORT of the price, within 20 %, asks «¿Qué pasó?» instead of
// warning: frame `2874:43155`, «no corrige solo». One over the price still only warns (V11 is the change).
check("V10: una captura que no cubre el precio a tasa BCV para y pregunta", !c.listo && c.cobroCorto?.i === 0 && c.faltan.includes("El pago móvil no cubre el precio a tasa BCV. ¿Qué pasó?"), { f: c.faltan, cc: c.cobroCorto });
{
  const sobra = sumar(C.tarjetaVacia("USD"), { pagoLeido: { ...captura, monto: 19500 }, venta: { productos: [{ nombre: "Vans Hilary", cantidad: 1, precio: 20, precioEs: "unidad" }] } });
  const cs = C.cuentas(sobra, usdEur, rates);
  check("V10: una captura que sobra solo avisa, como antes", cs.listo && !cs.cobroCorto && cs.avisos.some((a) => /sobran Bs\./.test(a)), cs);
}
const vista = C.vistaAbierta(p, usdEur, rates, "2026-12-30");
check("Una captura de otro día avisa «no de hoy»", vista.abierta?.avisos[0]?.startsWith("La captura es del 29/12/2026, no de hoy"), vista.abierta?.avisos);

// The owner's photo of 2026-12-29: a bottle of rum, with no rum in the inventory. One loose word
// («botella» ~ «botellita») used to offer sandals and a sweet.
const ron = { descripcion: "Botella de ron añejo Santa Teresa Gran Reserva.", nombre: "Ron Santa Teresa Gran Reserva", busqueda: ["ron", "santa teresa", "botella", "ron añejo"], texto: null, venta: null };
const sinRon = [
  { id: "55555555-5555-5555-5555-555555555555", name: "Sandalias tipo Crocs azul marino con motivo Better Friends", stock: 3 },
  { id: "66666666-6666-6666-6666-666666666666", name: "Chiclesitos la botellita", stock: 20 },
];
check("Foto de un ron sin ron en el inventario: no ofrece sandalias ni chicles", C.parecidosDeLaFoto(ron, sinRon).length === 0, C.parecidosDeLaFoto(ron, sinRon));
const conRon = [...sinRon, { id: "77777777-7777-7777-7777-777777777777", name: "Ron Santa Teresa 1796", stock: 4 }];
check("Foto del ron con «Ron Santa Teresa 1796» en el inventario: lo ofrece, solo a él", JSON.stringify(C.parecidosDeLaFoto(ron, conRon).map((o) => o.name)) === JSON.stringify(["Ron Santa Teresa 1796"]), C.parecidosDeLaFoto(ron, conRon));
p = sumar(C.tarjetaVacia("USD"), { fotos: [{ path: "o/chat/3.jpg", kind: "producto" }], productoLeido: ron }, { ...cat, productos: sinRon });
check("Sin parecidos, la línea guarda el nombre leído para el botón «Crear»", p.lineas[0]?.dicho === "Ron Santa Teresa Gran Reserva" && !p.lineas[0].productId && p.lineas[0].opciones.length === 0, p.lineas[0]);
p = C.crearEnLaTarjeta(p, 0, p.lineas[0].dicho);
check("«Crear» deja la línea como producto nuevo y la tarjeta ya se dibuja", p.lineas[0].nuevo && C.todasNombradas(p), p.lineas[0]);

// ── V6 «Venderlo sin crearlo» (frame `2874:42986`, owner's decisions of 2026-12-29).
const gorra = { descripcion: "Gorra New Era negra de visera plana.", nombre: "Gorra New Era negra", busqueda: ["gorra", "new era"], texto: null, venta: null };
p = sumar(C.tarjetaVacia("USD"), { fotos: [{ path: "o/chat/g1.jpg", kind: "producto" }], productoLeido: gorra });
check("V6 · foto sin parecidos: la línea espera con el nombre y la descripción leídos", C.sinNombrar(p.lineas[0]) && p.lineas[0].dicho === "Gorra New Era negra" && p.lineas[0].dichoDe === "foto" && p.lineas[0].descripcion === "Gorra New Era negra de visera plana.", p.lineas[0]);
check("V6 · el único producto y sin costo: se ofrece «Venderlo sin crearlo»", C.puedeVenderSinCrear(p, 0) && C.porQueHayQueCrearlo(p, 0) === null);
p = sumar(p, { venta: { productos: [{ nombre: null, cantidad: 1, precio: 20, precioEs: "unidad" }], metodo: "efectivo" } });
p = C.venderSinCrear(p, 0);
c = C.cuentas(p, usdEur, rates);
check("V6 · «Venderlo sin crearlo»: la línea queda nombrada, sin producto ni «nuevo», y se puede guardar", p.lineas[0].sinCrear && !p.lineas[0].nuevo && !p.lineas[0].productId && p.lineas[0].nombre === "Gorra New Era negra" && C.todasNombradas(p) && c.listo && c.total === 20, { l: p.lineas[0], c });
const filasSin = C.filasDeTarjeta(p, c, usdEur, rates);
check("V6 · la tarjeta lo dice: «Venta sin producto: no se agrega a tu inventario.»", filasSin[0].valor === "Gorra New Era negra × 1" && filasSin[0].ayuda === "Venta sin producto: no se agrega a tu inventario.", filasSin[0]);
let p2 = sumar(p, { venta: { productos: [{ nombre: null, cantidad: null, precio: null }], costo: 12 } });
check("V6 · «me costó 12» después: vuelve a preguntar, ya sin «Venderlo sin crearlo»", !p2.lineas[0].sinCrear && C.sinNombrar(p2.lineas[0]) && !C.todasNombradas(p2) && C.porQueHayQueCrearlo(p2, 0) === "costo", p2.lineas[0]);
p2 = sumar(p, { venta: { productos: [{ nombre: "Harina PAN", cantidad: 1, precio: 3, precioEs: "unidad" }] } });
check("V6 · otro producto en la venta: la gorra vuelve a preguntar, solo «Crear producto»", p2.lineas.length === 2 && C.sinNombrar(p2.lineas[0]) && p2.lineas[0].dicho === "Gorra New Era negra" && C.porQueHayQueCrearlo(p2, 0) === "otros" && !C.puedeVenderSinCrear(p2, 0), p2.lineas.map((l) => [l.nombre, l.dicho, l.sinCrear]));
p2 = sumar(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "gorra New Era", cantidad: 1, precio: 20, precioEs: "unidad" }] } });
p2 = sumar(p2, { venta: { productos: [{ nombre: "Harina PAN", cantidad: 1, precio: 3, precioEs: "unidad" }] } });
check("V6 · «vendí una gorra New Era» y luego «y una harina PAN»: dos productos, la gorra no se renombra", p2.lineas.length === 2 && p2.lineas[0].dicho === "gorra New Era" && p2.lineas[1].productId === "33333333-3333-3333-3333-333333333333", p2.lineas.map((l) => [l.nombre, l.dicho]));
p2 = sumar(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "gorra New Era", cantidad: 1, precio: 20, precioEs: "unidad" }] } });
p2 = sumar(p2, { venta: { productos: [{ nombre: "la gorra", cantidad: null, precio: 25, precioEs: "unidad" }] } });
check("V6 · «la gorra a 25» sobre «gorra New Era»: el mismo producto, con su nombre completo y el precio nuevo", p2.lineas.length === 1 && p2.lineas[0].dicho === "gorra New Era" && p2.lineas[0].precio === 25, p2.lineas[0]);
p2 = sumar(C.tarjetaVacia("USD"), { fotos: [{ path: "o/chat/g2.jpg", kind: "producto" }], productoLeido: { ...gorra, nombre: null } });
p2 = sumar(p2, { venta: { productos: [{ nombre: "Vans Hilary", cantidad: 1, precio: 75, precioEs: "unidad" }] } });
check("Una foto sin nombre leído sigue tomando el nombre escrito después (V1)", p2.lineas.length === 1 && p2.lineas[0].productId === "11111111-1111-1111-1111-111111111111", p2.lineas.map((l) => [l.nombre, l.dicho]));
p2 = C.elegirProducto(C.venderSinCrear(p, 0), 0, { id: "99999999-9999-9999-9999-999999999999", name: "Gorra New Era negra", stock: null });
check("V6 · el producto creado en el formulario entra en la línea y deja de ser «sin crear»", p2.lineas[0].productId === "99999999-9999-9999-9999-999999999999" && !p2.lineas[0].sinCrear && p2.lineas[0].precio === 20, p2.lineas[0]);

// ── The owner's ron of 2026-12-29, saved as $949.000,00 with a capture of Bs. 1.900,00. Past 20 %
// from the price, the capture STOPS the card until «Sí, guardar así» (owner's decision, «Pregunta antes»).
const capRon = { monto: 1900, moneda: "VES", referencia: "000012843", banco: null, metodo: "pago móvil", fecha: "2026-12-29", hora: "12:14 p. m." };
p = sumar(C.tarjetaVacia("USD"), { pagoLeido: capRon, fotos: [{ path: "o/chat/r1.jpg", kind: "producto" }, { path: "o/chat/r2.jpg", kind: "pago" }], productoLeido: ron }, { ...cat, productos: sinRon });
p = C.crearEnLaTarjeta(p, 0, p.lineas[0].dicho);
p = { ...p, lineas: p.lineas.map((l) => ({ ...l, precio: 949000, precioDe: "chat" })) };
c = C.cuentas(p, usdEur, rates);
check("Ron: $949.000 con una captura de Bs. 1.900 NO se puede guardar", !c.listo && c.cuadreDudoso, c);
check("Ron: la tarjeta pregunta «¿Cobraste $949.000,00? La captura dice Bs. 1.900,0000, unos $2,00.»", c.faltan.some((f) => /^¿Cobraste \$949\.000,00\? La captura dice Bs\. 1\.900,0000, unos \$2,00\.$/.test(f)), c.faltan);
check("Ron: cada pago guarda la referencia de su captura", p.pagos[0]?.ref === "000012843", p.pagos);
const aceptada = { ...p, cuadreAceptado: C.claveDeCuadre(p, c.total) };
const ca = C.cuentas(aceptada, usdEur, rates);
check("«Sí, guardar así»: se puede guardar, y el aviso amarillo sigue", ca.listo && !ca.cuadreDudoso && ca.avisos.some((x) => /faltan Bs\./.test(x)), ca);
const otraVez = { ...aceptada, lineas: aceptada.lineas.map((l) => ({ ...l, precio: 900000 })) };
check("Aceptada y después cambia el precio: vuelve a preguntar", !C.cuentas(otraVez, usdEur, rates).listo && C.cuentas(otraVez, usdEur, rates).cuadreDudoso);
const bien = { ...p, lineas: p.lineas.map((l) => ({ ...l, precio: 2 })) };
check("El mismo ron a $2,00 con Bs. 1.900: cuadra, sin pregunta ni aviso", C.cuentas(bien, usdEur, rates).listo && !C.cuentas(bien, usdEur, rates).avisos.length, C.cuentas(bien, usdEur, rates));
const cerca = { ...p, lineas: p.lineas.map((l) => ({ ...l, precio: 2.3 })) };
// Until V10 this was «solo el aviso amarillo, se puede guardar» (owner's decision of 2026-12-29: within
// 20 % it stays a warning). V10's frame (`2874:43155`) displaces it for a capture SHORT of the price.
check("A $2,30 (13 % lejos, corta): V10 pregunta «¿Qué pasó?»", !C.cuentas(cerca, usdEur, rates).listo && C.cuentas(cerca, usdEur, rates).cobroCorto?.falta === 0.3, C.cuentas(cerca, usdEur, rates));

// ── «¿Es la misma venta o una nueva?»: what may be another sale.
const fotoPago = [{ path: "o/chat/x.jpg", kind: "pago" }];
const fotoProd = [{ path: "o/chat/y.jpg", kind: "producto" }];
check("Otra captura sobre una tarjeta que ya tiene captura: pregunta", C.puedeSerOtraVenta(p, fotoPago, capB0()));
check("Otra foto de producto sobre una tarjeta con producto: pregunta", C.puedeSerOtraVenta(p, fotoProd, null));
const soloProducto = { ...p, captura: null, pagos: [] };
check("La primera captura de una tarjeta con producto: es la misma venta, no pregunta (D86)", !C.puedeSerOtraVenta(soloProducto, fotoPago, capB0()));
const soloCaptura = sumar(C.tarjetaVacia("USD"), { pagoLeido: capRon, fotos: [{ path: "o/chat/r2.jpg", kind: "pago" }] });
check("El producto de una tarjeta que solo tiene la captura: es la misma venta, no pregunta (D86)", !C.puedeSerOtraVenta(soloCaptura, fotoProd, null));
function capB0() {
  return { monto: 949, moneda: "VES", referencia: "000012881", banco: null };
}

// ── Two captures for one sale (owner's decision of 2026-12-29). The ron card at $3,00 with
// Bs. 1.900 (A); a second capture of Bs. 950,05 (B) comes with another product photo.
const base = { ...bien, lineas: bien.lineas.map((l) => ({ ...l, precio: 3 })) };
const capB = { monto: 950.05, moneda: "VES", referencia: "000012881", banco: null, metodo: "pago móvil", fecha: "2026-12-29", hora: "3:01 p. m." };
const llegan = [{ path: "o/chat/r3.jpg", kind: "producto" }, { path: "o/chat/r4.jpg", kind: "pago" }];

let j = C.juntarCapturas(base, { fotos: llegan, pagoLeido: capB }, "vieja", rates, usdEur);
let q = sumar(j.base, { fotos: j.fotos, pagoLeido: j.pagoLeido });
check("«Solo Bs. 1.900»: un pago, Bs. 1.900 y su referencia; la foto de la otra captura no entra",
  q.pagos.length === 1 && q.pagos[0].bs === 1900 && q.pagos[0].ref === "000012843" && q.captura.referencia === "000012843" && !q.fotos.some((f) => f.path === "o/chat/r4.jpg") && q.fotos.some((f) => f.path === "o/chat/r3.jpg"), q);

j = C.juntarCapturas(base, { fotos: llegan, pagoLeido: capB }, "nueva", rates, usdEur);
q = sumar(j.base, { fotos: j.fotos, pagoLeido: j.pagoLeido });
check("«Solo Bs. 950,05»: un pago con los Bs. Y la referencia de la nueva, nunca mezclados; la foto vieja sale",
  q.pagos.length === 1 && q.pagos[0].bs === 950.05 && q.pagos[0].ref === "000012881" && q.captura.referencia === "000012881" && !q.fotos.some((f) => f.path === "o/chat/r2.jpg") && q.fotos.some((f) => f.path === "o/chat/r4.jpg"), q);

j = C.juntarCapturas(base, { fotos: llegan, pagoLeido: capB }, "sumar", rates, usdEur);
q = sumar(j.base, { fotos: j.fotos, pagoLeido: j.pagoLeido });
const cq = C.cuentas(q, usdEur, rates);
check("«Sumar los dos»: dos pagos, cada uno con sus Bs. y su referencia",
  q.pagos.length === 2 && q.pagos[0].bs === 1900 && q.pagos[0].ref === "000012843" && q.pagos[1].bs === 950.05 && q.pagos[1].ref === "000012881", q.pagos);
check("«Sumar los dos»: $2,00 + $1,00 = $3,00, cuadra y se puede guardar", JSON.stringify(cq.montos) === JSON.stringify([2, 1]) && cq.listo, cq);
check("«Sumar los dos»: las cuatro fotos se quedan", ["o/chat/r1.jpg", "o/chat/r2.jpg", "o/chat/r3.jpg", "o/chat/r4.jpg"].every((x) => q.fotos.some((f) => f.path === x)), q.fotos);
const corta = { ...base, lineas: base.lineas.map((l) => ({ ...l, precio: 2 })) };
j = C.juntarCapturas(corta, { fotos: llegan, pagoLeido: capB }, "sumar", rates, usdEur);
q = sumar(j.base, { fotos: j.fotos, pagoLeido: j.pagoLeido });
const cc = C.cuentas(q, usdEur, rates);
check("«Sumar los dos» con la venta en $2,00 y Bs. 2.850 recibidos: para y pregunta, nunca un pago de $0,00 callado",
  !cc.listo && cc.cuadreDudoso && cc.faltan.some((f) => /^¿Cobraste \$2,00\? Las capturas suman Bs\. 2\.850,0500, unos \$3,00\.$/.test(f)), cc.faltan);
j = C.juntarCapturas(base, { fotos: llegan, pagoLeido: capB }, "sumar", null, usdEur);
q = sumar(j.base, { fotos: j.fotos, pagoLeido: j.pagoLeido });
check("«Sumar los dos» sin tasa BCV: un solo pago con los Bs. de las dos", q.pagos.length === 1 && Math.abs(q.pagos[0].bs - 2850.05) < 0.001, q.pagos);

// ── 2026-12-30, the owner's DEV chat: a capture of Bs. 949, «Zapatos blancos», «949.000».
const zapatos = { ...cat, productos: [...cat.productos, { id: "88888888-8888-8888-8888-888888888888", name: "Zapatos deportivos color blanco estilo lona", stock: 1 }] };
let z = C.sumarALaTarjeta(C.tarjetaVacia("USD"), { fotos: [{ path: "o/chat/z.jpg", kind: "pago" }], pagoLeido: { ...capRon, monto: 949, referencia: "000012881" } }, zapatos, usdEur);
z = C.sumarALaTarjeta(z, { venta: { productos: [{ nombre: "Zapatos blancos", cantidad: null, precio: null, precioEs: null }], moneda: null } }, zapatos, usdEur);
check("«Zapatos blancos» con UN parecido: no lo elige, pregunta con ese producto (decisión «Preguntar siempre»)",
  !z.lineas[0].productId && z.lineas[0].opciones.length === 1 && z.lineas[0].opciones[0].id === "88888888-8888-8888-8888-888888888888" && z.lineas[0].dicho === "Zapatos blancos" && !C.todasNombradas(z), z.lineas[0]);
check("…y como es el único producto sin costo, se ofrece también «Venderlo sin crearlo»", C.puedeVenderSinCrear(z, 0));
const exacto = C.sumarALaTarjeta(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "Harina PAN", cantidad: 1, precio: 3, precioEs: "unidad" }], moneda: "USD" } }, cat, usdEur);
check("Aunque el nombre sea idéntico («Harina PAN»), pregunta", !exacto.lineas[0].productId && exacto.lineas[0].opciones.length === 1, exacto.lineas[0]);
z = C.sumarALaTarjeta(z, { venta: { productos: [{ nombre: null, cantidad: null, precio: 949000, precioEs: "unidad" }], moneda: null } }, zapatos, usdEur);
check("«949.000» sin moneda: no toca el precio, queda en espera de la pregunta", z.lineas[0].precio == null && C.montoSinMoneda(z) === 949000 && z.pagos[0].bs === 949, { l: z.lineas[0], m: z.montosSinMoneda });
const zBs = C.conMonedaElegida(z, "VES", zapatos, usdEur);
check("«Bs.»: el precio a tasa BCV ($998,90) y Bs. 949.000 tal cual en la tarjeta; ya no pregunta",
  zBs.lineas[0].precio === 998.9 && zBs.lineas[0].precioBs === 949000 && C.montoSinMoneda(zBs) == null && !zBs.montosSinMoneda, zBs.lineas[0]);
check("«Bs.» con la captura de Bs. 949: la captura no se pisa, y la tarjeta para por el 20 %", zBs.pagos[0].bs === 949 && C.cuentas(C.elegirProducto(zBs, 0, zapatos.productos[4]), usdEur, rates).cuadreDudoso, zBs.pagos);
const zUsd = C.conMonedaElegida(z, "LIBRO", zapatos, usdEur);
check("«$»: $949.000, como dijo, sin bolívares", zUsd.lineas[0].precio === 949000 && zUsd.lineas[0].precioBs == null, zUsd.lineas[0]);
let sinCap = C.sumarALaTarjeta(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "Gorra roja", cantidad: 2, precio: 38000, precioEs: "unidad" }], metodo: "pago móvil", moneda: "VES" } }, cat, usdEur);
check("Dicho en Bs. sin captura: el pago guarda el total tecleado (2 × Bs. 38.000 = Bs. 76.000)", sinCap.pagos[0].bs === 76000 && sinCap.pagos[0].metodo === "mobile_payment" && sinCap.lineas[0].precio === 40, { pagos: sinCap.pagos, l: sinCap.lineas[0] });
sinCap = C.sumarALaTarjeta(sinCap, { venta: { productos: [{ nombre: null, cantidad: null, precio: 45, precioEs: "unidad" }], moneda: "USD" } }, cat, usdEur);
check("…y si después dice «fueron 45$», los Bs. que puso el precio salen del pago", sinCap.lineas[0].precio === 45 && sinCap.pagos[0].bs == null, sinCap.pagos);
let dud = C.sumarALaTarjeta(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "Vans Hilary", cantidad: 2, precio: 190000, precioEs: "dudoso" }], moneda: "VES", metodo: "pago móvil" } }, cat, usdEur);
dud = C.elegirPrecio(dud, 0, "total", usdEur);
check("D48 en Bs. («2 Vans en 190.000 bs», «en total»): Bs. 95.000 c/u, $100,00, y el pago con Bs. 190.000", dud.lineas[0].precioBs === 95000 && dud.lineas[0].precio === 100 && dud.pagos[0].bs === 190000, { l: dud.lineas[0], p: dud.pagos });

check("Un método devuelto en código («mobile_payment») se entiende, no se pregunta", C.metodoDicho("mobile_payment", "USD") === "mobile_payment");

// What the words say, not the model.
const v = { productos: [], moneda: "USD" };
check("«949.000» sin símbolo: sin moneda aunque el modelo diga USD", C.conMonedaEscrita(v, "949.000").moneda === null);
check("«fueron 50$»: USD", C.conMonedaEscrita({ ...v, moneda: null }, "fueron 50$").moneda === "USD");
check("«949.000 bs»: VES aunque el modelo diga USD", C.conMonedaEscrita(v, "949.000 bs").moneda === "VES");
check("«en 20 euros»: EUR", C.conMonedaEscrita({ ...v, moneda: null }, "en 20 euros").moneda === "EUR");
check("«55$ BCV»: USD (D85)", C.conMonedaEscrita({ ...v, moneda: "VES" }, "55$ BCV").moneda === "USD");
check("«Zapatos blancos» no es pregunta; «¿cuántos me quedan?» y «a cómo vendo el arroz» sí",
  !C.esPregunta("Zapatos blancos") && C.esPregunta("¿cuántos zapatos me quedan?") && C.esPregunta("a cómo vendo el arroz") && C.esPregunta("cuantos quedan de harina"));

// ── V7 (frame `2874:43023`): a word that is a product's and a client's.
{
  const conHillary = { ...cat, clientes: [...cat.clientes, { id: "dddddddd-dddd-dddd-dddd-dddddddddddd", name: "Hillary Pérez" }, { id: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee", name: "Vanessa Ruiz" }] };
  const comoProducto = { productos: [{ nombre: "vans hillary", cantidad: 1, precio: 55, precioEs: "unidad" }], moneda: "USD", metodo: "pago móvil" };
  const d1 = C.dosLecturas(comoProducto, conHillary);
  check("V7: «vans hillary» con Vans Hilary y Hillary Pérez pregunta", d1?.palabra === "hillary" && d1.producto === "Vans Hilary" && d1.cliente.name === "Hillary Pérez", JSON.stringify(d1));
  const comoCliente = { productos: [{ nombre: "vans", cantidad: 1, precio: 55, precioEs: "unidad" }], cliente: "hillary", moneda: "USD" };
  const d2 = C.dosLecturas(comoCliente, conHillary);
  check("V7: el modelo la tomó como clienta: también pregunta", d2?.palabra === "hillary" && d2.producto === "Vans Hilary", JSON.stringify(d2));
  check("V7: sin una clienta con ese nombre no pregunta", C.dosLecturas(comoProducto, cat) === null);
  check("V7: «Vanessa» no hace dudar a «vans» (palabra entera, no un trozo)", C.dosLecturas({ productos: [{ nombre: "vans old skool", cantidad: 1, precio: 60 }], moneda: "USD" }, conHillary) === null);
  check("V7: sin un producto con esa palabra no pregunta", C.dosLecturas({ productos: [{ nombre: "gorra hillary", cantidad: 1, precio: 10 }], moneda: "USD" }, conHillary) === null);
  // Held: nothing of the message is on the card until he answers.
  const held = { ...C.sumarALaTarjeta(C.tarjetaVacia("USD"), { venta: null }, conHillary, usdEur), lecturaDudosa: d1 };
  check("V7: mientras pregunta, la tarjeta no tiene la venta", held.lineas.length === 0);
  const p = C.conLecturaElegida(held, "producto", conHillary, usdEur);
  check("V7 «El producto»: la línea busca «vans hillary» y no hay cliente", !p.lecturaDudosa && p.lineas[0]?.dicho === "vans hillary" && p.lineas[0].opciones.some((o) => o.name === "Vans Hilary") && !p.cliente, JSON.stringify(p.lineas[0]));
  const c = C.conLecturaElegida(held, "cliente", conHillary, usdEur);
  check("V7 «El cliente»: la venta es de Hillary Pérez y el producto vuelve a preguntarse («vans»)", c.cliente?.name === "Hillary Pérez" && C.sinNombrar(c.lineas[0]) && c.lineas[0].dicho === "vans", JSON.stringify({ cli: c.cliente, l: c.lineas[0]?.dicho }));
  const held2 = { ...held, lecturaDudosa: d2 };
  const p2 = C.conLecturaElegida(held2, "producto", conHillary, usdEur);
  check("V7 «El producto» cuando el modelo la tomó como clienta: «vans hillary», sin cliente", p2.lineas[0]?.dicho === "vans hillary" && !p2.cliente && !p2.clienteDicho, JSON.stringify({ d: p2.lineas[0]?.dicho, c: p2.clienteDicho }));
  const soloHillary = C.conLecturaElegida({ ...held, lecturaDudosa: { ...d1, venta: { ...comoProducto, productos: [{ nombre: "hillary", cantidad: 1, precio: 55 }] } } }, "cliente", conHillary, usdEur);
  check("V7 «El cliente» sin nada más dicho: la línea queda sin producto, para preguntar qué se vendió", soloHillary.cliente?.name === "Hillary Pérez" && C.sinNombrar(soloHillary.lineas[0]) && !soloHillary.lineas[0].dicho);
}

// ── V9 (frame `2874:43090`, D86): brought from a colleague, and what is owed to him.
{
  const dicho = { productos: [{ nombre: "vans hilary", cantidad: 1, precio: 55, precioEs: "unidad" }], moneda: "USD", metodo: "efectivo", proveedor: "Leonardo", costo: 40, deOtroLado: true, nota: "Talla: 38." };
  let v9 = C.sumarALaTarjeta(C.tarjetaVacia("USD"), { venta: dicho }, cat, usdEur);
  check("V9: «se las busqué a Leonardo» marca la línea y aún pregunta cuál es", v9.lineas[0]?.deOtroLado === true && C.sinNombrar(v9.lineas[0]) && v9.lineas[0].opciones.some((o) => o.name === "Vans Hilary"), JSON.stringify(v9.lineas[0]));
  v9 = C.elegirProducto(v9, 0, cat.productos[0]);
  v9 = { ...v9, lineas: [C.conElCatalogo(v9.lineas[0], catalogoVans)] };
  const l = v9.lineas[0];
  check("V9: elegido, sigue de otro lado, con el costo y el proveedor dichos (no los del catálogo)", l.deOtroLado && l.costo === 40 && l.proveedor === "Leonardo" && l.proveedorDe === "chat", JSON.stringify(l));
  let c9 = C.cuentas(v9, usdEur, rates);
  check("V9: ganancia $15,00 · 38 % sobre el costo", c9.ganancia === 15 && c9.pct === 38, { g: c9.ganancia, p: c9.pct });
  check("V9: «¿Ya le pagaste los $40,00 a Leonardo?» frena el guardado", c9.faltan.includes("¿Ya le pagaste los $40,00 a Leonardo?") && !c9.listo, c9.faltan);
  check("V9: sin aviso de inventario (no sale de su estante)", !c9.avisos.some((a) => a.includes("inventario")), c9.avisos);
  const f9 = C.filasDeTarjeta(v9, c9, usdEur, rates);
  const fila = (r) => f9.find((f) => f.rotulo === r);
  check("V9: Producto «No se descuenta de tu inventario: lo trajiste de Leonardo.»", fila("Producto")?.ayuda === "No se descuenta de tu inventario: lo trajiste de Leonardo.", fila("Producto"));
  check("V9: Costo «Lo que te cobró Leonardo. Solo en esta venta.»", fila("Costo")?.ayuda === "Lo que te cobró Leonardo. Solo en esta venta.", fila("Costo"));
  check("V9: Proveedor Leonardo sin «Cambia el proveedor en tu catálogo» (no lo cambia)", fila("Proveedor")?.valor === "Leonardo" && !fila("Proveedor")?.ayuda, fila("Proveedor"));
  // Typed instead of tapped (owner's request of 2026-12-30).
  const escrita = (x) => C.respuestaDeDeudaEscrita(x);
  const frasesDebe = ["le debo", "Le debo $40", "todavía le debo", "no", "aún no", "no le he pagado", "no se lo he pagado todavía", "se lo debo a Leonardo", "quedé debiendo"];
  const frasesPagada = ["ya le pagué", "Sí, ya le pagué los 40", "sí", "ya", "le pagué", "ya está pagado", "pagado", "ya se lo pagué"];
  const frasesNada = ["sí, guárdala", "¿cuánto le debo a Leonardo?", "fueron 2, le debo", "vendí otra vans", "el precio fue 50", "cuánto le debo"];
  check("V9: «le debo» escrito contesta «debe»", frasesDebe.every((x) => escrita(x) === "debe"), frasesDebe.filter((x) => escrita(x) !== "debe"));
  check("V9: «ya le pagué» escrito contesta «pagada»", frasesPagada.every((x) => escrita(x) === "pagada"), frasesPagada.filter((x) => escrita(x) !== "pagada"));
  check("V9: una pregunta o un cambio no contestan la deuda", frasesNada.every((x) => escrita(x) === null), frasesNada.filter((x) => escrita(x) !== null));
  const ds = C.deudasDeTarjeta(v9, usdEur);
  check("V9: una deuda, $40,00 a Leonardo", ds.length === 1 && ds[0].monto === 40 && ds[0].proveedor === "Leonardo" && ds[0].respuesta === null, ds);
  const debe = C.contestarDeuda(v9, ds[0].clave, "debe");
  const cd = C.cuentas(debe, usdEur, rates);
  check("V9 «Le debo»: ya se puede guardar, y la tarjeta dice «Le debes $40,00 a Leonardo»", cd.listo && C.filasDeTarjeta(debe, cd, usdEur, rates).some((f) => f.rotulo === "Le debes" && f.valor === "$40,00 a Leonardo"), cd.faltan);
  const pagada = C.contestarDeuda(v9, ds[0].clave, "pagada");
  check("V9 «Ya le pagué»: se puede guardar y no queda deuda", C.cuentas(pagada, usdEur, rates).listo && C.deudasDeTarjeta(pagada, usdEur)[0].respuesta === "pagada");
  const dos = { ...v9, lineas: [{ ...l, cantidad: 2 }] };
  check("V9: dos unidades a $40 son $80,00 de deuda", C.deudasDeTarjeta(dos, usdEur)[0]?.monto === 80);
  const sinCosto = { ...v9, lineas: [{ ...l, costo: null, costoDe: null, costoCatalogo: null }] };
  check("V9: sin costo dicho no hay pregunta de deuda (nada que deber)", C.deudasDeTarjeta(sinCosto, usdEur).length === 0);
  const delCatalogo = { ...v9, lineas: [{ ...l, proveedorDe: "catalogo", proveedor: "Distribuidora Caracas" }] };
  check("V9: el proveedor del catálogo no es a quien se le debe", C.deudasDeTarjeta(delCatalogo, usdEur).length === 0);
  const normal = { ...v9, lineas: [{ ...l, deOtroLado: false, stock: 0 }] };
  check("V9: una venta normal sigue avisando del inventario y no pregunta deuda", C.cuentas(normal, usdEur, rates).avisos.some((a) => a.includes("inventario")) && C.deudasDeTarjeta(normal, usdEur).length === 0);
  // V5's «Lo traje de otro lado» and «Ninguno».
  const v5 = C.sumarALaTarjeta(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "vans", cantidad: 1, precio: 55, precioEs: "unidad" }], moneda: "USD" } }, cat, usdEur);
  const ol = C.traerDeOtroLado(v5, 0);
  check("V5 «Lo traje de otro lado»: mismas opciones, ahora de otro lado", ol.lineas[0].deOtroLado && ol.lineas[0].opciones.length === v5.lineas[0].opciones.length && C.sinNombrar(ol.lineas[0]));
  const ni = C.ningunoDeEstos(ol, 0);
  check("V5 «Ninguno»: sin opciones, para crear o vender sin crear, y sigue de otro lado", ni.lineas[0].deOtroLado && ni.lineas[0].opciones.length === 0 && ni.lineas[0].dicho === "vans");
  const leidaDeOtroLado = validarIntencion({ tipo: "venta", ventas_distintas: 1, venta: { productos: [{ nombre: "vans", cantidad: 1, precio: 55 }], de_otro_lado: true, nota: null } });
  check("El modelo: «de_otro_lado» true pasa; cualquier otra cosa no", leidaDeOtroLado?.venta?.deOtroLado === true && validarIntencion({ tipo: "venta", ventas_distintas: 1, venta: { productos: [{ nombre: "vans", cantidad: 1, precio: 55 }], de_otro_lado: "sí", nota: null } })?.venta?.deOtroLado === false);
  const pregunta = validarIntencion({ tipo: "deuda_proveedor", proveedor_buscado: "Leonardo" });
  check("V16: «deuda_proveedor» con su proveedor", pregunta?.tipo === "deuda_proveedor" && pregunta.proveedor === "Leonardo", pregunta);
}

// ── V10, V10b, V10c: «La captura no cuadra con la tasa BCV», with the frames' own figures. ──
{
  const cap = { ...captura, monto: 52000 };
  const v10 = sumar(C.tarjetaVacia("USD"), { pagoLeido: cap, venta: { productos: [{ nombre: "Vans Hilary", cantidad: 1, precio: 55, precioEs: "unidad" }] } });
  const c10 = C.cuentas(v10, usdEur, rates);
  const cc = c10.cobroCorto;
  check("V10: $55 con Bs. 52.000,0000: faltan $0,27 y vale $54,73", cc && cc.enLibro === 54.73 && cc.falta === 0.27 && !c10.listo, cc);
  const pago10 = C.filasDeTarjeta(v10, c10, usdEur, rates).find((f) => f.rotulo === "Pago");
  check("V10: la fila Pago, como el frame", pago10?.valor === "Pago móvil $55,00" && pago10.ayuda === "Recibiste Bs. 52.000,0000; a tasa BCV (950,0484) eran Bs. 52.252,6620: faltan Bs. 252,6620 ($0,27).", pago10);
  check("V10: la rebaja se ofrece con un producto", C.rebajaPosible(v10, c10, usdEur));
  const reb = C.conRebaja(v10, c10, usdEur, 0);
  const cr = C.cuentas(reb, usdEur, rates);
  check("V10 «Fue una rebaja»: precio $54,73, ya se puede guardar", reb.lineas[0].precio === 54.73 && cr.listo && !cr.cobroCorto, { p: reb.lineas[0].precio, f: cr.faltan });
  // Owner's decision of 2026-12-30: with several products the card asks which one took the rebaja.
  // Vans $55 + medias $5 = $60, the capture worth $59,50 (at 950,0484: Bs. 56.527,8798).
  const dos = { ...v10, lineas: [v10.lineas[0], { ...v10.lineas[0], nombre: "Medias", productId: "33333333-3333-3333-3333-333333333333", precio: 5, cantidad: 1 }], pagos: [{ ...v10.pagos[0], bs: 56527.88 }] };
  const cdos = C.cuentas(dos, usdEur, rates);
  const ops = C.lineasParaRebaja(dos, cdos, usdEur);
  check("Rebaja con dos productos: faltan $0,50 y se puede en los dos", cdos.cobroCorto?.falta === 0.5 && ops.length === 2 && ops[0].precio === 54.5 && ops[1].precio === 4.5, { cc: cdos.cobroCorto, ops });
  check("Rebaja con dos productos: sin elegir no se aplica", C.conRebaja(dos, cdos, usdEur) === null);
  const preg = C.pidiendoLaRebaja(dos);
  check("Rebaja con dos productos: pregunta «¿A cuál producto le rebajaste $0,50?»", C.cuentas(preg, usdEur, rates).faltan.includes("¿A cuál producto le rebajaste $0,50?"), C.cuentas(preg, usdEur, rates).faltan);
  const enMedias = C.conRebaja(preg, C.cuentas(preg, usdEur, rates), usdEur, 1);
  const cm = C.cuentas(enMedias, usdEur, rates);
  check("Rebaja en las medias: $4,50, las Vans siguen a $55,00, total $59,50 y se puede guardar", enMedias.lineas[1].precio === 4.5 && enMedias.lineas[0].precio === 55 && cm.total === 59.5 && cm.listo && !enMedias.pidiendoRebaja, { t: cm.total, f: cm.faltan });
  const caro = { ...dos, pagos: [{ ...dos.pagos[0], bs: 51000 }] };
  const ccaro = C.cuentas(caro, usdEur, rates);
  check("Si falta más de lo que vale un producto, ese no se ofrece", C.lineasParaRebaja(caro, ccaro, usdEur).map((o) => o.k).join() === "0", { cc: ccaro.cobroCorto, ops: C.lineasParaRebaja(caro, ccaro, usdEur) });
  const tres = { ...v10, lineas: [{ ...v10.lineas[0], cantidad: 3, precio: 55 / 3 }] };
  check("V10: 3 unidades que no parten en céntimos tampoco", !C.rebajaPosible(tres, C.cuentas(tres, usdEur, rates), usdEur));
  const fia = C.conDiferenciaFiada(v10, 0);
  const cf = C.cuentas(fia, usdEur, rates);
  check("V10 «Me debe la diferencia»: fiado, la captura es el abono, y pide el cliente", fia.pago === "fiado" && fia.pagos.length === 0 && fia.abono?.bs === 52000 && C.montoDelAbono(fia, rates, usdEur) === 54.73 && cf.faltan.includes("¿A quién se lo fiaste?"), cf.faltan);
  const conCli = C.elegirCliente(fia, { id: "cccccccc-cccc-cccc-cccc-cccccccccccc", name: "María Rodríguez" });
  const fAbono = C.filasDeTarjeta(conCli, C.cuentas(conCli, usdEur, rates), usdEur, rates).find((f) => f.rotulo === "Abonó");
  check("El fiado enseña lo que abonó y lo que queda", fAbono?.valor === "Pago móvil $54,73" && /Queda debiendo \$0,27\./.test(fAbono.ayuda ?? "") && C.cuentas(conCli, usdEur, rates).listo, fAbono);
  const pide = C.pidiendoLaTasa(v10, 0);
  const cp = C.cuentas(pide, usdEur, rates);
  const pagoP = C.filasDeTarjeta(pide, cp, usdEur, rates).find((f) => f.rotulo === "Pago");
  check("V10b: pregunta «¿A qué tasa cobraste?» y la fila dice solo lo recibido", cp.faltan.includes("¿A qué tasa cobraste?") && pagoP?.valor === "Pago móvil · Bs. 52.000,0000" && pagoP.ayuda === "Recibiste Bs. 52.000,0000.", { f: cp.faltan, pagoP });
  check("V10b: la tasa de la captura es 945,4545", C.tasaDeLaCaptura(cp, cp.montos) === 945.4545 && C.formatTasa(945.4545) === "945,4545");
  check("V10b: sin «Guardar venta» mientras pregunta", C.vistaAbierta(pide, usdEur, rates).abierta?.sinGuardar === true);
  const usada = C.conTasa(pide, 0, 945.45);
  const cu = C.cuentas(usada, usdEur, rates);
  const pagoU = C.filasDeTarjeta(usada, cu, usdEur, rates).find((f) => f.rotulo === "Pago");
  check("V10c: a 945,45 cuadra: se puede guardar, nota «Venta a tasa 945,45.»", cu.listo && !cu.cobroCorto && usada.nota === "Venta a tasa 945,45." && usada.pagos[0].bs === 52000, { f: cu.faltan, nota: usada.nota });
  check("V10c: la fila Pago, como el frame", pagoU?.valor === "Pago móvil $55,00" && pagoU.ayuda === "Bs. 52.000,0000 a la tasa que pusiste: 945,45. BCV hoy: 950,0484.", pagoU);
  check("V10c: otra tasa cambia la nota, no la duplica", C.conTasa(usada, 0, 946).nota === "Venta a tasa 946,00.");
  check("V10c: «Venta a tasa BCV.» sale de la nota", C.conTasa({ ...pide, nota: "Talla: 36. Venta a tasa BCV." }, 0, 945.45).nota === "Talla: 36. Venta a tasa 945,45.");
  const corta = C.conTasa(pide, 0, 949);
  check("V10c: una tasa que tampoco cubre vuelve a preguntar, «a la tasa que pusiste»", C.cuentas(corta, usdEur, rates).faltan.includes("El pago móvil no cubre el precio a la tasa que pusiste. ¿Qué pasó?"));
  const lecturas = [["945,45", 945.45], ["945.45", 945.45], ["a 945,45", 945.45], ["tasa 945,45 bs", 945.45], ["cobré a 945,45", 945.45], ["1.020,5", 1020.5], ["950.048", 950.048], ["a 55", null], ["fueron 2", null], ["945,45 y el precio 50", null]];
  const mal = lecturas.filter(([t, n]) => C.leerTasa(t, 950.0484) !== n);
  check("leerTasa: lee la tasa escrita y no confunde un precio", mal.length === 0, mal.map(([t]) => [t, C.leerTasa(t, 950.0484)]));
  const dosPagos = { ...v10, pagos: [{ ...v10.pagos[0], monto: 30 }, { metodo: "cash", dicho: null, monto: null, bs: null }] };
  check("V10: con dos pagos no pregunta (sigue el aviso de antes)", !C.cuentas(dosPagos, usdEur, rates).cobroCorto);
}

// ── V11 «El vuelto» (frame `2874:43214`): «… 15$, me pagó con 20 en efectivo y le di el vuelto en bolívares».
{
  const venta = (extra) => sumar(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "Vans Hilary", cantidad: 1, precio: 15, precioEs: "unidad" }], moneda: "USD", metodo: "efectivo", ...extra } });
  const v11 = C.elegirProducto(venta({ recibido: 20, vueltoEn: "VES" }), 0, cat.productos[0]);
  const c11 = C.cuentas(v11, usdEur, rates);
  const pago = C.filasDeTarjeta(v11, c11, usdEur, rates).find((f) => f.rotulo === "Pago");
  check("V11: el pago es lo que quedó en caja ($15,00)", c11.montos[0] === 15 && c11.listo && c11.vuelto?.monto === 5, { m: c11.montos, v: c11.vuelto, f: c11.faltan });
  // The change in the currency it went back in (owner, 2026-12-30), not the frame's dollars first.
  check("V11: la fila Pago, con el vuelto en bolívares", pago?.valor === "Efectivo $15,00" && pago.ayuda === "Te dio $20,00 y le diste Bs. 4.750,2420 de vuelto ($5,00 a tasa BCV). Se anota lo que quedó en tu caja: $15,00.", pago);
  check("V11: la nota de la venta guardada lleva el vuelto en bolívares", C.notaDelVuelto(v11, c11, usdEur, rates) === "Te dio $20,00 y le diste Bs. 4.750,2420 de vuelto ($5,00 a tasa BCV).");
  const enEuros = C.elegirProducto(venta({ recibido: 20, vueltoEn: "EUR" }), 0, cat.productos[0]);
  check("V11: vuelto en euros, en euros", C.notaDelVuelto(enEuros, C.cuentas(enEuros, usdEur, rates), usdEur, rates) === "Te dio $20,00 y le diste €4,32 de vuelto ($5,00 a tasa BCV).", C.notaDelVuelto(enEuros, C.cuentas(enEuros, usdEur, rates), usdEur, rates));
  const enPesos = C.elegirProducto(venta({ recibido: 20, vueltoEn: "COP" }), 0, cat.productos[0]);
  check("V11: vuelto en pesos, sin tasa: la cifra del libro y la moneda", C.notaDelVuelto(enPesos, C.cuentas(enPesos, usdEur, rates), usdEur, rates) === "Te dio $20,00 y le diste $5,00 de vuelto en pesos.");
  const enDolares = C.elegirProducto(venta({ recibido: 20, vueltoEn: "USD" }), 0, cat.productos[0]);
  const cd = C.cuentas(enDolares, usdEur, rates);
  check("V11: vuelto en dólares, sin bolívares", C.filasDeTarjeta(enDolares, cd, usdEur, rates).find((f) => f.rotulo === "Pago")?.ayuda === "Te dio $20,00 y le diste $5,00 de vuelto. Se anota lo que quedó en tu caja: $15,00.");
  const menos = C.elegirProducto(venta({ recibido: 10, vueltoEn: null }), 0, cat.productos[0]);
  const cm = C.cuentas(menos, usdEur, rates);
  // Less than the price asks, as V10 (owner, 2026-12-30: «Puede ser un fiado o una venta de contado con descuento»).
  check("Pagó menos: pregunta «¿Qué pasó?», sin «Cobré a otra tasa»", !cm.vuelto && !cm.listo && cm.cobroCorto?.origen === "recibido" && cm.cobroCorto.falta === 5 && cm.faltan.includes("Te dio $10,00 y el total es $15,00. ¿Qué pasó?"), cm);
  const rebM = C.conRebaja(menos, cm, usdEur, 0);
  check("Pagó menos, «Fue una rebaja»: precio $10,00 y se puede guardar", rebM.lineas[0].precio === 10 && C.cuentas(rebM, usdEur, rates).listo, C.cuentas(rebM, usdEur, rates).faltan);
  const fiaM = C.elegirCliente(C.conDiferenciaFiada(menos, 0, cm.cobroCorto.enLibro), { id: "cccccccc-cccc-cccc-cccc-cccccccccccc", name: "María Rodríguez" });
  const cfm = C.cuentas(fiaM, usdEur, rates);
  check("Pagó menos, «Me debe la diferencia»: fiado con abono de $10,00", fiaM.pago === "fiado" && C.montoDelAbono(fiaM, rates, usdEur) === 10 && cfm.listo && !fiaM.vuelto, cfm.faltan);
  const exacto = C.elegirProducto(venta({ recibido: 15, vueltoEn: null }), 0, cat.productos[0]);
  check("V11: pagó justo: ni vuelto ni aviso", !C.cuentas(exacto, usdEur, rates).vuelto && !C.cuentas(exacto, usdEur, rates).avisos.some((a) => a.startsWith("Dijiste")));
  const fiado = { ...v11, pago: "fiado" };
  check("V11: en un fiado no hay vuelto", !C.cuentas(fiado, usdEur, rates).vuelto);
  const leida = validarIntencion({ tipo: "venta", ventas_distintas: 1, venta: { productos: [{ nombre: "gorra new era", cantidad: 1, precio: 15 }], metodo: "efectivo", recibido: 20, vuelto_en: "VES", nota: null } });
  check("El modelo: «recibido» y «vuelto_en» pasan; otro valor no", leida?.venta?.recibido === 20 && leida.venta.vueltoEn === "VES" && validarIntencion({ tipo: "venta", ventas_distintas: 1, venta: { productos: [{ nombre: "gorra", cantidad: 1, precio: 15 }], recibido: "veinte", vuelto_en: "bolos", nota: null } })?.venta?.vueltoEn === null);
}

// ── V12 (frame `2874:43263`): the link of a repeated capture names when that sale was.
{
  const hoy = T.capturaRepetida("89248772", "las 3:42 p. m.", true, null);
  check("V12: el aviso, como el frame", hoy === "Esa captura (ref. 89248772) ya está en la venta de contado de las 3:42 p. m. ¿Es otra venta?", hoy);
  check("V12: «Ver venta de las 3:42 p. m.»", T.verVentaRepetida(hoy) === "Ver venta de las 3:42 p. m.", T.verVentaRepetida(hoy));
  check("V12: otro día, «Ver venta del 27/12»", T.verVentaRepetida(T.capturaRepetida("1", "el 27/12", false, "Ender Pacheco")) === "Ver venta del 27/12");
  check("V12: otro mensaje deja «Ver venta»", T.verVentaRepetida("Venta guardada.\nVans × 1.") === null);
}

// ── V13 «Dos ventas en un mensaje» (frame `2874:43312`, owner's decisions of 2026-12-30).
{
  const venta = (nombre, precio, extra = {}) => ({ productos: [{ nombre, cantidad: 1, precio, precio_es: "total" }], cliente: null, metodo: "efectivo", moneda: "USD", nota: null, ...extra });
  const dos = validarIntencion({ tipo: "venta", ventas_distintas: 2, venta: venta("vans", 55, { cliente: "María" }), otras_ventas: [venta("gorra", 15, { cliente: "José" })] });
  check("V13: el modelo trae la segunda venta aparte", dos?.tipo === "venta" && dos.masDeUna && dos.otras?.length === 1 && dos.otras[0].productos[0].nombre === "gorra" && dos.otras[0].cliente === "José" && dos.sobran === 0, dos);
  const seis = validarIntencion({ tipo: "venta", ventas_distintas: 6, venta: venta("a", 1), otras_ventas: ["b", "c", "d", "e", "f"].map((n) => venta(n, 1)) });
  check("V13: hasta 5 tarjetas; la sexta se cuenta como sobrante", seis?.otras?.length === 4 && seis.sobran === 1, seis);
  const sinProducto = validarIntencion({ tipo: "venta", ventas_distintas: 2, venta: venta("a", 1), otras_ventas: [{ productos: [], cliente: "Ana", nota: null }] });
  check("V13: una «otra venta» sin producto no arma tarjeta", sinProducto?.otras?.length === 0);

  const armar = (nombre, precio, cliente, n) => {
    let t = sumar(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre, cantidad: 1, precio, precioEs: "total" }], moneda: "USD", metodo: "efectivo" } });
    t = C.elegirProducto(t, 0, { id: `00000000-0000-0000-0000-00000000000${n}`, name: nombre, stock: 6 });
    t = C.elegirCliente(t, cliente);
    return { ...t, lote: { id: "lote-1", n, de: 2 } };
  };
  const maria = armar("Vans Hilary", 55, { id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", name: "María Rodríguez" }, 1);
  const jose = armar("Gorra New Era", 15, { id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", name: "José Pérez" }, 2);
  const filasM = C.filasDelLote(maria, C.cuentas(maria, usdEur, rates), usdEur);
  check("V13: las tres filas del frame", JSON.stringify(filasM.map((f) => [f.rotulo, f.valor])) === JSON.stringify([["Venta", "Vans Hilary × 1 · $55,00"], ["Pago", "Efectivo $55,00"], ["Cliente", "María Rodríguez"]]), filasM);
  const vista = C.vistaAbierta(jose, usdEur, rates);
  check("V13: la vista lleva «2 de 2» y se puede guardar", vista.abierta?.lote?.n === 2 && vista.abierta.lote.de === 2 && vista.abierta.listo, vista.abierta);
  const abiertas = [{ draftId: "m", tarjeta: maria }, { draftId: "j", tarjeta: jose }];
  check("V13: «la gorra fue en 20» va a la de José", C.tarjetaNombrada(abiertas, "la gorra fue en 20")?.draftId === "j");
  check("V13: «la de maria fue en 50» va a la de María (sin tilde)", C.tarjetaNombrada(abiertas, "la de maria fue en 50")?.draftId === "m");
  check("V13: «fue en 20» no nombra ninguna: pregunta", C.tarjetaNombrada(abiertas, "fue en 20") === null);
  const dosVans = [{ draftId: "m", tarjeta: maria }, { draftId: "x", tarjeta: { ...armar("Vans Old Skool", 60, { id: "cccccccc-cccc-cccc-cccc-cccccccccccc", name: "Pedro Gómez" }, 2) } }];
  check("V13: «las vans» con vans en las dos: pregunta", C.tarjetaNombrada(dosVans, "las vans fueron en 50") === null && C.tarjetaNombrada(dosVans, "las old skool en 50")?.draftId === "x");
  check("V13: textos", T.sonVentas(2) === "Son dos ventas. Revisa cada una:" && T.ventaDeLote(1, 2) === "Venta 1 de 2" && T.enCualVenta(["María", "José"]) === "¿En la venta de María o en la de José?" && T.armeLasPrimeras(1) === "Armé las primeras 5. Escríbeme la que falta.");
  check("V13: el recordatorio", T.teFaltaGuardar([{ quien: "José Pérez", resumen: "Gorra New Era × 1 · $15,00" }]) === "Te falta guardar la venta de José Pérez: Gorra New Era × 1 · $15,00." && T.teFaltaGuardar([{ quien: "José", resumen: "" }, { quien: "Pedro", resumen: "" }, { quien: "Ana", resumen: "" }]) === "Te faltan por guardar 3 ventas: la de José, la de Pedro y la de Ana.");
  const vm = C.vistaAbierta(maria, usdEur, rates), vj = C.vistaAbierta(jose, usdEur, rates), sola = C.vistaAbierta({ ...maria, lote: null }, usdEur, rates);
  check("V13: corregir una no apaga la otra; su propia versión sí; una venta sola apaga todo", !C.reemplaza(vj, vm) && C.reemplaza(vm, vm) && C.reemplaza(sola, vj));
}

// ── A client name that only looks like one is asked, not taken (owner, 2026-12-30, «Sí, arréglalo»).
{
  const k = { ...cat, clientes: [{ id: "dddddddd-dddd-dddd-dddd-dddddddddddd", name: "Mariela Guédez" }, { id: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee", name: "Ender Pacheco" }] };
  const venta = (cliente, pago) => sumar(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "Vans Hilary", cantidad: 1, precio: 55, precioEs: "total" }], metodo: "efectivo", cliente, pago } }, k);
  const maria = venta("María", null);
  const cm = C.cuentas(maria, usdEur, rates);
  const fila = C.filasDeTarjeta(maria, cm, usdEur, rates).find((f) => f.rotulo === "Cliente");
  check("Cliente parecido: «María» no se vuelve Mariela sola; pregunta", !maria.cliente && maria.clienteOpciones.length === 1 && cm.faltan.includes("¿«María» es Mariela Guédez?") && !cm.listo && fila?.valor === "«María»", { cm, fila });
  const ender = venta("Ender", null);
  check("Cliente exacto: «Ender» es Ender Pacheco sin preguntar", ender.cliente?.name === "Ender Pacheco" && C.cuentas(ender, usdEur, rates).listo);
  const mostrador = C.ningunCliente(maria);
  check("«Ninguno: venta de mostrador»: se guarda de mostrador", !mostrador.cliente && C.cuentas(mostrador, usdEur, rates).listo && C.filasDeTarjeta(mostrador, C.cuentas(mostrador, usdEur, rates), usdEur, rates).find((f) => f.rotulo === "Cliente")?.valor === "Venta de mostrador");
  const fiado = C.ningunCliente(venta("María", "fiado"));
  check("«Ninguno de estos» en un fiado: pide el cliente", C.cuentas(fiado, usdEur, rates).faltan.includes("No encontré a «María» en tus clientes. ¿A quién se lo fiaste?"), C.cuentas(fiado, usdEur, rates).faltan);
  const elegida = C.elegirCliente(maria, k.clientes[0]);
  check("Tocar «Mariela Guédez»: queda elegida", elegida.cliente?.name === "Mariela Guédez" && C.cuentas(elegida, usdEur, rates).listo);
}

// ── V17 (frame `2874:43474`): «me dio 20 y el resto el viernes», fiado or layaway. Owner's
// decisions of 2026-12-30: «Botones en la tarjeta» (retention), «lo que escribió, alerta el precio
// original pero manda el que escribió», «pregunta la fecha del día, sino especifica día propone a
// los 30 días». Today is Wednesday 2026-12-30 in every case.
{
  const D = await import("../lib/sales-chat/dates.ts");
  const { tipoDelTexto } = await import("../lib/sales-chat/understand.ts");
  const hoy = "2026-12-30";
  const casos = [
    ["el viernes", "2027-01-01"], ["mañana", "2026-12-31"], ["pasado mañana", "2027-01-01"], ["el 15", "2027-01-15"],
    ["15 de enero", "2027-01-15"], ["5/1", "2027-01-05"], ["fin de mes", "2026-12-31"], ["el miércoles", "2027-01-06"],
    ["el 31", "2026-12-31"], ["la semana que viene", null], ["31 de febrero", null], ["hoy", null], ["cuando pueda", null],
  ];
  const mal = casos.filter(([d, f]) => D.fechaDelDia(d, hoy) !== f).map(([d, f]) => [d, f, D.fechaDelDia(d, hoy)]);
  check("V17 · el día dicho a fecha (viernes, mañana, el 15, 15 de enero, 5/1, fin de mes; lo que no se lee, null)", mal.length === 0, mal);
  check("V17 · «viernes 1 de enero», con el año solo si es otro", D.fechaLarga("2027-01-01") === "viernes 1 de enero" && D.fechaLarga("2027-01-01", hoy) === "viernes 1 de enero de 2027" && D.fechaCorta("2027-01-01") === "1 ene");

  const dicha = { productos: [{ nombre: "vans", cantidad: 1, precio: 55, precioEs: "total" }], cliente: "María", pago: "fiado", metodo: null, moneda: "USD", nota: null, recibido: 20 };
  check("V17 · «me dio 20 y el resto el viernes»: dudoso, no fiado", tipoDelTexto("vendí unas vans en 55 a María, me dio 20 y el resto el viernes", dicha).pago === "dudoso");
  check("V17 · «…y se las llevó»: fiado", tipoDelTexto("vendí unas vans en 55 a María, me dio 20 y se las llevó, el resto el viernes", dicha).pago === "fiado");
  check("V17 · «le aparté unas vans»: apartado", tipoDelTexto("le aparté unas vans a María en 55, me dio 20", dicha).pago === "apartado");
  const sinRecibido = { ...dicha, recibido: null, precio: undefined, productos: [{ nombre: "botas", cantidad: 1, precio: 60, precioEs: "total" }] };
  const leidoDelTexto = tipoDelTexto("vendí unas botas en 60 dólares a Ender, me dio 25 por pago móvil y el resto el viernes", sinRecibido);
  check("V17 · el modelo olvida «me dio 25»: se lee del texto (con su método) y se pregunta", leidoDelTexto.recibido === 25 && leidoDelTexto.pago === "dudoso" && leidoDelTexto.metodo === "pago movil", leidoDelTexto);
  check("V17 · «me dio 25» sin «el resto» no se inventa un abono", tipoDelTexto("vendí unas botas a Ender en 60, me dio 25", sinRecibido).recibido === null);
  {
    // Venta sola, 2026-12-31: «fiado, me dio 20 en efectivo» perdía los $20 cuando el modelo los dejaba fuera.
    const vans = { ...sinRecibido, productos: [{ nombre: "vans old skool", cantidad: 1, precio: 70, precioEs: "total" }] };
    const f1 = tipoDelTexto("vendí a Ender unas vans old skool en 70$, fiado, me dio 20 en efectivo", vans);
    check("Venta sola · «fiado, me dio 20 en efectivo»: abono de $20 en efectivo, sigue siendo fiado", f1.recibido === 20 && f1.metodo === "efectivo" && f1.pago === "fiado", f1);
    const f2 = tipoDelTexto("le fié unas vans a Ender en 70, me pagó 5.000 bs por pago móvil", vans);
    check("Venta sola · «le fié…, me pagó 5.000 bs»: abono en bolívares tal cual", f2.recibidoBs === 5000 && f2.recibido == null && f2.metodo === "pago movil" && f2.pago === "fiado", f2);
    const f3 = tipoDelTexto("vendí a Ender unas vans en 70, fiado, me dio 70", vans);
    check("Venta sola · fiado y «me dio 70» de 70 no es un abono", f3.recibido == null, f3);
    const contado = tipoDelTexto("vendí unas vans en 70, me pagó con 100", { ...vans, pago: "contado" });
    check("Venta sola · de contado, «me pagó con 100» sigue siendo vuelto (sin abono)", contado.recibido == null && contado.pago === "contado", contado);
  }
  {
    // 2026-12-31: los bs del abono no son la moneda de la venta.
    const vans = { ...sinRecibido, moneda: "VES", productos: [{ nombre: "vans old skool", cantidad: 1, precio: 70, precioEs: "total" }] };
    const msg = "le fié unas vans old skool a Ender en 70, me pagó 5.000 bs por pago móvil";
    const leida = C.conMonedaEscrita(tipoDelTexto(msg, { ...vans, moneda: null }), msg);
    check("Bs del abono · «en 70, me pagó 5.000 bs»: la venta queda sin moneda (se pregunta) y el abono en Bs. 5.000", leida.moneda === null && leida.recibidoBs === 5000, leida);
    // Lo que hizo el modelo en DEV: leyó «VES» y «recibido: 5000» por los bs del abono.
    const delModelo = tipoDelTexto(msg, { ...vans, moneda: "VES", recibido: 5000 });
    const delModeloLeida = C.conMonedaEscrita(delModelo, msg);
    check("Bs del abono · el modelo leyó VES y recibido 5000: abono Bs. 5.000 y la venta sin moneda", delModeloLeida.moneda === null && delModeloLeida.recibidoBs === 5000 && delModeloLeida.recibido == null, delModeloLeida);
    const usd = C.conMonedaEscrita(tipoDelTexto(msg, { ...vans, moneda: "USD", recibido: 5000 }), msg);
    check("Bs del abono · el modelo leyó USD y recibido 5000: abono Bs. 5.000 y la venta sin moneda", usd.moneda === null && usd.recibidoBs === 5000 && usd.recibido == null, usd);
    const msg2 = "le fié unas vans a Ender en 70, me dio Bs 2.500,50 y el resto el viernes";
    const l2 = C.conMonedaEscrita(tipoDelTexto(msg2, { ...vans, moneda: "VES", recibido: null }), msg2);
    check("Bs del abono · «me dio Bs 2.500,50»: tal cual, y la venta sin moneda", l2.recibidoBs === 2500.5 && l2.moneda === null, l2);
    const conDolar = "le fié unas vans a Ender en 70$, me pagó 5.000 bs";
    check("Bs del abono · «en 70$, me pagó 5.000 bs»: dólares", C.conMonedaEscrita(tipoDelTexto(conDolar, { ...vans, moneda: null }), conDolar).moneda === "USD");
    const enBsTodo = "le fié un arroz a Ender en 50.000 bs, me pagó 20.000 bs";
    check("Bs del abono · precio en bs y abono en bs: la venta sigue en bolívares", C.conMonedaEscrita(tipoDelTexto(enBsTodo, { ...vans, productos: [{ nombre: "arroz", cantidad: 1, precio: 50000, precioEs: "total" }] }), enBsTodo).moneda === "VES");
    const contadoBs = "vendí un arroz en 5000 bs, efectivo";
    check("Bs del abono · de contado en bs no cambia", C.conMonedaEscrita({ moneda: "VES", recibidoBs: null }, contadoBs).moneda === "VES");
    // Y la tarjeta entera: pregunta la moneda de los 70 y, con «dólares», queda $70 con Bs. 5.000 abonados.
    const kk = { ...cat, clientes: [{ id: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee", name: "Ender Pacheco" }] };
    const t1 = C.sumarALaTarjeta(C.tarjetaVacia("USD"), { venta: { ...leida, cliente: "Ender", pago: "fiado" } }, kk, usdEur);
    const t2 = C.conMonedaElegida(t1, "LIBRO", kk, usdEur);
    check("Bs del abono · la tarjeta pregunta «¿bolívares o dólares?» por los 70 y luego queda en $70 con Bs. 5.000", (t1.montosSinMoneda?.length ?? 0) > 0 && t2.lineas[0]?.precio === 70 && t2.abono?.bs === 5000 && t2.pago === "fiado", { sin: t1.montosSinMoneda, precio: t2.lineas[0]?.precio, abono: t2.abono });
  }
  check("V17 · «me dio 60» de 60 no es un abono", tipoDelTexto("vendí unas botas a Ender en 60, me dio 60 y el resto mañana", sinRecibido).recibido === null);
  const enBs = (m) => tipoDelTexto(m, sinRecibido);
  const b1 = enBs("vendí unas botas a Ender en 60 dólares, me dio 5000 bs por pago móvil y el resto el viernes");
  check("V17 · «me dio 5000 bs y el resto…»: abono en bolívares, con su método, y se pregunta", b1.recibido === null && b1.recibidoBs === 5000 && b1.metodo === "pago movil" && b1.pago === "dudoso", b1);
  check("V17 · bolívares escritos a la venezolana: «5.000 bs», «Bs 5.000,50», «2000 bolívares»", enBs("me dio 5.000 bs y el resto mañana").recibidoBs === 5000 && enBs("me dio Bs 5.000,50 y el resto mañana").recibidoBs === 5000.5 && enBs("me abonó 2000 bolívares").recibidoBs === 2000 && enBs("me dio 5.000 bs y el resto mañana").recibido === null);
  const conNota = tipoDelTexto("vendí unas botas a Ender en 60 dólares, me dio 5000 bs por pago móvil y el resto el viernes", { ...sinRecibido, nota: "Talla: 38. me dio 5000 bs por pago móvil" });
  check("V17 · el abono leído no se repite en la nota; lo demás de la nota se queda", conNota.recibidoBs === 5000 && conNota.nota === "Talla: 38.", conNota.nota);
  check("V17 · «me dio 5000 bs» sin «el resto» no se inventa un abono", enBs("vendí unas botas a Ender en 60, me dio 5000 bs").recibidoBs == null);
  const tarjetaBs = elegir(C.sumarALaTarjeta(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "Vans Hilary", cantidad: 1, precio: 60, precioEs: "total" }], cliente: "María", pago: "dudoso", recibidoBs: 9500.484, metodo: "pago móvil", moneda: "USD" } }, { ...cat, hoy: "2026-12-30" }, usdEur), cat);
  const cambiado = C.sumarALaTarjeta(tarjetaBs, { venta: { productos: [], metodo: "efectivo" } }, cat, usdEur);
  check("V17 · «el abono fue en efectivo» cambia el método del abono ya puesto", tarjetaBs.abono?.metodo === "mobile_payment" && cambiado.abono?.metodo === "cash" && cambiado.abono?.bs === 9500.484, cambiado.abono);
  check("V17 · el abono en bolívares queda tecleado y se convierte con la tasa del libro ($10,00 a 950,0484)", tarjetaBs.abono?.bs === 9500.484 && tarjetaBs.abono?.monto === null && C.montoDelAbono(tarjetaBs, rates, usdEur) === 10 && tarjetaBs.pidiendoTipo === true, tarjetaBs.abono);
  check("V17 · sin abono no se pregunta", tipoDelTexto("vendí unas vans a María en 55, me paga el viernes", { ...dicha, recibido: null }).pago === "fiado");

  const k = { ...cat, hoy };
  let v = C.sumarALaTarjeta(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "Vans Hilary", cantidad: 1, precio: 55, precioEs: "total" }], cliente: "María", pago: "dudoso", recibido: 20, moneda: "USD", diaDePago: "el viernes" } }, k, usdEur);
  v = elegir(v, k);
  const cv = C.cuentas(v, usdEur, rates);
  check("V17 · la tarjeta queda fiado preguntando, con el abono de $20 y el viernes por confirmar", v.pago === "fiado" && v.pidiendoTipo === true && v.abono?.monto === 20 && v.fechaDicha?.fecha === "2027-01-01" && v.cliente?.name === "María Rodríguez" && cv.faltan[0] === T.FIADO_O_APARTADO && !cv.listo, { v, f: cv.faltan });
  check("V17 · los textos del frame", T.comoLoAnoto("María", "$20,00", "$55,00") === "María te dio $20,00 de $55,00. ¿Cómo lo anoto?" && T.TIPO_FIADO("$35,00") === "Fiado: se lo llevó, debe $35,00" && T.TIPO_APARTADO === "Apartado: se lo lleva cuando termine de pagar");

  let ap = C.conTipo(v, "apartado");
  const ca = C.cuentas(ap, usdEur, rates);
  check("V17 · «Apartado»: 30 días propuestos, y pregunta método, fecha y retención", ap.pago === "apartado" && !ap.pidiendoTipo && ap.plazoDias === 30 && ca.faltan.includes("¿Cómo te pagó el abono?") && ca.faltan.includes("¿Hasta el viernes 1 de enero?") && ca.faltan.includes(T.siCancela("María")), ca.faltan);
  ap = C.sumarALaTarjeta(ap, { venta: { productos: [], metodo: "efectivo" } }, k, usdEur);
  check("V17 · «en efectivo» escrito es el método del abono", ap.abono?.metodo === "cash", ap.abono);
  ap = C.conFechaConfirmada(ap);
  ap = C.conRetencion(ap, { tipo: "porcentaje", porcentaje: 10 });
  const cf = C.cuentas(ap, usdEur, rates);
  const fa = Object.fromEntries(C.filasDeTarjeta(ap, cf, usdEur, rates).map((f) => [f.rotulo, f.valor]));
  check("V17 · el apartado listo: fecha, abono y falta con su %, retención con monto y %", cf.listo && fa["Apartado para"] === "María Rodríguez" && fa["Fecha límite"] === "Hasta el viernes 1 de enero" && fa["Abonó"] === "Efectivo $20,00 · 36,4 % del total" && fa["Falta"] === "$35,00 · 63,6 % del total" && /^Retienes \$5,5\d* \(10 %\)$/.test(fa["Si cancela"] ?? ""), { fa, f: cf.faltan });
  check("V17 · «Nada»: le devuelves todo", C.filasDeTarjeta(C.conRetencion(ap, { tipo: "ninguna" }), cf, usdEur, rates).find((f) => f.rotulo === "Si cancela")?.valor === "Le devuelves todo lo abonado");
  const conFicha = { ...ap, lineas: [{ ...ap.lineas[0], precioCatalogo: 60, precioDe: "chat" }] };
  const cFicha = C.cuentas(conFicha, usdEur, rates);
  const ayudaPrecio = C.filasDeTarjeta(conFicha, cFicha, usdEur, rates).find((f) => f.rotulo === "Precio")?.ayuda;
  check("V17 · precio distinto de la ficha: avisa una vez, con la rebaja, y manda el escrito", cFicha.avisos.includes("La ficha dice $60,00; el apartado queda en $55,00 (rebaja de $5,00, −8 %).") && ayudaPrecio === "Lo dijiste en el chat." && cFicha.total === 55, { a: cFicha.avisos, ayudaPrecio });
  const sinCrear = { ...ap, lineas: [{ ...ap.lineas[0], productId: null, sinCrear: true }] };
  check("V17 · un producto sin crear no se aparta", C.cuentas(sinCrear, usdEur, rates).faltan.includes(T.paraApartar("Vans Hilary")));
  check("V17 · «el resto el viernes» después no cambia un apartado ya decidido", C.conTipo(ap, "dudoso").pago === "apartado");
  check("V17 · volver a fiado: 15 días si no se dijo plazo", C.conTipo(C.conTipo(v, "apartado"), "fiado").plazoDias === C.PLAZO_POR_DEFECTO);
  const escrita = C.conDiaDicho(v, "el 15", hoy);
  check("V17 · una fecha escrita mientras pregunta la fecha es la respuesta", escrita.fechaLimite === "2027-01-15" && !escrita.fechaDicha);
  const rara = C.conDiaDicho({ ...v, fechaDicha: null }, "la semana que viene", hoy);
  check("V17 · un día que no se lee se pregunta entero", rara.fechaDicha?.fecha === null && C.cuentas(rara, usdEur, rates).faltan.includes(T.queFechaEs("la semana que viene")));
  check("V17 · el porcentaje escrito", C.leerPorcentaje("15") === 15 && C.leerPorcentaje("15 %") === 15 && C.leerPorcentaje("el 12 por ciento") === 12 && C.leerPorcentaje("0") === 0 && C.leerPorcentaje("150") === null && C.leerPorcentaje("quince") === null);
  const fiado = elegir(C.sumarALaTarjeta(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "Vans Hilary", cantidad: 1, precio: 55, precioEs: "total" }], cliente: "María", pago: "fiado", recibido: 20, metodo: "pago móvil", moneda: "USD" } }, k, usdEur), k);
  check("V17 · un fiado dicho con «me dio 20»: el abono es de $20 (antes se perdía)", fiado.pago === "fiado" && !fiado.pidiendoTipo && fiado.abono?.monto === 20 && fiado.abono?.metodo === "mobile_payment" && !fiado.vuelto, fiado);
  check("V17 · la vista lleva «apartado» para el título y el botón", C.vistaAbierta(ap, usdEur, rates).abierta?.apartado === true && !C.vistaAbierta(fiado, usdEur, rates).abierta?.apartado);
}

// ── V17, owner's decisions of 2026-12-31: every sale of a message asks «De contado / Fiado /
// Apartado» («Siempre, en cada tarjeta»), and a layaway offers only «Crear producto».
{
  const k = { ...cat, hoy: "2026-12-31" };
  const unaDeVarias = (extra) => elegir(C.sumarALaTarjeta(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "Vans Hilary", cantidad: 1, precio: 55, precioEs: "total" }], cliente: "María", moneda: "USD", preguntarTipo: true, ...extra } }, k, usdEur), k);
  const v = unaDeVarias({ pago: "contado", metodo: "efectivo" });
  const cv = C.cuentas(v, usdEur, rates);
  check("Varias ventas: cada tarjeta pregunta de contado, fiado o apartado, aunque el modelo dijera contado", v.pidiendoTipo === true && v.tipoDeTres === true && cv.faltan[0] === T.CONTADO_FIADO_O_APARTADO && !cv.listo, cv.faltan);
  const contado = C.conTipo(v, "contado");
  check("Varias ventas: «De contado» la deja lista, con su efectivo", !contado.pidiendoTipo && !contado.tipoDeTres && contado.pago === "contado" && C.cuentas(contado, usdEur, rates).listo, C.cuentas(contado, usdEur, rates).faltan);
  const conRecibido = unaDeVarias({ pago: "contado", metodo: "pago móvil", recibido: 20 });
  const fiado = C.conTipo(conRecibido, "fiado");
  check("Varias ventas: «me dio 20» leído como contado y contestado «Fiado» es el abono de hoy, con su método", fiado.pago === "fiado" && fiado.abono?.monto === 20 && fiado.abono?.metodo === "mobile_payment" && !fiado.vuelto, fiado.abono);
  check("Varias ventas: «el resto el viernes» después no quita la pregunta de tres", C.conTipo(v, "dudoso").tipoDeTres === true);
  check("Varias ventas: «Fiado» y luego «De contado» quita el abono y el plazo, y su método pasa al pago", (() => { const u = C.conTipo(C.conTipo(conRecibido, "fiado"), "contado"); return !u.abono && u.pago === "contado" && u.pagos[0]?.metodo === "mobile_payment"; })());
  check("Venta sola: sigue preguntando solo fiado o apartado", T.FIADO_O_APARTADO === "¿Cómo lo anoto: fiado o apartado?" && !C.sumarALaTarjeta(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "Vans Hilary", cantidad: 1, precio: 55, precioEs: "total" }], pago: "dudoso", recibido: 20, moneda: "USD" } }, k, usdEur).tipoDeTres);

  const sinCrear = C.venderSinCrear(C.sumarALaTarjeta(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "Botas rojas", cantidad: 1, precio: 55, precioEs: "total" }], cliente: "María", moneda: "USD" } }, { ...k, productos: [] }, usdEur), 0);
  const ap = C.conTipo(sinCrear, "apartado");
  check("Apartado: una línea «sin crearlo» vuelve a pedir su producto (solo «Crear producto»)", sinCrear.lineas[0].sinCrear === true && C.sinNombrar(ap.lineas[0]) && ap.lineas[0].dicho === "Botas rojas", ap.lineas[0]);
  const harinaSin = C.venderSinCrear(C.sumarALaTarjeta(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "Harina PAN", cantidad: 1, precio: 25, precioEs: "total" }], cliente: "María", moneda: "USD" } }, k, usdEur), 0);
  const harinaAp = C.conTipo(harinaSin, "apartado", k);
  check("Apartado: la línea «sin crearlo» se busca otra vez y ofrece la del catálogo, no «No encontré nada parecido»", harinaSin.lineas[0].sinCrear && C.sinNombrar(harinaAp.lineas[0]) && harinaAp.lineas[0].opciones.some((x) => x.name === "Harina PAN"), harinaAp.lineas[0]);
  const traido = { ...v, lineas: [{ ...v.lineas[0], deOtroLado: true }] };
  check("Apartado: una línea «de otro lado» pasa a ser del catálogo, que el apartado reserva", !C.conTipo(traido, "apartado").lineas[0].deOtroLado && C.conTipo(traido, "apartado").lineas[0].productId === v.lineas[0].productId);
  const sinMoneda = C.sumarALaTarjeta(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "Harina PAN", cantidad: 1, precio: 25, precioEs: "total" }], cliente: "María Rodríguez", pago: "contado" } }, k, usdEur);
  const conMoneda = C.conMonedaElegida(sinMoneda, "LIBRO", k, usdEur);
  check("«a María una gorra en 25»: tras «¿bolívares o dólares?» la venta sigue siendo de María", (sinMoneda.montosSinMoneda?.length ?? 0) > 0 && conMoneda.cliente?.name === "María Rodríguez", { antes: sinMoneda.montosSinMoneda, cliente: conMoneda.cliente, dicho: conMoneda.clienteDicho });
  const noEsta = C.sumarALaTarjeta(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "Harina PAN", cantidad: 1, precio: 25, precioEs: "total" }], cliente: "Rosa Quintero", pago: "contado", moneda: "USD" } }, k, usdEur);
  check("Contado con un nombre que no está en tus clientes: lo avisa, no queda callado", C.cuentas(noEsta, usdEur, rates).avisos.includes("No encontré a «Rosa Quintero» en tus clientes: queda como venta de mostrador. Si es otro nombre, escríbemelo.") && !C.cuentas(C.ningunCliente(noEsta), usdEur, rates).avisos.some((x) => x.startsWith("No encontré")), C.cuentas(noEsta, usdEur, rates).avisos);
  const enderEf = C.sumarALaTarjeta(C.tarjetaVacia("USD"), { venta: { productos: [{ nombre: "vans old skool", cantidad: 1, precio: 70, precioEs: "total" }], cliente: "Ender", pago: "fiado", recibido: 20, metodo: "efectivo", moneda: "USD", preguntarTipo: true } }, k, usdEur);
  check("Varias ventas: «Ender me dio 20 en efectivo» queda como su abono de $20 en efectivo", enderEf.abono?.monto === 20 && enderEf.abono?.metodo === "cash" && enderEf.pidiendoTipo && enderEf.tipoDeTres, { abono: enderEf.abono, pagos: enderEf.pagos, vuelto: enderEf.vuelto, pago: enderEf.pago });
  {
    const { abonoDelCliente } = await import("../lib/sales-chat/understand.ts");
    const m = "vendí a Ender unas vans old skool en $70 y a Mariela una gorra nike roja en $25, Ender me dio 20 en efectivo";
    const ven = (cliente, precio, extra = {}) => ({ productos: [{ nombre: "x", cantidad: 1, precio, precioEs: "total" }], cliente, moneda: "USD", pago: null, recibido: null, recibidoBs: null, metodo: null, pagos: [], ...extra });
    const e = abonoDelCliente(m, ven("Ender", 70)), mar = abonoDelCliente(m, ven("Mariela", 25));
    check("Varias ventas: «Ender me dio 20 en efectivo» es de Ender, con su método; Mariela no lo toma", e.recibido === 20 && e.metodo === "efectivo" && mar.recibido == null && mar.metodo == null, { e, mar });
    const igual = abonoDelCliente("vendí a Mariela una gorra en $25 y a Ender unas vans en $70, Mariela me dio 25", ven("Mariela", 25));
    check("Varias ventas: lo que cubre el precio entero no es un abono", igual.recibido == null, igual);
    const bs = abonoDelCliente("vendí a Ender unas vans en $70 y a Mariela una gorra en $25, Ender me dio 5.000 bs por pago móvil", ven("Ender", 70));
    check("Varias ventas: en bolívares, tal cual, con su método", bs.recibidoBs === 5000 && bs.recibido == null && bs.metodo === "pago movil", bs);
    const yaLeido = abonoDelCliente(m, ven("Ender", 70, { recibido: 20 }));
    check("Varias ventas: el modelo leyó los 20 y no el método: el método sale de su frase", yaLeido.recibido === 20 && yaLeido.metodo === "efectivo", yaLeido);
    const otroMetodo = abonoDelCliente("vendí a Ender unas vans en $70 y a Mariela una gorra en $25 por zelle, Ender me dio 20", ven("Ender", 70));
    check("Varias ventas: el método de otra frase no se le pega", otroMetodo.recibido === 20 && otroMetodo.metodo == null, otroMetodo);
  }
  {
    // V18: anular y corregir una venta guardada (frame `2874:43510`).
    const A = await import("../lib/sales-chat/anular-texto.ts");
    check("V18: «anula la última venta, me equivoqué» pide anular", A.pideAnular("anula la última venta, me equivoqué") && A.pideAnular("bórrala, borra la venta de Ender") && A.pideAnular("Elimina esa venta"));
    check("V18: «anulé el pedido» o «cancela» sin «venta» no pide anular", !A.pideAnular("cancela") && !A.pideAnular("¿cuánto vendí hoy?") && !A.pideAnular("vendí unas vans en 70"));
    check("V18: «la venta de Ender fue en 60, no en 70» es una corrección de una venta guardada", A.pideCorregirGuardada("la venta de Ender fue en 60, no en 70") && A.pideCorregirGuardada("la última venta fueron 2, no 3"));
    check("V18: una pregunta o un comentario sin cifra no es una corrección", !A.pideCorregirGuardada("¿la venta de Ender fue en 60?") && !A.pideCorregirGuardada("la venta de hoy fue buena") && !A.pideCorregirGuardada("anula la venta de Ender, fue en 60"));
    const v = (id, cliente, producto, createdAt) => ({ id, clientId: `c${id}`, cliente, createdAt, lineas: [{ name: producto }] });
    const recientes = [v("3", "Ender Rivas", "Vans Old Skool", "2026-12-31T19:00:00Z"), v("2", "Mariela Guédez", "Gorra Nike roja", "2026-12-31T15:00:00Z"), v("1", "Ender Rivas", "Vans Hilary", "2026-12-29T15:00:00Z"), v("0", null, "Harina PAN", "2026-12-28T15:00:00Z")];
    const dia = (iso) => (iso.startsWith("2026-12-31") ? "hoy" : iso.startsWith("2026-12-30") ? "ayer" : null);
    const e1 = A.elegirVentas("anula la última venta", recientes, dia);
    check("V18: «la última venta» es la más nueva, sin preguntar", e1.tipo === "una" && e1.venta.id === "3", e1);
    const e2 = A.elegirVentas("anula la venta de Ender", recientes, dia);
    check("V18: Ender tiene dos: pregunta cuál, la más nueva primero («Pregunta si hay varias»)", e2.tipo === "varias" && e2.ventas.map((x) => x.id).join() === "3,1", e2);
    const e3 = A.elegirVentas("anula la última venta de Ender", recientes, dia);
    check("V18: «la última de Ender» no pregunta", e3.tipo === "una" && e3.venta.id === "3", e3);
    const e4 = A.elegirVentas("anula la venta de Ender de hoy", recientes, dia);
    check("V18: «de Ender de hoy» deja una sola", e4.tipo === "una" && e4.venta.id === "3", e4);
    const e5 = A.elegirVentas("anula la venta de las vans hilary", recientes, dia);
    check("V18: por el producto", e5.tipo === "una" && e5.venta.id === "1", e5);
    const e6 = A.elegirVentas("anula la venta de Rosa", recientes, dia);
    check("V18: un nombre que no está se dice, nunca se cambia por la más nueva", e6.tipo === "ninguna" && e6.dicho === "rosa", e6);
    const e7 = A.elegirVentas("anula la venta de ayer", recientes, dia);
    check("V18: «de ayer» sin ventas ayer lo dice", e7.tipo === "ninguna" && e7.dicho === "ayer" && T.sinVentaDe("ayer") === "No encontré ventas de ayer.", e7);
    const e8 = A.elegirVentas("anula la venta de hoy", recientes, dia);
    check("V18: «de hoy» con dos ventas hoy pregunta cuál", e8.tipo === "varias" && e8.ventas.map((x) => x.id).join() === "3,2", e8);
    const e9 = A.elegirVentas("la venta de Ender fue en 60, no en 70", recientes, dia);
    check("V18: la corrección también pregunta si hay varias", e9.tipo === "varias", e9);

    // La venta guardada vuelve a ser una tarjeta con lo guardado, para corregirla.
    const g = {
      cliente: { id: "cE", name: "Ender Rivas" },
      lineas: [{ productId: "p1", name: "Vans Old Skool", quantity: 1, unitPrice: 70, currency: "USD", unitCost: 40, supplier: "Calzados Ruiz", commission: null, fromElsewhere: false, stockDespues: 3 }],
      pagos: [{ metodo: "pago_movil", currency: "USD", amount: 5.64, bs: 5000, rateUsed: 886.2271 }],
      fiado: { plazoDias: 15, cuotas: 1 },
      nota: null,
    };
    const t = C.tarjetaDesdeVenta(g);
    check("V18: la venta guardada vuelve como tarjeta: precio, costo, proveedor y stock de después de anular", t && t.pago === "fiado" && t.lineas[0].precio === 70 && t.lineas[0].precioDe === "chat" && t.lineas[0].costo === 40 && t.lineas[0].proveedor === "Calzados Ruiz" && t.lineas[0].stock === 3 && t.cliente?.name === "Ender Rivas", t);
    check("V18: el abono en bolívares vuelve tal cual se tecleó, con su tasa", t && t.abono?.bs === 5000 && t.abono?.monto == null && t.abono?.tasa === 886.2271, t?.abono);
    const corregida = C.sumarALaTarjeta(t, { venta: { productos: [{ nombre: "Vans Old Skool", cantidad: 1, precio: 60, precioEs: "total" }], moneda: "USD" } }, k, usdEur);
    check("V18: «fue en 60» cambia el precio y deja lo demás", corregida.lineas.length === 1 && corregida.lineas[0].precio === 60 && corregida.cliente?.name === "Ender Rivas" && corregida.pago === "fiado", corregida.lineas);
    check("V18: una venta con productos en dos monedas no se arma como tarjeta", C.tarjetaDesdeVenta({ ...g, lineas: [...g.lineas, { ...g.lineas[0], productId: "p2", currency: "EUR" }] }) === null);
    const contado = C.tarjetaDesdeVenta({ ...g, fiado: null, pagos: [{ metodo: "cash", currency: "USD", amount: 70, bs: null, rateUsed: null }] });
    check("V18: una venta de contado vuelve con su pago", contado.pago === "contado" && contado.pagos[0].monto === 70 && contado.pagos[0].metodo === "cash", contado.pagos);
  }
  check("Apartado: el texto lleva a «Crear producto»", T.paraApartar("Botas rojas") === "Para apartar, Botas rojas tiene que estar en tu inventario: créalo con «Crear producto».");
}

const ok = filas.filter(Boolean).length;
console.log(`\n${ok} de ${filas.length} pasan.`);
process.exit(ok === filas.length ? 0 : 1);
