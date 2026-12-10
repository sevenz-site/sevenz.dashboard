// PURE: no database, no server. Loads `lib/layaways/installment-status.ts` and checks what each
// installment row of a layaway says is left (CT-186).
//
// WHY IT EXISTS. Owner's decision of 2026-12-09, «Mostrar lo que queda de la cuota»: Luisa owed
// $1,50 of a $4,50 installment and her link said «Próxima cuota 5 ene · $4,50». Showing what is
// left made a second, older fault visible: after an early delivery that left a fiado AND a
// deadline change, the rows subtracted that fiado twice and owed less than the layaway. Both
// live in one function, which both faces and the T4 WhatsApp reminder read, so this suite pins
// the one invariant that matters: the rows' «Falta» adds up to «Falta para retirar».

const { installmentStatuses } = await import("../lib/layaways/installment-status.ts");

const rows = [];
const check = (name, pass, detail = "") => {
  rows.push({ name, pass });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
};
const r2 = (n) => Math.round(n * 100) / 100;
const today = "2026-12-09";
const missingOf = (out, c) => r2(out.flatMap((r) => r.parts).filter((p) => p.currency === c).reduce((s, p) => s + p.missing, 0));

// 1. Luisa's case: one row on 5 ene, $4,50 and €7,80; $3 paid after the initial one.
{
  const out = installmentStatuses({
    installments: [
      { number: 1, dueDate: "2027-01-05", currency: "USD", amount: 4.5 },
      { number: 1, dueDate: "2027-01-05", currency: "EUR", amount: 7.8 },
    ],
    remainingByCurrency: { USD: 1.5, EUR: 7.8 },
    today,
  });
  const usd = out[0]?.parts.find((p) => p.currency === "USD");
  const eur = out[0]?.parts.find((p) => p.currency === "EUR");
  check("1a. a Luisa le quedan $1,50 de la cuota de $4,50", usd?.missing === 1.5 && usd?.amount === 4.5, JSON.stringify(usd));
  check("1b. y los €7,80 enteros", eur?.missing === 7.8, JSON.stringify(eur));
  check("1c. sigue «Dentro del plazo»", out[0]?.status === "on_time", out[0]?.status);
}

// 2. What is left sits on the LAST installments: $10 + $10 + $10, $15 missing.
{
  const out = installmentStatuses({
    installments: [1, 2, 3].map((n) => ({ number: n, dueDate: `2027-0${n}-01`, currency: "USD", amount: 10 })),
    remainingByCurrency: { USD: 15 },
    today,
  });
  check(
    "2. $15 por pagar en tres cuotas de $10: pagada, $5 y $10",
    out[0].status === "paid" && out[1].parts[0].missing === 5 && out[2].parts[0].missing === 10,
    out.map((r) => r.parts[0].missing).join(" · "),
  );
}

// 3. Early delivery with a fiado, THEN a deadline change. Total $30, initial $5, $10 became a
// fiado, $5 paid after the initial one. `change_layaway_deadline` keeps the $5 installment it
// covers and re-spreads total − charged − initial − kept = $10 as two of $5. Missing: $10.
// Until 2026-12-09 the rows were walked with payments + charged = $15 and read all paid.
{
  const out = installmentStatuses({
    installments: [
      { number: 1, dueDate: "2026-12-01", currency: "USD", amount: 5 },
      { number: 2, dueDate: "2027-01-01", currency: "USD", amount: 5 },
      { number: 3, dueDate: "2027-02-01", currency: "USD", amount: 5 },
    ],
    remainingByCurrency: { USD: 10 },
    today,
  });
  check(
    "3. entrega anticipada con fiado y luego cambio de fecha: las cuotas suman los $10 que faltan",
    missingOf(out, "USD") === 10 && out[0].status === "paid" && out[1].status === "on_time",
    out.map((r) => `${r.status} ${r.parts[0].missing}`).join(" · "),
  );
}

// 4. Paid in full: every row «Pagado», nothing left.
{
  const out = installmentStatuses({
    installments: [1, 2].map((n) => ({ number: n, dueDate: `2027-0${n}-01`, currency: "EUR", amount: 6 })),
    remainingByCurrency: { EUR: 0 },
    today,
  });
  check("4. pagado entero: todas «Pagado»", out.every((r) => r.status === "paid") && missingOf(out, "EUR") === 0, out.map((r) => r.status).join(" · "));
}

// 5. An overdue row keeps what is left of it, not its whole amount.
{
  const out = installmentStatuses({
    installments: [
      { number: 1, dueDate: "2026-11-01", currency: "USD", amount: 4 },
      { number: 2, dueDate: "2027-01-01", currency: "USD", amount: 4 },
    ],
    remainingByCurrency: { USD: 7 },
    today,
  });
  check("5. cuota vencida con $1 abonado: «Falta $3»", out[0].status === "overdue" && out[0].parts[0].missing === 3, JSON.stringify(out[0].parts[0]));
}

// 6. Never negative, never more than the installment, whatever the figures.
{
  const out = installmentStatuses({
    installments: [{ number: 1, dueDate: "2027-01-01", currency: "USD", amount: 5 }],
    remainingByCurrency: { USD: 9 },
    today,
  });
  check("6. lo que falta nunca pasa de la cuota ni baja de cero", out[0].parts[0].missing === 5, JSON.stringify(out[0].parts[0]));
}

const failed = rows.filter((r) => !r.pass).length;
console.log(`\n${rows.length - failed}/${rows.length} pasan.`);
process.exit(failed ? 1 : 0);
