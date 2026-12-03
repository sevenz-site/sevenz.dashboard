import type { SupabaseClient } from "@supabase/supabase-js";
import { BASE_PRODUCT_PHOTOS, sanePhotoCap } from "@/lib/products/photos";

// THE SIGNED-IN SHOPKEEPER'S PHOTO CAP, as the database decides it (`my_product_photo_cap`,
// migration 235): 5 with an active Max subscription, 1 otherwise. The form reads it to know
// when to show the Max notice, and the save action reads it again to refuse what is over it;
// the trigger on `product_photos` is the third and final check.
//
// MUST BE CALLED WITH THE SHOPKEEPER'S OWN CLIENT, never the service key: the function reads
// `auth.uid()`, which the service key does not carry, so it would answer 1 for everybody.
//
// NEVER THROWS, AND FAILS TO 1. Before migration 235 runs the function does not exist, and
// 1 is the answer migration 208 also allows, so shipping this code first loses nothing (see
// 235's header for why the order matters). After it, a failed read costs a Max business its
// extra photos for one save attempt, and says so in the log -- never a lost sale or product.
export async function readProductPhotoCap(supabase: SupabaseClient): Promise<number> {
  try {
    const { data, error } = await supabase.rpc("my_product_photo_cap");
    if (error) {
      console.error("[readProductPhotoCap]", error.code, error.message);
      return BASE_PRODUCT_PHOTOS;
    }
    return sanePhotoCap(data);
  } catch (e) {
    console.error("[readProductPhotoCap]", e instanceof Error ? e.message : e);
    return BASE_PRODUCT_PHOTOS;
  }
}
