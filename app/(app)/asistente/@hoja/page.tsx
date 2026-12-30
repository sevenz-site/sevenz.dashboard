// Back on `/asistente` itself the sheet closes. Without this page the slot would keep the last
// screen it drew: Next leaves an unmatched slot as it was on a navigation inside the app.
export default function HojaCerrada() {
  return null;
}
