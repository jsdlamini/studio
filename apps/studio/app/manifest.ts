import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Studio — Online LaTeX Editor",
    short_name: "Studio",
    description:
      "Write, compile, and collaborate on LaTeX, Python, and C++ projects with live PDF preview, version history, and AI assistance.",
    start_url: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#0b6e52",
    icons: [
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
      },
      {
        src: "/icon-maskable.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "maskable",
      },
    ],
  };
}
