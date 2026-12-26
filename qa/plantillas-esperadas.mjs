// EL INVENTARIO DE PLANTILLAS, EN UN SOLO SITIO.
//
// What Meta approved for each template: the body parameters with their name
// and IN ORDER, and **which button it declares**. Meta rejects a message
// whole and in silence when its components do not match the template, so this
// is what keeps the code and the approved template from drifting apart with
// nobody seeing it.
//
// ===========================================================================
// WHY THE BUTTONS ARE HERE NOW, AND WHAT THEIR ABSENCE COST
//
// Until 2026-10-15 this table listed BODY parameters only. That absence was
// not a minor oversight: it was a blind spot shaped like a complete list. A
// shopping list that never mentions bread never makes you notice the bread is
// missing.
//
// What happened: `abono_confirmation_v2` was approved with its URL button
// STATIC -- the URL carried the literal text `{{share_token}}`, which Meta
// does not recognise as a variable -- while the code sent a parameter for it.
// Meta answered `132018` *"Button at index 0 of type Url does not require
// parameters"* and rejected the WHOLE message. 12 of 12 sends failed in
// production, zero receipts delivered, and the failure was never visible from
// the app: the shopkeeper registered the payment and the screen said fine.
//
// Three places should have caught it and none could:
//   1. This table, because buttons did not exist in it.
//   2. `qa/recibo-cliente.mjs`, which only checked whether the token was 16
//      characters or longer -- green while the send was broken.
//   3. The entry in `../docs/WHATSAPP-PLANTILLAS.md`, which describes what was
//      SUBMITTED for approval, not what Meta APPROVED. Two different things,
//      and nobody opened the second one.
//
// ===========================================================================
// HOW A BUTTON IS DESCRIBED HERE
//
//   boton: null              -> the template declares NO button. No component
//                              is sent. Sending one makes it fail.
//   boton: "sin_parametros"  -> the template DOES declare buttons, but none
//                              takes values at send time: a fixed URL, or a
//                              quick reply. No component is sent either.
//   boton: "url_suffix"      -> URL button with a dynamic `{{1}}` suffix. ONE
//                              component `{type:"button", sub_type:"url",
//                              index:"0"}` is sent, with a single parameter
//                              `{type:"text", text:<suffix>}` and
//                              **no `parameter_name`**.
//
// `null` AND `"sin_parametros"` BEHAVE IDENTICALLY WHEN SENDING AND ARE STILL
// TWO DIFFERENT VALUES, on purpose. This table is not only a check: it is the
// only place in the repo that records what Meta approved. Writing "none" for
// a template that does have a button would be exactly the kind of false
// record that caused the 2026-10-15 failure -- and the day someone wants to
// make one of those buttons dynamic, the difference between "there is no
// button" and "there is one and it is fixed" is precisely what they need.
//
// THE `parameter_name` PART IS HALF THE FAILURE AND DESERVES WRITING DOWN:
// the body uses `parameter_format: NAMED` and its parameters DO carry a name;
// a URL button's suffix is POSITIONAL and does not, even when the body is
// named. Confirmed in writing by Kapso on 2026-10-15.
//
// THE REAL SOURCE OF TRUTH IS `../docs/WHATSAPP-PLANTILLAS.md`. This is its
// executable copy: when the two disagree, the document wins and this is what
// gets corrected. And the document, in turn, is only worth anything if
// somebody opened the approved template and compared it -- see the rule in
// CLAUDE.md.
//
// CUANDO SE APRUEBE UNA PLANTILLA NUEVA, su fila entra aquí. Una suite no
// puede vigilar una plantilla de la que nunca ha oído hablar.

export const PLANTILLAS_ESPERADAS = {
  // ── Dueño ───────────────────────────────────────────────────────────────
  //
  // `cartera_summary_v2` sustituyó a la v1 el 2026-10-14. El parámetro sigue
  // llamándose `customer_name` aunque lleve el nombre del DUEÑO: fue la
  // propuesta inicial de Kapso y quedó así al aprobarse la v1. Renombrarlo
  // convertiría un cambio de pie en un cambio de integración.
  //
  // TWO OF THE THREE DO CARRY A BUTTON, and the first version of this table
  // -- written on that same 2026-10-15 -- said none did. It was corrected by
  // opening each template's entry instead of assuming, which is literally the
  // rule that had just been written. None takes values at send time: both URL
  // buttons point at a fixed `https://app.sevenz.site`.
  //
  // `cartera_summary_v2` IS NOW CONFIRMED, and this comment said the opposite
  // for a few hours on 2026-10-15. It claimed zero rows in production; a count
  // by template that same afternoon returned 7 rows, all `ok = true`. So a
  // template with a FIXED URL button sends correctly when the code sends no
  // button component -- measured, not argued. `cartera_attention`, which
  // declares no button at all, is confirmed too: 18 of 18.
  //
  // `cartera_pausada` IS STILL UNCONFIRMED: zero rows ever, because nobody has
  // been paused in the window. It is the one left where a dynamic button we do
  // not know about would fail the whole message in silence -- and it would
  // fail for the owner who most needs to read it. See `MS-42`.
  cartera_summary_v2: {
    cuerpo: ["customer_name", "amount_due", "overdue_clients"],
    // Fixed URL "Ver mi cartera" -> https://app.sevenz.site
    boton: "sin_parametros",
  },
  cartera_pausada: {
    cuerpo: ["owner_name", "amount_due", "overdue_clients"],
    // Two of them: fixed URL "Ver cartera" and quick reply "Reactivar cuenta".
    boton: "sin_parametros",
  },
  cartera_attention: {
    cuerpo: ["owner_name", "overdue_clients", "due_this_week", "viewed_no_payment"],
    boton: null,
  },

  // Goes to the owner of Sevenz, not to a shopkeeper (PL-25). Approved, and compared on
  // 2026-11-06 against the Kapso preview: body and footer match, no button. The code does
  // not send it yet; `/api/cron/rate-health` is where it will be wired.
  tasa_retenida_aviso: {
    cuerpo: ["currency", "hours", "held_rate", "since_date"],
    boton: null,
  },

  // The second factor (C1 of PL-22). Approved as Authentication, and the owner confirmed it
  // in Meta's own preview on 2026-11-07: Spanish, «Copiar código». Kapso's preview shows it in
  // English, and that is the preview, not the template. Its shape is Meta's, not ours: the
  // body is POSITIONAL, with no `parameter_name`, and the copy button goes as a url button
  // carrying the code again. `problemaDelBoton` expects a 16-character suffix, so a 6-digit
  // code would fail it: no suite calls it for this row yet, and one that does has to allow it.
  login_code: {
    cuerpo: ["1"],
    boton: "url_suffix",
    cuerpoPosicional: true,
  },

  // Approved and compared on 2026-11-07: body, footer and «No fui yo» match, and the editor
  // shows the button's address ending in {{1}}, so it is dynamic. Behind ACCOUNT_CHANGE_ALERTS
  // (PL-40): the code calls it and nothing goes out until that switch is on.
  account_change_alert: {
    cuerpo: ["what", "new_value", "when"],
    boton: "url_suffix",
  },

  // Approved as Utility and compared on 2026-11-09: body, bullets, footer and «No fui yo» match,
  // and the Kapso editor shows the address ending in {{1}}, so the button is dynamic. Behind
  // NEW_DEVICE_ALERTS (PL-40): the code calls it and nothing goes out until that switch is on.
  new_device_login_alert: {
    cuerpo: ["when", "device", "place"],
    boton: "url_suffix",
  },

  // Approved as Utility on 2026-11-12 (owner's report). Body, bullets, footer and the STATIC
  // button «Ver mi negocio» → https://app.sevenz.site were compared with Kapso's preview that
  // day. The variable NAMES and ORDER were the draft's (curl of 2026-11-09) until 2026-11-13,
  // when the owner pasted Kapso's curl for the APPROVED template: same three named parameters
  // in this order, `es`, the owners' number, no button component.
  account_ready: {
    cuerpo: ["owner_name", "business_name", "trial_end_date"],
    boton: "sin_parametros",
  },

  // Approved on 2026-11-07; body, footer and button text compared with Kapso's preview that
  // day. The variable names are compared since 2026-11-13: Kapso's curl for the approved
  // template, pasted by the owner, shows these two named parameters in this order, `es`, the
  // owners' number and no button component (its button is a fixed URL).
  prueba_por_vencer: {
    cuerpo: ["owner_name", "trial_end_date"],
    boton: "sin_parametros",
  },

  // THE INACTIVITY NUDGES (MS-53), sent from `lib/whatsapp/inactivity-nudge.ts`. APPROVED AS
  // MARKETING, read back from Meta through Kapso on 2026-11-17: one named parameter, `es`, the
  // owners' number, footer present and a FIXED URL button «Abrir Sevenz» →
  // https://app.sevenz.site/. Bodies compared character by character with their fichas.
  // `inactive_nudge_tax_invoice` is approved too and deliberately absent: it is never sent
  // («Las 4, sin SENIAT»), so a call to it must not be recognised here.
  inactive_nudge_credit: { cuerpo: ["owner_name"], boton: "sin_parametros" },
  inactive_nudge_catalog: { cuerpo: ["owner_name"], boton: "sin_parametros" },
  inactive_nudge_inventory: { cuerpo: ["owner_name"], boton: "sin_parametros" },
  inactive_nudge_cash_sales: { cuerpo: ["owner_name"], boton: "sin_parametros" },

  // THE BUSINESS FAMILY, sent from 2026-11-13 (v0.6.0, `lib/whatsapp/business-weekly.ts`).
  // All three carry a FIXED URL button to a section of Reportes (`lib/whatsapp/destinos.ts`).
  //
  // `atencion_negocio` IS COMPARED: on 2026-11-09 Kapso's curl showed these six named
  // parameters in this order and no button component, and the owner gave the button's address
  // from the editor. Approved by Meta on 2026-11-12.
  //
  // `negocio_resumen` AND `atencion_cobros` ARE COMPARED TOO, on 2026-11-13: the owner pasted
  // Kapso's curl for both approved templates. Same named parameters in this order, language
  // `es`, sent from the owners' number (1373508439159674), and no button component -- a fixed
  // button. Before that day only the preview had been compared (2026-11-07), which shows
  // neither variable names nor the button's URL type.
  negocio_resumen: {
    cuerpo: ["owner_name", "amount_due", "overdue_summary", "sales_summary"],
    boton: "sin_parametros",
  },
  atencion_cobros: {
    cuerpo: ["owner_name", "overdue_summary", "due_summary"],
    boton: "sin_parametros",
  },
  atencion_negocio: {
    cuerpo: ["owner_name", "overdue_summary", "due_summary", "out_of_stock", "low_stock", "open_orders"],
    boton: "sin_parametros",
  },
  // COMPARED ON 2026-11-15 against Kapso's curl, pasted by the owner the day Meta approved
  // them: named parameters in this order, language `es`, the owners' number, and no button
  // component («los botones tienen URL fija y no requieren parámetros»). Both match what
  // `mondayPlan` sends. `ventas_resumen` was approved the same day; its curl came a message
  // later and was compared the same way, with the same result.
  ventas_resumen: {
    cuerpo: ["owner_name", "sales_summary"],
    boton: "sin_parametros",
  },
  negocio_estado: {
    cuerpo: ["owner_name", "clients_count", "products_count"],
    boton: "sin_parametros",
  },
  primera_semana: {
    cuerpo: ["owner_name", "sales_summary", "amount_due"],
    boton: "sin_parametros",
  },

  // APPROVED BY META, reported by the owner on 2026-11-16 with Kapso's curl for both. Compared
  // that day: named parameters in this order, language `es`, the owners' number
  // (1373508439159674), and no button component -- Kapso: «ambos botones tienen URL fija; no
  // requieren parámetros adicionales al enviar». NOT compared: category, body text, footer and
  // the button's text and address, which the curl does not carry. NOTHING SENDS THEM YET:
  // `thursdayPlan` skips a Thursday with products and no debts (`sin_cobros`), and no code
  // builds the monthly close. The rows are here so the day a send is written, a parameter out
  // of place fails a suite instead of being rejected by Meta in silence.
  atencion_productos: {
    cuerpo: ["owner_name", "out_of_stock", "low_stock", "open_orders"],
    boton: "sin_parametros",
  },
  cierre_mensual: {
    cuerpo: ["owner_name", "month_name", "sales_summary", "profit_summary", "lines_without_cost"],
    boton: "sin_parametros",
  },

  // ── Cliente ─────────────────────────────────────────────────────────────
  //
  // Las dos que se lanzan. `fiado_notification_v2`, `pending_balance_weekly`,
  // `overdue_payment` y `payment_due_today` existen pero NO se lanzan en esta
  // etapa (MS-38), así que no están aquí: una fila para algo que nadie manda
  // es una fila que nadie comprueba.
  //
  // BOTH ARE NEW VERSIONS FROM 2026-10-15, and not for fun. Kapso confirmed
  // that an approved template is NOT editable: fixing the button meant
  // creating `abono_confirmation_v3` and `payment_due_date_v2`. The previous
  // ones stay approved and unused -- which is why they are NOT in this table:
  // if somebody sends them again, the suite failing to recognise them is
  // exactly the warning that is needed.
  //
  // `abono_confirmation_v3` IS CONFIRMED IN PRODUCTION, 2026-10-16 at 03:26
  // UTC: a real payment, `ok = true`, a message id back from Meta, no error,
  // and `phone_number_id` the clients' number. It is the first receipt a
  // Sevenz client has ever actually received -- the 46 before it were rejected
  // whole. `payment_due_date_v2` is NOT confirmed yet: it has never fired in
  // production, and the first chance is the 13:00 UTC cron.
  //
  // v3 -> v4 ON 2026-12-22, read from Meta through Kapso that day (APPROVED, UTILITY, es, NAMED):
  // the body says «Te queda por pagar {{new_balance}}.», the same four variables in the same
  // order, the antifraud footer, «Ver mi saldo» with a dynamic https://app.sevenz.site/s/{{1}}.
  // The same day installment_due_soon_v2, overdue_debt_warning_v2 and layaway_installment_due_v2
  // were read and compared the same way. The four previous names are out of this table on
  // purpose: the code no longer sends them, and a send under one of them must fail here.
  abono_confirmation_v4: {
    cuerpo: ["client_name", "payment_amount", "business_display", "new_balance"],
    boton: "url_suffix",
  },
  // THE NOTICES PER CUOTA, approved by Meta and compared with their specs on 2026-11-22 (the
  // owner sent the approved bodies from Kapso; Kapso's own curl gave the parameter order and the
  // dynamic button). They replaced `payment_due_date_v2` the same day, which is why that one is
  // no longer here: if anybody sends it again, this table not knowing it is the warning.
  installment_due_soon_v2: {
    cuerpo: ["client_name", "installment", "business_name", "due_date", "installment_due", "amount_due"],
    boton: "url_suffix",
  },
  overdue_debt_warning_v2: {
    cuerpo: ["client_name", "installment", "business_name", "days_overdue", "installment_due", "amount_due"],
    boton: "url_suffix",
  },
  // THE LAYAWAY FAMILY (CT-186, stage 7), on the clients' number. All three approved by Meta and
  // compared with their specs on 2026-12-08: the owner sent Kapso's previews (body line by line,
  // bullets, footer, «Ver mi apartado») and Kapso's curls (parameter names and order, dynamic
  // button on https://cliente.sevenz.site/s/{{1}}). `layaway_created` is the body corrected on
  // 2026-12-06, closing on a fixed line after Meta rejected one ending in a variable.
  // No code sends them yet: stage 7 wires them up behind Max and the owner's switch.
  layaway_created: {
    cuerpo: ["client_name", "business_name", "layaway_name", "products", "total", "paid", "deadline", "cancellation_terms"],
    boton: "url_suffix",
  },
  layaway_ready_for_pickup: {
    cuerpo: ["client_name", "layaway_name", "business_name", "payment_amount", "paid", "products"],
    boton: "url_suffix",
  },
  layaway_installment_due_v2: {
    cuerpo: ["client_name", "installment", "layaway_name", "business_name", "due_date", "installment_due", "remaining"],
    boton: "url_suffix",
  },
};

/**
 * Checks a button component against what the template declares.
 *
 * It lives here rather than inside each suite because all three ask the same
 * question, and three copies of this check would end up disagreeing -- which
 * is exactly the shape of the failure this function exists to close.
 *
 * Returns `null` when fine, or a sentence saying what is wrong. That sentence
 * is printed for the user to read, so it stays in Spanish.
 */
export function problemaDelBoton(plantilla, componenteBoton) {
  const esperado = PLANTILLAS_ESPERADAS[plantilla];
  if (!esperado) return `plantilla desconocida: ${plantilla}`;

  if (esperado.boton === null || esperado.boton === "sin_parametros") {
    if (!componenteBoton) return null;
    return esperado.boton === null
      ? "no declara botón y se está mandando uno"
      : "sus botones no toman valores al enviar y se está mandando un componente";
  }

  if (!componenteBoton) return "declara un botón de URL y no se manda ninguno";
  if (componenteBoton.sub_type !== "url") return `sub_type ${componenteBoton.sub_type}, se esperaba url`;
  if (componenteBoton.index !== "0") return `index ${componenteBoton.index}, se esperaba "0"`;

  const params = componenteBoton.parameters ?? [];
  if (params.length !== 1) return `${params.length} parámetros, se esperaba 1`;

  const p = params[0];
  if (p.type !== "text") return `parámetro de tipo ${p.type}, se esperaba text`;
  if (typeof p.text !== "string" || p.text.length < 16) return `sufijo sospechoso: ${p.text}`;

  // THE 2026-10-15 FAILURE, TURNED INTO A CHECK. A URL suffix is positional;
  // `parameter_name` belongs to the body only. With it, Meta returns 132018
  // and discards the whole message.
  if ("parameter_name" in p) return `lleva parameter_name "${p.parameter_name}" y un sufijo de URL es posicional`;

  return null;
}

// El número desde el que sale cada audiencia (MS-24). Mandar un aviso de dueño
// por el número de clientes no se vería en ninguna parte —el mensaje llegaría
// igual— y arriesgaría la reputación limpia que lleva lo que ya funciona.
export const PHONE_ID_OWNERS = "1373508439159674"; // +1 202 915 8501
export const PHONE_ID_CLIENTS = "1329482340254222"; // +1 201 908 5747
