import { ImageResponse } from "next/og";

export const runtime = "edge";
export const alt = "Studio";
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

export default function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          width: "100%",
          height: "100%",
          background: "#0b3d30",
          color: "#f8fafc",
          padding: "64px",
          fontFamily: "sans-serif",
          alignItems: "stretch",
          justifyContent: "space-between",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
            <div style={{ fontSize: "28px", opacity: 0.9 }}>Studio</div>
            <div style={{ fontSize: "66px", fontWeight: 800, lineHeight: 1.05, maxWidth: "760px" }}>
              Write LaTeX, Python and C++
            </div>
            <div style={{ fontSize: "28px", opacity: 0.92, maxWidth: "840px" }}>
              Write, compile, and collaborate with a live PDF beside your code.
            </div>
          </div>
          <div style={{ display: "flex", gap: "14px", fontSize: "22px", opacity: 0.95 }}>
            <span>LaTeX</span>
            <span>•</span>
            <span>Python</span>
            <span>•</span>
            <span>C++</span>
          </div>
        </div>
      </div>
    ),
    {
      ...size,
    }
  );
}
