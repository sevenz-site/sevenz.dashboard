import { layawayWords } from "@/lib/layaways/naming";

// WHAT THE WELCOME CAROUSEL SAYS (owner's request of 2026-12-20: «un carrusel (...) con las
// funcionalidades claves de Sevenz», full screen, «no más de 3 pasos (...) con palabras breves y
// precisas no mayor a una línea», an illustration on each).
//
// SEVEN SUBJECTS ON FIVE SCREENS, in the owner's order: he asked for 3 to 5 screens and listed
// seven, and chose that day to join the sale with the layaway and the reports with the suppliers.
//
// EVERY LINE IS A PROMISE, so each was checked against the code before it was written:
//   · notices: the reminder goes to a client with a phone and the WhatsApp permission, before the
//     cuota's date and at 7 and 15 days after it (lib/whatsapp/installment-notices.ts);
//   · notebook: the photo does not bring the currency nor the new client's document, and it cannot be
//     saved without them, so its last step says «Completa los datos», not only «Revisa»;
//   · inventory: nothing is created until the owner reviews it;
//   · Colombia calls the layaway «Plan separe» (lib/layaways/naming.ts).
// `qa:bienvenida` fails if a line outgrows the phone.
export type WelcomeScreenId = "notices" | "notebook" | "inventory" | "sales" | "reports";

export type WelcomeScreen = {
  id: WelcomeScreenId;
  label: string; // next to «N/5», the name of the feature
  title: string;
  steps: readonly [string, string, string];
};

export function welcomeScreens(country: string | null | undefined): WelcomeScreen[] {
  const layaway = layawayWords(country);
  return [
    {
      id: "notices",
      label: "Avisos de cobro",
      title: "Recuerda los pagos sin escribir",
      steps: [
        "Guarda el WhatsApp de tu cliente",
        "Fíale con una fecha de pago",
        "Sevenz le recuerda cuándo pagar",
      ],
    },
    {
      id: "notebook",
      label: "Subir libreta con AI",
      title: "Pasa tu libreta con una foto",
      steps: ["Toma una foto de tu libreta", "Sevenz lee nombres y montos", "Completa los datos y guarda"],
    },
    {
      id: "inventory",
      label: "Subir inventario con AI",
      title: "Sube mercancía con una foto",
      steps: ["Toma una foto de la factura", "Sevenz lee productos y costos", "Revisa y créalos en tu catálogo"],
    },
    {
      id: "sales",
      label: `Ventas y ${layaway.plural.toLowerCase()}`,
      title: `Vende, fía y ${country === "CO" ? "separa" : "aparta"}`,
      steps: [
        "Toca Registrar y elige Venta",
        "Agrega los productos",
        country === "CO" ? "Cobra, fía o separa" : "Cobra, fía o aparta",
      ],
    },
    {
      id: "reports",
      label: "Reportes y proveedores",
      title: "Mira cómo va tu negocio",
      steps: ["Abre Reportes", "Mira tus ventas y tu ganancia", "Compara a tus proveedores"],
    },
  ];
}

export const WELCOME_TOTAL = 5;
