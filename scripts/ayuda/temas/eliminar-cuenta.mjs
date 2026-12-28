// «Eliminar tu cuenta» (PL-48 step 1.3, v0.15.0): asking for it from Mi negocio, the code,
// the card with the date, and «Cancelar eliminación».
//
// NOT ON THE DEMO BUSINESS, on purpose: the code goes by email and the app only shows the
// code step once the provider accepted the message, which it does not for the demo's
// invented address. So this runs on a THROWAWAY owner with the demo's name, on the
// provider's test inbox (nothing reaches a person), deleted BY ID at the end. The six digits
// are swapped in dev for a known code, the same trick as qa/eliminar-cuenta.mjs, so the real
// path runs. WRITES in dev, and leaves nothing behind.
import { go, click, shot, js, sleep, call, waitFor, DIALOG } from "../lib.mjs";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const S = "eliminar-tu-cuenta";
const env = Object.fromEntries(readFileSync("../../.env.local", "utf8").split(/\r?\n/).filter((x) => x.includes("=") && !x.startsWith("#")).map((x) => { const i = x.indexOf("="); return [x.slice(0, i).trim(), x.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }));
if (!env.NEXT_PUBLIC_SUPABASE_URL.includes("vzqppwrwnmlbrxizskdh")) throw new Error("no es dev");
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const CODE = "123456";
const sha = (s) => createHash("sha256").update(s).digest("hex");
const knownCode = async (ownerId) => {
  for (let i = 0; i < 20; i++) {
    const { data } = await admin.from("owner_login_codes").select("id").eq("owner_id", ownerId).eq("purpose", "delete_account").order("expires_at", { ascending: false }).limit(1);
    if (data?.[0]) {
      const { error } = await admin.from("owner_login_codes").update({ code_hash: sha(`${CODE}:${ownerId}`) }).eq("id", data[0].id);
      if (error) throw new Error(error.message);
      return;
    }
    await sleep(1000);
  }
  throw new Error("no salió el código");
};
const BTN = (t) => `js:[...document.querySelectorAll('button')].filter(b=>b.textContent.trim()===${JSON.stringify(t)}&&b.getBoundingClientRect().height>0).pop()`;
const CARD = "[...document.querySelectorAll('h2,h3,p')].find(e=>e.textContent.trim()==='Eliminar mi cuenta')";
const centre = async (expr) => { await js(`(()=>{${expr}.scrollIntoView({block:'center',behavior:'instant'}); return 1})()`); await sleep(500); };
const skipTour = async () => { for (let i = 0; i < 4; i++) { await js("(()=>{[...document.querySelectorAll('button')].find(b=>/^Saltar$/.test(b.innerText.trim()))?.click(); return 1})()"); await sleep(600); } };

let id = null;
try {
  const email = `delivered+ayuda-eliminar-${Date.now().toString(36)}@resend.dev`;
  const { data: u, error } = await admin.auth.admin.createUser({ email, email_confirm: true, user_metadata: { business_name: "Mini abasto El Chino", first_name: "Ana", last_name: "Pérez", country: "VE", whatsapp: "584145550100", accepted_terms: true } });
  if (error) throw new Error(error.message);
  id = u.user.id;
  // A new owner meets the welcome carousel (2026-12-22); this one has nothing to learn from it.
  await admin.from("owners").update({ onboarding_completed_at: new Date().toISOString() }).eq("id", id);
  await call({ op: "login-as", email });
  await go("/dashboard", 8000);
  await skipTour();

  // 1. The card, in «Seguridad de la cuenta» since dashboard fa582a26 (2026-12-28).
  await go("/profile/seguridad", 8000);
  await waitFor(`Boolean(${CARD})`);
  await centre(CARD);
  await shot(S, 1, BTN("Eliminar"), { pad: 8 });

  // 2. What gets deleted, and the code.
  await click(BTN("Eliminar"), { wait: 1500 });
  await shot(S, 2, "Enviar código", { scope: DIALOG, crop: 640 });
  await click("Enviar código", { scope: DIALOG, wait: 1000 });
  await waitFor("document.body.innerText.includes('Escribe el código')", 40000);
  await knownCode(id);
  const INPUT = "js:document.querySelector('input[autocomplete=one-time-code]')";
  await shot(S, 3, INPUT, { scope: DIALOG, blur: false });
  console.log("paso del código:", await js("(document.querySelector('[role=dialog]')?.innerText ?? '').replace(/\\s+/g,' ').slice(0,400)"));

  // 3. The six digits send the form by themselves.
  await js(`(async()=>{const el=document.querySelector('input[autocomplete=one-time-code]'); el.focus(); document.execCommand('insertText', false, ${JSON.stringify(CODE)}); await new Promise(r=>setTimeout(r,1500)); return el.value})()`);
  if (!(await js("document.body.innerText.includes('Tu cuenta se eliminará el')"))) await click(BTN("Eliminar mi cuenta"), { wait: 1500 }).catch(() => null);
  await waitFor("document.body.innerText.includes('Tu cuenta se eliminará el')", 40000);
  await waitFor(`Boolean(${BTN("Cancelar eliminación").slice(3)})`, 30000).catch(async () => { await go("/profile/seguridad", 8000); });
  await js("document.querySelectorAll('[data-sonner-toaster]').forEach(e=>e.remove()); 1");
  await centre(BTN("Cancelar eliminación").slice(3));
  await shot(S, 4, BTN("Cancelar eliminación"), { pad: 8 });
  console.log("tarjeta:", await js(`(${BTN("Cancelar eliminación").slice(3)}.closest('section')?.innerText ?? '').replace(/\\s+/g,' ').slice(0,300)`));

  // 4. The strip on top of Inicio.
  await go("/dashboard", 8000);
  await skipTour();
  await waitFor("document.body.innerText.includes('Tu cuenta se eliminará el')", 30000);
  await shot(S, 5, "js:[...document.querySelectorAll('*')].filter(e=>e.children.length<4&&e.textContent.trim().startsWith('Tu cuenta se eliminará el')).pop()", { pad: 8 });
  console.log("franja:", await js("[...document.querySelectorAll('*')].filter(e=>e.children.length<4&&e.textContent.trim().startsWith('Tu cuenta se eliminará el')).pop()?.innerText.replace(/\\s+/g,' ')"));
} finally {
  if (id) {
    await admin.from("account_deletion_requests").delete().eq("owner_id", id);
    const d = await admin.auth.admin.deleteUser(id);
    const { data: o } = await admin.from("owners").select("id").eq("id", id);
    console.log(`limpieza: ${d.error?.message ?? "cuenta borrada por id"} · fichas ${o?.length}`);
  }
  await call({ op: "relogin" });
}
