// NO DATABASE. What an invoice does to the cost and the price of a product he already has
// (owner, 2026-12-27; lib/products/cost-change.ts). Every failure here is silent: a believable price
// goes out to his customers.
//
// Run: npm run qa:purchase-cost
import { costChange, hasPinnedPrice, purchaseDay } from "../lib/products/cost-change.ts";
import { movedSincePrevious } from "../lib/products/purchase.ts";
import { invoiceBack, invoiceHref, invoiceOriginFrom } from "../lib/suppliers/routes.ts";

let malas = 0, total = 0;
const check = (n, ok, d) => { total++; if (!ok) malas++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${!ok ? `  — ${JSON.stringify(d)}` : ""}`); };
const RATES = { usd: 100, eur: 120, usdt: null };
const tier = (price, currency, margin, pinned = false) => ({ price, currency, margin, pinned });
const prod = (over = {}) => ({ cost: 8000, costCurrency: "COP", retail: tier(11000, "COP", 37.5), wholesale: null, lastPurchase: null, ...over });
const run = (p, amount, currency, rates = null, day = "2026-12-20", dec = 2) => costChange(p, { amount, currency }, day, rates, dec);
const price = (c, t = "retail") => c.prices.find((x) => x.tier === t)?.after;

let c = run(prod(), 9000, "COP");
check("CO: 8.000 → 9.000 con 37,5 %: el precio sube a 12.375", c.kind === "up" && price(c) === 12375, c);
c = run(prod(), 7000, "COP");
check("CO: baja a 7.000: el precio NO baja", c.kind === "down" && price(c) === 11000 && c.after.amount === 7000, c);
c = run(prod(), 8000, "COP");
check("mismo costo: nada cambia", c.kind === "same" && price(c) === 11000, c);
c = run(prod({ retail: tier(11000, "COP", null) }), 9000, "COP");
check("precio sin margen guardado: se queda", c.kind === "up" && price(c) === 11000 && c.prices[0].typed && !c.prices[0].belowCost, c);
c = run(prod({ retail: tier(11000, "COP", null) }), 12000, "COP");
check("y avisa si queda por debajo del costo", c.prices[0].belowCost, c);
c = run(prod({ retail: tier(20000, "COP", 37.5) }), 9000, "COP");
check("un precio que ya cubre el margen no baja", price(c) === 20000, c);
c = run(prod({ cost: null, costCurrency: null }), 9000, "COP");
check("sin costo anterior: se pone, y el precio no se toca", c.kind === "first" && c.before === null && price(c) === 11000, c);
c = run(prod({ lastPurchase: "2026-12-21" }), 9000, "COP");
check("factura anterior a la última compra: no cambia nada", c.kind === "older" && price(c) === 11000, c);
c = run(prod({ lastPurchase: "2026-12-20" }), 9000, "COP");
check("la del mismo día sí cambia", c.kind === "up", c);
c = run(prod({ wholesale: tier(10000, "COP", 25) }), 9000, "COP");
check("detal y mayor suben cada uno con su margen", price(c) === 12375 && price(c, "wholesale") === 11250, c);

const ve = (over = {}) => prod({ cost: 10, costCurrency: "USD", retail: tier(13, "USD", 30), ...over });
c = run(ve(), 12, "USD", RATES);
check("VE: $10 → $12 con 30 %: $15,60", price(c) === 15.6, c);
c = run(ve({ retail: tier(13, "EUR", 30) }), 12, "USD", RATES);
check("VE: precio en euros con costo en dólares, mismo número", price(c) === 15.6, c);
c = run(ve(), 1200, "VES", RATES);
check("VE: de $10 a Bs. 1.200 (tasa 100) es más caro: $15,60", c.kind === "up" && price(c) === 15.6, c);
c = run(ve(), 900, "VES", RATES);
check("VE: a Bs. 900 es más barato: el precio no baja", c.kind === "down" && price(c) === 13, c);
c = run(ve(), 1200, "VES", null);
check("VE: sin tasa no se puede comparar: el costo cambia y el precio no", c.kind === "changed" && price(c) === 13, c);
c = run(ve({ retail: tier(13, "USD", 30, true) }), 12, "USD", RATES);
check("VE: con otro precio escrito a mano en euros, no se toca", price(c) === 13 && c.prices[0].typed, c);
c = run(ve({ cost: 100, costCurrency: "VES", retail: tier(1.3, "USD", 30) }), 200, "VES", { ...RATES, usd: 200 });
check("VE: el bolívar se devaluó y el costo en dólares es el mismo: el precio no se infla", price(c) === 1.3, c);
c = run(ve({ cost: 5, costCurrency: "OTHER" }), 12, "USD", RATES);
check("costo anterior en otra moneda: el precio no se toca", c.kind === "changed" && price(c) === 13, c);
c = run(ve(), 10.125, "USD", RATES, "2026-12-20", 3);
check("VE con tres decimales: 10,125 × 1,3 = 13,163", price(c) === 13.163, c);

check("$10 y €10 no es un precio a mano; $10 y €11 sí", !hasPinnedPrice(10, [10]) && hasPinnedPrice(10, [11]) && !hasPinnedPrice(10, []));
check("una fecha futura mal leída cuenta como hoy", purchaseDay("2027-12-20", "2026-12-20T10:00:00Z") === "2026-12-20" && purchaseDay("2026-11-01", "2026-12-20T10:00:00Z") === "2026-11-01" && purchaseDay(null, "2026-12-20T10:00:00Z") === "2026-12-20");

const list = [["COP", 9000], ["COP", 8000], ["USD", 5], ["USD", 5]].map(([currency, cost]) => ({ currency, cost }));
check("variación: +12,5 %, sin porcentaje al cambiar de moneda, igual, y la primera nada", movedSincePrevious(list, 0) === 12.5 && movedSincePrevious(list, 1) === null && movedSincePrevious(list, 2) === 0 && movedSincePrevious(list, 3) === null);

const P = "11111111-1111-4111-8111-111111111111", F = "22222222-2222-4222-8222-222222222222";
const ida = (o) => invoiceBack(invoiceOriginFrom(Object.fromEntries(new URL(`http://x${invoiceHref(F, o)}`).searchParams)), "andina").href;
check("volver: del producto al producto, con su propio origen", ida({ productId: P, volver: "p-reportes" }) === `/productos/${P}?volver=p-reportes`, ida({ productId: P, volver: "p-reportes" }));
check("volver: desde el proveedor y desde Reportes, como siempre", ida(null) === "/proveedores/andina" && ida("reportes").startsWith("/reportes?tab=proveedores"));
check("volver: una dirección inventada cae en el proveedor", invoiceBack(invoiceOriginFrom({ volver: "producto", producto: "//mal.com" }), "andina").href === "/proveedores/andina" && invoiceBack(invoiceOriginFrom({ volver: "producto", producto: P, pvolver: "https://mal.com" }), "a").href === `/productos/${P}`);

console.log(`\n${malas ? `${malas} FALLO(S)` : "TODO PASA"} · ${total} comprobaciones`);
process.exit(malas ? 1 : 0);
