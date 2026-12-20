import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/dashboard",
    name: "Akunta Bookkeeping",
    short_name: "Akunta",
    description: "Bookkeeping for Swedish sole traders. Snap receipts, send invoices and keep an eye on your books.",
    start_url: "/dashboard?source=pwa",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    lang: "sv",
    categories: ["business", "finance", "productivity"],
    icons: [
      { src: "/icons/icon-48.png", sizes: "48x48", type: "image/png", purpose: "any" },
      { src: "/icons/icon-96.png", sizes: "96x96", type: "image/png", purpose: "any" },
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }
    ],
    shortcuts: [
      {
        name: "Receipts",
        url: "/receipts",
        icons: [{ src: "/icons/icon-96.png", sizes: "96x96", type: "image/png" }]
      },
      {
        name: "Invoices",
        url: "/invoices",
        icons: [{ src: "/icons/icon-96.png", sizes: "96x96", type: "image/png" }]
      }
    ]
  };
}
