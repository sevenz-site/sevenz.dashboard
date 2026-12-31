import type { UsdEurDecimals } from "@/lib/money/decimals";
// THE EVENT CATALOGUE, AS TYPES.
//
// `track` and `trackServer` only accept a name listed here, and an event with a
// shape below only accepts that shape. A typo in a name or a missing property
// now fails `tsc`, where before it created a second column in Mixpanel that
// nobody noticed. `Movement Added` vanished on 2026-10-24 for the same reason:
// nothing in the repo knew which events were supposed to exist.
//
// The human side of this list, with each event's business question and its
// funnels, is `../docs/Sevenz-Eventos-Mixpanel.xlsx`. The `analytics-event` skill
// keeps the two in step.
//
// Names are English, `Object Verb` in the past tense. Properties are English
// `snake_case`, and their values are codes, never prose: a reason written as a
// sentence cannot be grouped. Never here: names, phones, documents, tokens, or
// the text of a search or a note. Internal ids are fine, by the owner's decision
// of 2026-11-04.

type CurrencyKey = "usd" | "eur" | "cop" | "usdt" | "ves";

// One number per currency and never a total across them: dollars and euros do
// not add up. `lib/analytics/amounts.ts` builds these.
// The same list as `CodePurpose` in lib/security/code-text.ts. `delete_account` since
// 2026-11-27 (PL-48 step 1.3): the Second Factor Code events carry it as their `purpose`.
type CodePurpose = "login" | "enable" | "password" | "number" | "admin_email" | "delete_account";
type CodeChannel = "whatsapp" | "email";

export type Money<P extends string> = Partial<Record<`${P}_${CurrencyKey}`, number>>;

export type EntryPoint =
  | "register"
  | "client_profile"
  | "new_client"
  | "payment_no_fiados"
  | "transaction_detail"
  | "report"
  | "sale_step_client"
  | "order_step_client"
  // CT-182, 2026-11-23: a sale started from the scanner's «Vender» or «Guardar y vender».
  | "scanner"
  // 2026-12-11: «Registrar fiado» / «Registrar abono» in the long-press menu of a client list.
  | "client_list_menu";

// Ties the steps of one attempt together, so a funnel can hold it constant.
export type FlowContext = { flow_id?: string; entry_point?: EntryPoint };

export type TransactionType = "fiado" | "old_debt" | "payment" | "return";
export type PaymentForm = "cash" | "fiado" | "partial" | "saldo" | "mixed";

export type SaleRejectionReason =
  | "paused_account"
  | "empty_sale"
  | "too_many_lines"
  | "client_not_found"
  | "context_unavailable"
  | "products_unreadable"
  | "order_not_found"
  | "order_part_registered"
  | "product_gone"
  | "invalid_quantity"
  | "currency_not_allowed"
  | "below_minimum"
  | "price_missing"
  | "payment_currency_invalid"
  | "rate_missing"
  | "invalid_amount"
  | "payment_method_invalid"
  | "overpayment"
  | "walk_in_debt"
  | "walk_in_credit"
  | "credit_changed"
  | "term_missing"
  | "term_invalid"
  | "installments_invalid"
  | "db_error";

export type PaymentRejectionReason =
  | "paused_account"
  | "client_not_found"
  | "fiado_not_found"
  | "fiado_settled"
  | "no_open_fiados"
  | "fiados_unreadable"
  | "rate_missing"
  | "conversion_failed"
  | "invalid_amount"
  | "exceeds_debt"
  | "exceeds_fiado"
  | "split_incomplete"
  | "split_invalid"
  | "mixed_currencies"
  | "duplicate_fiado"
  | "payment_method_invalid"
  | "db_error";

export type ReturnRejectionReason =
  | "paused_account"
  | "invalid_quantity"
  | "refund_method_invalid"
  | "not_found"
  | "no_products"
  | "sale_deleted"
  | "quantity_exceeded"
  | "sale_value_exceeded"
  | "no_value"
  | "fiado_settled"
  | "exceeds_fiado"
  | "split_mismatch"
  | "debt_in_currency"
  | "has_fiado"
  | "no_client"
  | "db_error";

export type DeleteRejectionReason =
  | "paused_account"
  | "not_found"
  | "credit_spent"
  | "has_returns"
  | "db_error";

export type RestoreRejectionReason =
  | "paused_account"
  | "not_found"
  | "client_deleted"
  | "client_trashed"
  | "already_returned"
  | "fiado_deleted"
  | "no_longer_fits"
  // CT-105: the order this sale came from was registered again after the sale was deleted.
  | "order_registered_again"
  | "db_error";

// Every layaway door shares one list: the database answers them all with the same codes.
export type LayawayRejectionReason =
  | "paused_account"
  | "no_session"
  | "not_found"
  | "closed"
  | "empty_layaway"
  | "too_many_lines"
  | "client_invalid"
  | "term_invalid"
  | "installments_invalid"
  | "context_unavailable"
  | "lines_refused"
  | "zero_total"
  | "currency_not_in_layaway"
  | "currency_paid"
  | "payment_method_invalid"
  | "rate_missing"
  | "invalid_amount"
  | "exceeds_remaining"
  | "retention_missing"
  | "retention_invalid"
  | "no_lines"
  | "line_invalid"
  | "fiado_missing"
  | "changed_meanwhile"
  | "canceller_missing"
  | "settlement_invalid"
  | "fiado_invalid"
  | "debt_in_currency"
  | "deadline_invalid"
  | "reason_too_long"
  | "has_payments"
  | "has_deliveries"
  | "order_reregistered"
  | "db_error";

export type CatalogOrderRejectionReason =
  | "invalid_link"
  | "too_many_orders"
  | "invalid_name"
  | "invalid_document"
  | "invalid_whatsapp"
  | "empty_cart"
  | "too_many_products"
  | "product_gone"
  | "invalid_quantity"
  | "below_minimum"
  | "price_missing"
  | "currency_invalid"
  | "rate_missing"
  | "db_error";

type PublicContext = { client_id?: string; viewer_signed_in?: boolean };

export type NewClientRejectionReason =
  | "paused_account"
  | "name_missing"
  | "document_missing"
  // Since 2026-12-11 (migration 263): the optional email did not look like one.
  | "invalid_email"
  | "duplicate_document"
  | "invalid_debt"
  | "db_error";

// `photo` and `excel` since 2026-12-19: the same form, opened from a line of «Crear desde foto (AI)»
// or from a row of «Importar excel». Before that day both arrived as `wizard`.
// `assistant` since MS-58: a product created inside the assistant's short sale form (D40).
export type ProductSource = "wizard" | "quick_sheet" | "photo" | "excel" | "assistant";
// Why a file of «Importar excel» was not read, or its products not saved.
export type SheetFailReason =
  | "too_large"
  | "too_many_rows"
  | "old_format"
  | "pdf"
  | "unsupported"
  | "empty"
  | "damaged"
  | "paused_account"
  | "invalid_rows"
  | "db_error";
// Where an EDIT came from. `sale_edit` is its own value (owner's decision of 2026-11-27,
// «un valor propio "sale_edit"»): a catalogue product edited from inside a sale. It is not
// `quick_sheet`, which is the sale's quick sheet reopening the product it has just created.
export type ProductUpdateSource = ProductSource | "sale_edit";
export type ProductRejectionReason =
  | "paused_account"
  | "validation"
  | "photo_gone"
  | "foreign_category"
  | "db_error";

export type ImportRejectionReason =
  | "paused_account"
  | "empty_batch"
  | "rate_missing"
  | "hidden_client"
  | "invalid_client"
  | "document_missing"
  | "duplicate_in_batch"
  | "document_taken"
  | "db_error"
  | "refused";

// Which limit raised the Max plan notice. "layaway" is for the layaway notice (1f), when
// that session builds it.
export type MaxUpsellFeature = "photos" | "layaway" | "employees";

export type ConsentFlow ="sale" | "payment" | "new_client" | "import";

type Loose = Record<string, unknown>;

export type EventProps = {
  // ── Transactions ───────────────────────────────────────────────────────
  "Sale Completed": FlowContext &
    Money<"total"> &
    Money<"collected"> &
    Money<"owed"> &
    Money<"credit_used"> & {
      sale_id: string;
      client_id: string;
      origin: "wizard" | "catalog_order" | "assistant";
      payment_form: PaymentForm;
      client_kind: "named" | "walk_in";
      lines: number;
      units: number;
      without_product: boolean;
      currencies_count: number;
      charges_count: number;
      used_credit: boolean;
      has_term: boolean;
      installments: number;
      // V9 (MS-58), since 2026-12-30: lines brought from a colleague, which do not move stock.
      // Absent before that day, so 0 and absent are not the same.
      from_elsewhere_lines?: number;
    };
  "Sale Rejected": FlowContext & {
    origin: "wizard" | "catalog_order" | "assistant";
    reason: SaleRejectionReason;
  };
  "Sale Deleted": {
    sale_id: string;
    client_id: string;
    charges_deleted: number;
    // The abonos that went with it, since 2026-12-19: the count `Transaction Deleted` carries,
    // now that a fiado born in a sale is deleted as a sale.
    payments_deleted: number;
    from_order: boolean;
    restorable: boolean;
  };
  "Payment Recorded": FlowContext &
    Money<"amount"> & {
      movement_id: string | null;
      group_id?: string;
      client_id: string;
      mode: "split" | "directed";
      lines: number;
      entry_currency: string | null;
      crosses_books: boolean;
      settles_debt: boolean;
      consent_declared: boolean;
    };
  "Payment Rejected": FlowContext & {
    mode: "split" | "directed";
    reason: PaymentRejectionReason;
  };
  "Return Recorded": FlowContext &
    Money<"value"> &
    Money<"to_own"> &
    Money<"to_fiados"> &
    Money<"to_credit"> &
    Money<"to_cash"> & {
      return_id: string | null;
      movement_id: string | null;
      client_id: string;
      sale_kind: "fiado" | "cash";
      quantity: number;
    };
  "Return Rejected": FlowContext & {
    sale_kind: "fiado" | "cash";
    reason: ReturnRejectionReason;
  };
  "Old Debt Recorded": Money<"amount"> & {
    client_id: string;
    has_term: boolean;
    installments: number;
  };
  "Transaction Deleted": {
    movement_id: string;
    client_id: string;
    transaction_type: TransactionType;
    payments_deleted: number;
  };
  "Transaction Delete Rejected": {
    target: "movement" | "sale";
    reason: DeleteRejectionReason;
  };
  "Transaction Restored": {
    movement_id: string;
    client_id: string;
    transaction_type: TransactionType;
    revived_sale: boolean;
    source: "notification";
  };
  "Transaction Restore Rejected": { reason: RestoreRejectionReason };
  // CT-105: a sale with no fiado restored from its bell notice. Its business question is at the
  // `trackServer` call in `restaurarVenta`.
  "Sale Restored": {
    sale_id: string;
    client_id: string;
    from_order: boolean;
    source: "notification";
  };

  // ── Layaways (CT-186, since 2026-12-04) ────────────────────────────────
  // Business question: the owner's request of 2026-11-04, «Todas las transacciones deben
  // tener eventos», applied to the layaway. See each `trackServer` call for what it decides.
  "Layaway Created": FlowContext &
    Money<"total"> &
    Money<"initial_payment"> & {
      layaway_id: string;
      client_id: string;
      // «assistant» since V17 (MS-58, 2026-12-30): set aside from the assistant's chat.
      origin: "wizard" | "catalog_order" | "assistant";
      lines: number;
      units: number;
      currencies_count: number;
      has_initial_payment: boolean;
      // «VES» when the initial payment was typed in bolívares; null without one.
      initial_payment_entry: string | null;
      term_days: number;
      installments: number;
      retention: "none" | "percent" | "amounts";
      retention_percent: number | null;
    };
  "Layaway Rejected": FlowContext & {
    origin: "wizard" | "catalog_order" | "assistant";
    reason: LayawayRejectionReason;
  };
  "Layaway Payment Recorded": Money<"amount"> & {
    layaway_id: string;
    client_id: string;
    currency: string;
    entry_currency: string;
    // This payment left nothing to pay in its currency.
    completes_currency: boolean;
  };
  "Layaway Delivered": {
    layaway_id: string;
    client_id: string;
    sale_id: string | null;
    lines_delivered: number;
    fully_delivered: boolean;
    // Currencies the payments did not cover, left as a fiado (frame 9).
    fiados_created: number;
  };
  "Layaway Cancelled": Money<"refunded"> &
    Money<"retained"> &
    Money<"to_credit"> &
    Money<"to_fiados"> & {
      layaway_id: string;
      client_id: string;
      cancelled_by: "client" | "business";
      moved_to_other_product: boolean;
      // Lines whose added units did not go back to the inventory.
      stock_discarded_lines: number;
    };
  "Layaway Deadline Changed": {
    layaway_id: string;
    days_to_deadline: number;
    installments: number;
    has_reason: boolean;
  };
  "Layaway Deleted": { layaway_id: string; client_id: string; from_order: boolean };
  "Layaway Restored": { layaway_id: string; client_id: string; stock_added_lines: number };
  "Layaway Action Rejected": {
    action: "payment" | "delivery" | "cancel" | "deadline" | "delete" | "restore";
    reason: LayawayRejectionReason;
  };
  // Business question: which filter does the owner open the list for? If «Por entregar»
  // dominates, the list exists to deliver, and Inicio's card could land there directly. A gesture,
  // sent from the browser, so a floor. Filed under the owner.
  "Layaway List Filtered": {
    filter: "all" | "in_progress" | "to_deliver" | "overdue";
    // How many layaways the chosen pill holds.
    count: number;
  };

  // ── The steps of the owner's funnels. Gestures, so they go through the browser
  // and are a floor; what was saved is counted by the server events above. ───────
  "Register Menu Opened": { surface: "fab" | "desktop_button" | "report"; screen: string };
  "Register Option Selected": { option: "new_client" | "sale_or_fiado" | "payment"; surface: "fab" | "desktop_button" | "report" };
  "New Client Started": FlowContext;
  "New Client Details Completed": FlowContext & {
    has_document: boolean;
    has_phone: boolean;
    duplicate_document: boolean;
  };
  "New Client Rejected": FlowContext & { reason: NewClientRejectionReason };
  "Sale Started": FlowContext & { has_client: boolean };
  // `scan` since 2026-11-23 (CT-182): a code read inside the sale, camera or gun.
  "Sale Product Added": FlowContext & { added_via: "catalog" | "quick_create" | "scan"; cart_lines: number };
  "Sale Cart Confirmed": FlowContext & { lines: number; units: number; currencies_count: number };
  // «Omitir», 2026-11-25: the sale goes on with an amount and no product.
  "Sale Products Skipped": FlowContext;
  "Sale Amount Confirmed": FlowContext & { currencies_count: number; has_description: boolean };
  "Sale Payment Decided": FlowContext & { currency: string; decision: "full" | "partial" | "none" };
  "Sale Client Step Viewed": FlowContext;
  "Sale Client Chosen": FlowContext & {
    method: "existing" | "inline_new" | "walk_in" | "duplicate_separate" | "duplicate_existing";
  };
  "Mala Paga Warning Answered": FlowContext & { choice: "cancel" | "proceed"; flow: "sale" | "order" };
  "Sale Receipt Shared": { sale_id: string; method: "native" | "download" | "text" };
  "Payment Started": FlowContext & { mode: "split" | "directed" };
  "Payment Client Selected": FlowContext;
  "Payment Manual Split Opened": FlowContext;
  "Payment Submitted": FlowContext & { split: "auto" | "manual" | "directed"; entry_currency: string };
  "Payment Receipt Shared": { movement_id: string; method: "native" | "download" | "text" };
  "Return Started": FlowContext & { sale_kind: "fiado" | "cash" };

  "Product Creation Started": FlowContext;
  "Product Edit Started": FlowContext & { product_id: string };
  "Product Step Completed": FlowContext & { mode: "create" | "edit"; step: "info" | "price" | "details" };
  "Product Creation Rejected": FlowContext & { source: ProductSource; reason: ProductRejectionReason };
  "Product Created": FlowContext & {
    product_id: string;
    source: ProductSource;
    has_cost: boolean;
    has_wholesale: boolean;
    has_photo: boolean;
    has_description: boolean;
    has_category: boolean;
    has_supplier: boolean;
    published: boolean;
    satellites_failed: boolean;
    photo_count: number;
  };
  // `source` since v0.14.0. Events before it carry none: the series by source starts there.
  "Product Updated": FlowContext & {
    source: ProductUpdateSource;
    product_id: string;
    fields_changed: string[];
    // Absent from `photo` and `excel`: those only write the stock or the price.
    photo_count?: number;
  };
  // One per photo. Its comment, with the question it answers, is in `app/api/extract-productos`.
  "Product Photo Read": {
    result: "read" | "failed";
    document_kind?: "factura" | "nota_entrega" | "ticket" | "producto" | "otro";
    lines_read?: number;
    lines_to_review?: number;
    lines_matched?: number;
    lines_in_packs?: number;
    currency_seen?: boolean;
    already_added?: boolean;
    // Whether the invoice was kept with its photo (CT-197). Absent: it is not one, or the account is paused.
    invoice?: "saved" | "failed";
  };
  // Its comment is in `components/suppliers/invoice-detail.tsx`; the other three, in `app/(app)/proveedores/actions.ts`.
  "Supplier Invoice Opened": { entry_point: "suppliers" | "reports" | "product" };
  "Supplier Invoice Corrected": { fields: string[] };
  "Supplier Invoice Deleted": { had_photo: boolean };
  "Supplier Invoice Rejected": { action: "correct" | "delete"; reason: "account_paused" | "not_found" | "invalid_value" | "duplicate_number" | "system_error" };
  // V16 (MS-58). The question each answers is above `registrarVenta`'s and `marcarDeudaPagada`'s calls.
  "Supplier Debt Recorded": Money<"amount"> & { sale_id: string; debts: number; suppliers: number };
  "Supplier Debt Paid": Money<"amount"> & { days_open: number };
  "Supplier Debt Payment Rejected": { reason: "account_paused" | "not_pending" | "system_error" };
  // Its comment, with the question it answers, is above `createProductsFromSheet`.
  "Product Excel Used": FlowContext & {
    action: "file_read" | "file_rejected" | "products_saved" | "save_rejected";
    reason?: SheetFailReason;
    // Every row with data, titles included: from the file as it was read.
    rows_in_file?: number;
    // The rows that turned out to be products, once the columns were confirmed.
    products_found?: number;
    columns_corrected?: number;
    products_created?: number;
    products_refused?: number;
    published?: boolean;
  };
  "Product Publication Changed": { product_id: string; published_retail: boolean; published_wholesale: boolean };
  "Product Deleted": { product_id: string };
  "Product Restored": { product_id: string };
  "Category Changed": { action: "create" | "rename" | "delete" };
  "Catalog Link Shared": { method: "native" | "clipboard" };
  "Product Link Shared": { product_id: string };
  "Catalog Preview Opened": Record<string, never>;

  "Order Opened": { order_id: string };
  "Order Customer Contacted": { order_id: string };
  "Order Registration Started": FlowContext & { order_id: string };
  "Order Step Viewed": FlowContext & { order_id: string; step: "blocks" | "confirm" | "payment" | "client" };
  "Order Currency Registered": FlowContext & {
    order_id: string;
    // null when the currency was set aside as a layaway (CT-186, frame 14): then `layaway_id`.
    sale_id: string | null;
    layaway_id: string | null;
    // «sale» or «layaway»: which operation this currency became. Every event before 2026-12-04
    // lacks it and was a sale.
    operation: "sale" | "layaway";
    currency: string;
    currencies_left: number;
    // Products the shopkeeper added on step 1/3 that the customer did not order
    // (2026-11-19). 0 on every sale before that day.
    added_lines: number;
  };
  "Order Registration Rejected": FlowContext & { order_id: string; currency: string };
  "Order Status Changed": { order_id: string; action: "discard" | "restore" };
  "Import Started": { batch_id?: string };
  "Import Photos Selected": { batch_id: string; photos_count: number; photos_dropped: number };
  "Import Review Opened": { batch_id?: string; rows_count: number; photos_ok: number; photos_failed: number };
  "Import Currency Chosen": { batch_id?: string; choice: string };
  "Import Upload Tapped": { batch_id?: string; door: "detail" | "list"; clients_selected: number };
  "Import Rejected": { batch_id?: string; reason: ImportRejectionReason };
  "Import Batch Finished": { batch_id?: string; clients_uploaded: number; clients_left: number };
  "Import Draft Answered": { choice: "resume" | "discard" };

  // The two optional fields since 2026-12-09: whether this browser used the login screen's
  // calculator before signing up, and that use's anonymous id (lib/analytics/login-calculator.ts).
  "Signup Completed": {
    country: string;
    referral_source: string;
    email_confirmation_required: boolean;
    used_login_calculator?: boolean;
    login_calculator_id?: string;
    // Ties the steps of one attempt to its end (2026-12-20).
    flow_id?: string;
  };
  "Signup Rejected": { reason: string; flow_id?: string };
  // Business question and its limits: app/api/signup-step-event/route.ts.
  "Signup Step Completed": { step: 1 | 2 | 3; flow_id?: string };
  // THE WELCOME CAROUSEL (2026-12-20), the first thing a new owner sees. BUSINESS QUESTION, for the
  // owner's request of that day: «¿la ven entera o la pasan corriendo, y cuántos activan los avisos
  // desde ahí?». If nearly nobody reaches the last screen, it is too long and screens go; if few
  // turn the notices on there, that first screen is not explaining what they are for. Both filed
  // under the owner. `Welcome Screen Viewed` comes from the browser: a floor. `Welcome Finished` is
  // written on the server after saving: an exact count, once per owner.
  "Welcome Screen Viewed": { screen: "notices" | "notebook" | "inventory" | "sales" | "reports"; step: number };
  "Welcome Finished": { screens_total: number; notices: "granted" | "denied" | "not_answered" | "unavailable" };
  "Login Completed": { new_device?: boolean; second_factor?: boolean };
  // C1 of PL-22: the optional code by WhatsApp (email as fallback). `purpose` is which door
  // asked for it; `reason` is why a code was refused: `expired` growing means WhatsApp
  // arrives late, `locked` means somebody is guessing, `send_failed` means Kapso or Resend.
  // `email_copy` / `whatsapp_delivered` since 2026-12-28: a WhatsApp code also goes by email
  // (lib/security/code-text.ts). `whatsapp_delivered` is null for a code sent by email alone.
  "Second Factor Code Sent": { purpose: CodePurpose; channel: CodeChannel; email_copy: boolean; whatsapp_delivered: boolean | null };
  "Second Factor Code Verified": { purpose: CodePurpose; channel: CodeChannel };
  "Second Factor Code Rejected": {
    purpose: CodePurpose;
    reason: "mismatch" | "expired" | "locked" | "none" | "bad_ticket" | "send_failed" | "error";
    channel?: CodeChannel;
  };
  "Second Factor Enabled": Record<string, never>;
  "Second Factor Disabled": Record<string, never>;
  // PL-48 step 1.3 (2026-11-27). The business question is next to the calls, in
  // app/(app)/profile/delete-account-actions.ts.
  "Account Deletion Requested": { source: "app" | "web" };
  "Account Deletion Cancelled": Record<string, never>;
  "WhatsApp Number Changed": { had_number: boolean };
  "Account Change Alert Sent": { what: "number" | "email"; by_whatsapp: boolean; by_email: boolean };
  "Owner Email Changed By Admin": { verified_by: "whatsapp_code" | "other" };
  "Recovery Email Resent By Admin": Record<string, never>;
  // The KAM of an account (migration 198). The commission stays out on purpose: what a
  // KAM earns is internal, and /admin already answers it from the tables.
  "KAM Assignment Changed": { action: "kam_assigned" | "kam_changed" | "kam_removed" };
  "Account Feedback Logged": { kind: "complaint" | "suggestion" | "praise" | "question"; has_attachment: boolean };
  // C2 of PL-22: an account opened from a device Sevenz did not know, and what came of it.
  // `by_whatsapp` / `by_email` since 2026-12-28: the alert also goes by email.
  "New Device Alert Sent": { known_devices: number; by_whatsapp: boolean; by_email: boolean };
  // MS-58: one message to the sales chat by WhatsApp, and what the chat did with it
  // (lib/sales-chat/handle.ts lists the kinds). Sent from app/api/whatsapp/chat.
  "Sales Chat Message Handled": { kind: string; replied: boolean };
  "Session Revoked By Owner": { reason: "not_me" };
  "Login Blocked Pending Reset": Record<string, never>;
  "Logout Completed": { scope: "local" | "global" };
  "Client Flagged": { client_id: string };
  "Client Unflagged": { client_id: string };
  "Client Notices Changed": { client_id: string; enabled: boolean };
  "WhatsApp Consent Declared": { client_id: string; flow: ConsentFlow };
  "WhatsApp Message Sent": { template: string; audience: "owner" | "client"; status: "sent" | "failed"; error_code?: string };
  "Business Profile Saved": {
    has_logo: boolean;
    has_whatsapp: boolean;
    has_address: boolean;
    has_tax_id: boolean;
    shows_address_in_catalog: boolean;
    usd_eur_decimals: UsdEurDecimals;
  };
  "Business Profile Rejected": { reason: "required_field" | "invalid_whatsapp" | "invalid_country" | "logo_gone" | "db_error" };
  // 2026-12-28: the two or three decimals in dollars and euros, saved on their own screen of Mi
  // negocio («Tasa y decimales»). Sent only when the number changes.
  "Decimals Setting Changed": { usd_eur_decimals: 2 | 3; previous_decimals: 2 | 3 };
  "Decimals Setting Rejected": { reason: "invalid_value" | "not_venezuela" | "db_error" };
  // CT-170: «Personalizar catálogo». Yes / no per part and what changed; never a value.
  "Catalog Customized": {
    has_color: boolean;
    has_cover: boolean;
    has_welcome: boolean;
    welcome_length: number;
    has_description: boolean;
    description_length: number;
    show_address: boolean;
    // Migration 225 (2026-11-26): the WhatsApp button and the extra link's kind.
    show_whatsapp: boolean;
    link_kind: "website" | "instagram" | "facebook" | "tiktok" | null;
    changed: string[];
  };
  "Catalog Customization Rejected": {
    reason:
      | "no_session" | "invalid_color" | "welcome_too_long" | "welcome_has_link" | "description_too_long" | "description_has_link" | "invalid_cover" | "cover_gone" | "db_error"
      // Migration 225 (2026-11-26).
      | "whatsapp_missing" | "link_kind_missing" | "link_too_long" | "link_not_https" | "link_invalid" | "link_shortener" | "link_whatsapp" | "link_wrong_network";
  };
  "Payment Method Changed": { action: "add" | "update" | "delete" };
  "Owner Notices Changed": { enabled: boolean };
  // «Consejos de Sevenz», the inactivity nudges (2026-11-17). `source: "email_link"` is the
  // unsubscribe link in the email, which has no session and files under the owner it was
  // signed for.
  "Product Tips Changed": { enabled: boolean; source: "settings" | "email_link" };
  // CT-182, 2026-11-23. The switch in Mi negocio; sent by the server after it saved.
  "Barcodes Setting Changed": { enabled: boolean };
  // CT-186, 2026-12-08. The layaway notices' own switch (Mi negocio) or the box in the layaway
  // payment (frame 1g); sent by the server after it saved.
  "Layaway Notices Changed": { enabled: boolean; source: "settings" | "payment_box" };
  // CT-182, 2026-11-23. One per code read (camera or gun), where it was read, and what it
  // turned out to be. A browser event: a floor, not a count.
  "Barcode Scanned": {
    source: "camera" | "gun";
    // `order` since 2026-11-23: «Detalle del pedido» got its own scanner.
    surface: "home" | "sale" | "order";
    result: "found" | "not_found" | "trashed" | "invalid" | "error";
  };
  "Owner Notices Prompt Shown": { ask_number: number };
  "Owner Notices Scope Notice Shown": Record<string, never>;
  "Password Change Attempted": { result: "success" | "rejected"; reason?: "complexity" | "mismatch" | "leaked" | "code" | "other" };
  "Report Export Failed": { que: string; reason: string };
  "Stock Threshold Changed": { threshold: number };

  "Share WhatsApp Dialog Answered": { choice: "save_and_share" | "other_way" | "dismissed" };
  "Transaction Detail Opened": { kind: "movement" | "cash_sale" };
  // `kind` since 2026-11-09, when a cash sale got its own «Compartir»: the same
  // values as «Transaction Detail Opened», so shares compare to opens.
  "Transaction Shared": { method: "native" | "clipboard"; kind: "movement" | "cash_sale" | "layaway" };

  "Search Performed": { screen: string; query_type: "text" | "transaction_code"; query_length: number; results_count: number };
  "Search Result Selected": { screen: string; result_type: "client" | "transaction" };
  "List Filtered": { screen: string; filter: "sort" | "status" | "amount" | "category" | "clear"; value?: string };
  "History Filtered": { filter: "type" | "status" | "date" | "clear_date" | "currency"; value?: string };
  "Report Filter Applied": { filter: "client" | "product" | "supplier" };

  "Home Card Tapped": { card: "balance" | "sales" | "layaways" | "orders"; destination: string };
  "Balance Visibility Toggled": { card: "balance" | "sales"; visible: boolean };
  "Calculator Used": { action: "opened" | "shared" };
  // The login screen's calculator, used with no account (2026-12-09). Filed under
  // `anonymous-calc-<id>`; why, and how it joins the signup: lib/analytics/login-calculator.ts.
  "Login Calculator Used": { action: "opened" | "shared"; known_device: boolean };
  "Notifications Opened": { items_count: number };
  // `client_notice` and `view_client` since 2026-12-11 (MS-56), with `delivered` and `opened`
  // on that row only. «¿Qué notificaciones llevan a una acción y cuáles se ignoran?»: on a red
  // row (`delivered: false`) a tap is the owner going to fix a number; if nobody taps them,
  // the red row informs but does not help, and that is what decides whether it should say
  // more. A floor, sent from the browser.
  "Notification Tapped": {
    notification_type: string;
    action: "view" | "view_product" | "view_order" | "restore" | "view_client";
    delivered?: boolean;
    opened?: boolean;
  };
  // PUSH TO THE OWNER'S PHONE (MS-5, 2026-12-12). BUSINESS QUESTION, the owner's, in the plan
  // (../docs/NOTIFICACIONES-PUSH-PLAN.md §8): «si más de 1 de cada 10 desactiva en el primer
  // mes, se envía demasiado». `Push Sent` is the denominator, `Push Disabled` the numerator,
  // `Push Opened` says which kinds earn their place. All filed under the owner. `Push Sent`,
  // `Push Opened`, `Push Enabled` and `Push Disabled` are written on the server after the
  // write: exact counts. `Push Prompt Answered` is a browser gesture: a floor.
  "Push Sent": { kind: string; push_group: "summaries" | "orders" | "stock"; devices: number; delivered: number; failed: number; gone: number };
  "Push Opened": { kind: string; push_group: string };
  "Push Enabled": { source: "web" | "play"; entry_point: "prompt_modal" | "settings" | "auto" | "welcome" };
  "Push Disabled": { entry_point: "settings" };
  // The stock switch of one device (migration 291, owner's decision of 2026-12-22). Business
  // question in app/(app)/profile/push-actions.ts.
  "Push Stock Alerts Changed": { enabled: boolean };
  "Push Prompt Answered": { answer: "activate" | "not_now" | "understood"; permission: "granted" | "denied" | "default" | "not_asked" };
  "Install Banner Shown": { mode: "prompt" | "steps" };
  "Install Prompt Result": { outcome: "accepted" | "dismissed" };
  "Install Steps Opened": { entry_point: "banner" | "sidebar" | "welcome" };
  "App Installed": Record<string, never>;
  // install_source since 2026-11-20 (PL-48). Only "play" or "pwa": the event is sent only
  // when the app is installed, so "browser" never reaches it.
  "App Opened Installed": { install_source: "play" | "pwa" };
  "Tour Finished": { outcome: "completed" | "skipped"; last_step: number; steps_total: number };
  "AI Report Viewed": { degraded: boolean };
  "Unsaved Changes Answered": { choice: "stay" | "leave" | "save_and_leave"; screen: string };
  "Account Paused Screen Viewed": { screen: string };
  // THE MAX PLAN NOTICE (2026-12-03). BUSINESS QUESTION, the owner's, approved that day:
  // «¿cuántos tenderos de Pro quieren más de una foto, y cuántos de ellos escriben para
  // activar Max?». Many views and few taps: the price or the offer is not convincing, and
  // that decides what goes into Max next. Few views: the cap is not what holds the catalogue
  // back. `feature` says which limit raised it, so the layaway notice (1f) can send the same
  // pair. `store_app` because inside the Play Store app there is no button to tap, so those
  // views cannot turn into taps and must be left out of the ratio.
  //
  // Browser-side gestures (`track`), filed under the owner: a FLOOR, not a count -- a tab
  // closed at the wrong moment loses the event. The real conversion is the plan change
  // recorded in /admin (`subscription_events`).
  "Max Upsell Viewed": { feature: MaxUpsellFeature; store_app: boolean };
  "Max Upsell Contact Tapped": { feature: MaxUpsellFeature };

  // ── The client's side: filed under the owner. `viewer_signed_in` marks a visit
  // from someone with a session, usually the shopkeeper opening their own link. ──
  "Balance Link Opened": PublicContext;
  "Client Transaction Opened": PublicContext & { transaction_type?: string };
  // Business question next to it, in `know-sevenz-banner.tsx`.
  "Client Site Link Tapped": PublicContext;
  // BUSINESS QUESTION, the owner's of 2026-11-19: «¿los clientes calculan antes
  // de pagar?». If clients open it a lot and payments do not go up, the problem
  // was never the arithmetic. `prefilled` says which balance it opened with.
  "Client Calculator Opened": PublicContext & { prefilled?: string };
  "Catalog Link Opened": PublicContext & { from_balance?: boolean };
  "Catalog Product Opened": PublicContext & { product_id?: string; from_balance?: boolean };
  "Catalog Product Added": PublicContext & { product_id?: string; cart_lines?: number };
  "Catalog Cart Opened": PublicContext & { lines?: number };
  "Catalog Order Form Opened": PublicContext & { lines?: number };
  "Catalog Filtered": PublicContext & { filter?: string; results_count?: number };
  "Client Document Submitted": { client_id?: string; result: "success" | "rejected" | "rate_limited" };
  "Client WhatsApp Consent Answered": { client_id?: string; decision: "accept" | "revoke" };
  "Catalog Order Rejected": { reason: CatalogOrderRejectionReason };

  // ── Older events, with the loose shape they were written with. Each one
  // gets a real shape the day it is touched, as the skill asks. ────────────
  "AI Report Failed": Loose;
  "AI Report Rated": Loose;
  // Owner's request of 2026-11-17: a link per recommendation. See reportes-asistente.tsx.
  "Assistant Link Clicked": { enlace: string; posicion: number };
  // v0.16.0 (2026-12-07): going into a past close. A month picked in the month card's selector,
  // a week opened from a month's sheet, a day opened from a week's sheet. `current`: the span
  // holds today. Business question next to its calls in `reportes-cierres-sheet.tsx`.
  "Report Close Level Opened": {
    level: "month" | "week" | "day";
    source: "month_selector" | "month_sheet" | "week_sheet";
    current: boolean;
  };
  // Two buttons, one event. `shared_balance`: the balance link, sent by
  // `app/api/share-contact/route.ts`, where its business question is written.
  // `catalog`: the catalogue's header since v0.14.0, sent through `/api/public-event`;
  // its question is next to `catalog_whatsapp_tapped` in `./public-events.ts`.
  "Business Contacted On WhatsApp": PublicContext & {
    surface: "shared_balance" | "catalog";
    from_balance?: boolean;
  };
  "Catalog Opened From Share Link": Loose;
  "Catalog Order Received": Loose;
  "Catalog Order Registered": Loose;
  "Client Created": Loose;
  "Client Details Opened": Loose;
  "Client Hidden Permanently": { client_id: string; owed_money: boolean; source: "papelera" | "client_detail" };
  "Client Restored": { client_id: string; source: "papelera" | "client_detail" | "notification" | "import" };
  "Client Trashed": { client_id: string; owed_money: boolean };
  "Import Confirmed": Loose;
  "Import Photo Failed": Loose;
  "Import Photo Processed": Loose;
  "Install Prompt Accepted": Loose;
  "Install Prompt Dismissed": Loose;
  "Movement Rejected": Loose;
  "Page Viewed": Loose;
  "Report Export Downloaded": Loose;
  "Report Opened": Loose;
  "Report Range Changed": Loose;
  "Report Sheet Opened": Loose;
  "Share Link Opened": {
    client_id: string;
    method: "native" | "copy" | "whatsapp";
    control: "whatsapp_wide" | "whatsapp_icon" | "menu_share" | "table_share" | "table_reminder" | "long_press_menu";
    screen: string;
  };
};

export type EventName = keyof EventProps;
