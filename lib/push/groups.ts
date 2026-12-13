// THE KINDS OF PUSH, grouped for analytics (`push_group` on `Push Sent` and `Push Opened`).
//
// They were three switches until 2026-12-12 (owner's decision of 2026-12-11, «Tres grupos»).
// That day he changed it: «cambiemos mi decisión a que sea un switch para todos los avisos por
// teléfono». So the group no longer decides whether a push goes out -- the one switch per
// device does -- and the columns `owners.push_summaries/push_orders/push_stock` of migration
// 264 are no longer read or written. They stay in the table, unused: dropping them is a
// migration of its own, for nothing in return.
export type PushGroup = "summaries" | "orders" | "stock";
