import type { MetadataRoute } from "next";

/** PWA manifest: makes the panel installable (Mac Dock, its own window). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "kananku",
    short_name: "kananku",
    description: "Customer support on WhatsApp.",
    start_url: "/",
    display: "standalone",
    background_color: "#eef0f3",
    theme_color: "#eef0f3",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
