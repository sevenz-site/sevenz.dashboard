import { trackHistory } from "@/lib/navigation/finished-flows";

// Runs before React starts, on every page. Its listener for «<» has to be registered before
// Next's own (see `finished-flows.ts`), and this is the only place that guarantees it.
trackHistory();
