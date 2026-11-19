// Captures for the release document of the bolivar calculator on the client's balance
// link (CT-180, owner's request of 2026-11-19). Taken from the dev app through daemon.mjs,
// on two links of the demo business («Mini abasto El Chino»): Rafael Colmenares, who owes
// $23,00 and €6,90, and a client who owes only in euros. Run with the daemon up:
//   MSYS_NO_PATHCONV=1 node calculadora-enlace-capturas.mjs [phone|web]
// `web` expects the daemon started with AYUDA_W=1280 AYUDA_H=800.
//
// READS ONLY. The calculator writes nothing, and the consent dialog the link opens with is
// closed with its ✕, which records nothing either («later»).
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const WEB = process.argv[2] === "web";
const OUT = fileURLToPath(new URL("./raw/calculadora-enlace/", import.meta.url));
mkdirSync(OUT, { recursive: true });

const call = async (q) => {
  const r = await (await fetch("http://127.0.0.1:9555", { method: "POST", body: JSON.stringify(q) })).json();
  if (!r.ok) throw new Error(`${q.op}: ${r.error}`);
  return r.out;
};
const BASE = "http://localhost:3000";
const RAFAEL = "/s/75570f43f5c32a3a529a82218502ad64";
const SOLO_EUROS = "/s/bab59f69b75b63f7";
const go = (url, wait = 7000) => call({ op: "go", url: BASE + url, wait });
const ev = (expr) => call({ op: "eval", expr });
const pause = (ms) => ev(`new Promise(r=>setTimeout(r,${ms}))`);
const name = (n) => (WEB ? `${n}-web` : n);
const shot = async (n) => {
  await ev("document.querySelectorAll('nextjs-portal,[data-sonner-toaster]').forEach(e=>e.remove()); document.activeElement?.blur?.(); new Promise(r=>setTimeout(r,500))");
  await call({ op: "shot", file: `${OUT}${name(n)}.png`, target: null, crop: 0 });
  console.log(`  ✔ ${name(n)}`);
};

// The consent dialog asks on every visit until it is answered; its ✕ means «later».
const closeConsent = async () => {
  await ev(`(()=>{const d=[...document.querySelectorAll('[role=dialog]')].find(x=>x.innerText.includes('Te avisamos'));
    const c=d&&[...d.querySelectorAll('button')].find(b=>b.textContent.trim()==='Close'); if(c) c.click(); return 'ok'})()`);
  await pause(1200);
};
const calcTitle = "[...document.querySelectorAll('h2')].find(e=>e.textContent==='Calculadora')";
const toRow = () => ev(`(()=>{const h=[...document.querySelectorAll('h2')].find(e=>e.textContent==='Pendiente'); scrollTo(0, h.getBoundingClientRect().top + scrollY - 16); return new Promise(r=>setTimeout(r,500))})()`);
const openCalc = () => ev(`(()=>{${calcTitle}.nextElementSibling.click(); return new Promise(r=>setTimeout(r,2500))})()`);
// Polls for the tab: USDT only appears once its price has arrived, and the price route
// caches a CriptoYa miss for a minute.
const tab = (t) =>
  ev(`(async()=>{for(let i=0;i<30;i++){const b=[...document.querySelectorAll('button[aria-pressed]')].find(b=>b.textContent.trim()===${JSON.stringify(t)}&&b.getBoundingClientRect().height>0); if(b){b.click(); await new Promise(r=>setTimeout(r,700)); return 'ok'} await new Promise(r=>setTimeout(r,500))} throw new Error('tab ${t} not found')})()`);
const read = () => ev(`({put: document.getElementById('calc-put')?.value, get: document.getElementById('calc-get')?.value})`);

// 1. The link with the new row under the balances.
await go(RAFAEL);
await closeConsent();
if (!WEB) await toRow();
await shot("1-enlace");

// 2. Opened: it starts with what Rafael owes in dollars.
if (WEB) await ev("scrollTo(0,0); 1");
await openCalc();
console.log("   ", JSON.stringify(await read()));
await shot("2-abre-dolares");

// 3. The Euro tab brings his euro balance.
await tab("Euro");
console.log("   ", JSON.stringify(await read()));
await shot("3-euros");

// 4. USDT: empty field, Binance's price, no «Tasa BCV».
await tab("USDT");
console.log("   ", JSON.stringify(await read()));
await shot("4-usdt");

// 5. Turned around: «tengo Bs. 10.000, ¿cuánto cubre?». Back to dollars, Invertir, and
// Bs. 10.000 typed into Monto through the same input event the keyboard fires.
await tab("Dólares");
await ev(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Invertir')&&b.getBoundingClientRect().height>0); b.click(); return new Promise(r=>setTimeout(r,700))})()`);
await ev(`(()=>{const el=document.getElementById('calc-put'); const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; set.call(el,'100000000'); el.dispatchEvent(new Event('input',{bubbles:true})); return new Promise(r=>setTimeout(r,700))})()`);
console.log("   ", JSON.stringify(await read()));
await shot("5-invertida");

// 6. A client who owes only in euros: it opens in euros.
await go(SOLO_EUROS);
await closeConsent();
if (WEB) await ev("scrollTo(0,0); 1");
await openCalc();
console.log("   ", JSON.stringify(await read()));
await shot("6-solo-euros");

console.log("listo");
