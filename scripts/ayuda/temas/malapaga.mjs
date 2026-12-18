// Opens the dialog and fills it, but does NOT confirm: the demo business keeps
// its one existing mala paga, which is what step 4 photographs.
import { go, click, type, shot, escape, sleep, js, DIALOG } from "../lib.mjs";
import { M } from "./_m.mjs";
const S = "marcar-una-mala-paga";
const TA = "js:document.querySelector('[role=dialog] textarea')";
await go(`/clients/${M.clientes.pedro}`, 5000);
// At rest the row lies under the bottom bar, and the ring landed on the bar (seen on the
// contact sheet of 2026-12-18). Centring it does not work either: the client's dark header
// collapses on scroll and the row ends under the pinned «Abonar / Vender» pair. A short scroll
// leaves it in the lower half, clear of both; the check fails loudly if a layout change moves it.
const CENTER = async (t) => {
  const seen = await js(`(async()=>{scrollTo({top:200,behavior:'instant'}); await new Promise(r=>setTimeout(r,700)); const l=[...document.querySelectorAll('label')].find(l=>l.textContent.trim()===${JSON.stringify(t)}); const r=l.getBoundingClientRect(); const e=document.elementFromPoint(r.left+r.width/2, r.top+r.height/2); return l.contains(e)})()`);
  if (!seen) throw new Error(`«${t}» is covered by something: move the scroll`);
};
await CENTER("Marcar como mala paga"); await sleep(400);
await shot(S, 1, "Marcar como mala paga");
await click("Marcar como mala paga", { wait: 1500 });
await type(TA, "Lleva tres meses sin abonar y no contesta.");
await shot(S, 2, TA, { blur: false });
await shot(S, 3, "Marcar como mala paga", { scope: DIALOG });
await escape(); await sleep(800);
await go(`/malas-pagas`, 5000);
await shot(S, 4, null, { crop: 0 });
// Alexis Montilla is the demo's standing mala paga: the way back.
await go(`/clients/${M.clientes.alexis}`, 5000);
await CENTER("Desmarcar como mala paga"); await sleep(400);
await shot(S, 5, "Desmarcar como mala paga");
await click("Desmarcar como mala paga", { wait: 1500 });
await shot(S, 6, "Desmarcar", { scope: DIALOG });
await escape(); await sleep(500);
