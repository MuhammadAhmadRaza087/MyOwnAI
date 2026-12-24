import type { MetadataRoute } from "next";
import { BRAND } from "@/lib/brand";

/** Lets phones and desktops install the site as an app. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "MyOwnAI",
    short_name: "MyOwnAI",
    description: BRAND.tagline,
    start_url: "/",
    display: "standalone",
    background_color: "#211f23",
    theme_color: "#f7f7f8",
    icons: [
      { src: "/icons/192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [{ name: "Models", url: "/models" }],
  };
}
