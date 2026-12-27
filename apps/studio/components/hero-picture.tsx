/** What Studio is for, in one picture: a small program, its output, and the
 *  paper that uses its graph. The curve is the one the code would draw. */
const INK = "#1c2723";
const K = "#f0a3c4", F = "#8fd3ff", N = "#ffd58a", S = "#a8e0b8", T = "#e6f0eb";

type Piece = [string, string?];
const CODE: Piece[][] = [
  [["import ", K], ["numpy "], ["as ", K], ["np"]],
  [["import ", K], ["matplotlib.pyplot "], ["as ", K], ["plt"]],
  [],
  [["t = np."], ["linspace", F], ["("], ["0", N], [", "], ["60", N], [", "], ["121", N], [")"]],
  [["T = "], ["22", N], [" + "], ["68", N], [" * np."], ["exp", F], ["(-"], ["0.05", N], [" * t)"]],
  [],
  [["plt."], ["plot", F], ["(t, T)"]],
  [["plt."], ["savefig", F], ["("], ['"cooling.pdf"', S], [")"]],
  [["print", F], ["(T["], ["60", N], ["]."], ["round", F], ["("], ["1", N], ["))"]],
];

const X0 = 392, Y0 = 372, W = 224, H = 112;
const curve = Array.from({ length: 61 }, (_, i) => {
  const temperature = 22 + 68 * Math.exp(-0.05 * i);
  return `${(X0 + (i / 60) * W).toFixed(1)} ${(Y0 - (temperature / 100) * H).toFixed(1)}`;
}).join("L");

export default function HeroPicture({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 660 440" role="img" aria-label="A Python program in Studio beside the finished paper that uses its graph">
      <rect x="1" y="1" width="468" height="400" rx="12" fill="#0a1d17" stroke="#3a7965" strokeWidth="1.5" />
      <path d="M1.5 42H468.5M1.5 312H468.5" stroke="#24483d" strokeWidth="1.5" />
      <g fontFamily="var(--font-mono)" fontSize="14">
        <text x="22" y="27" fill={T}>cooling.py</text>
        <path d="M18 41.5H112" stroke="#7fd6b5" strokeWidth="3" />
        {CODE.map((line, i) => (
          <text key={i} x="22" y={74 + i * 26} fill={T} xmlSpace="preserve">
            <tspan fill="#5f8b7b">{i + 1}</tspan>
            {line.map(([text, color], j) => <tspan key={j} x={j ? undefined : 46} fill={color ?? T}>{text}</tspan>)}
          </text>
        ))}
        <text x="22" y="340" fill="#8fb5a6" fontSize="13">Output</text>
        <text x="22" y="368" fill="#a8e0b8">37.2</text>
      </g>

      <rect x="352" y="30" width="306" height="409" rx="5" fill="#fff" stroke="#0a1d17" strokeWidth="1.5" />
      <g fontFamily="'Latin Modern Roman', 'STIX Two Text', 'Times New Roman', Times, serif" fill={INK}>
        <text x="505" y="70" textAnchor="middle" fontSize="19">How Fast Does Coffee Cool?</text>
        <text x="380" y="102" fontSize="14" fontWeight="700">1  Model</text>
        <text fontSize="12.5">
          <tspan x="380" y="122">The drink loses heat in proportion to how much</tspan>
          <tspan x="380" y="138">warmer it is than the room, so that</tspan>
        </text>
        <text x="500" y="168" textAnchor="middle" fontSize="17" fontStyle="italic">
          T(t) = 22 + 68 e<tspan dy="-7" fontSize="12">−0.05t</tspan>
        </text>
        <text x="630" y="168" textAnchor="end" fontSize="13">(1)</text>
        <text fontSize="12.5">
          <tspan x="380" y="194">After 30 minutes it has reached 37.2 °C, as</tspan>
          <tspan x="380" y="210">Figure 1 shows.</tspan>
        </text>
        <g fontSize="11">
          {[0, 50, 100].map((v) => <text key={v} x={X0 - 6} y={Y0 - (v / 100) * H + 4} textAnchor="end">{v}</text>)}
          {[0, 30, 60].map((v) => <text key={v} x={X0 + (v / 60) * W} y={Y0 + 15} textAnchor="middle">{v}</text>)}
          <text x={X0 + 6} y={Y0 - H - 8}>°C</text>
          <text x={X0 + W * 0.75} y={Y0 + 15} textAnchor="middle">minutes</text>
        </g>
        <text x="505" y="416" textAnchor="middle" fontSize="12.5">Figure 1: The temperature over one hour.</text>
      </g>
      <path d={`M${X0} ${Y0 - H / 2}H${X0 + W}M${X0} ${Y0 - H}H${X0 + W}`} stroke="#dfe7e2" />
      <path d={`M${X0} ${Y0 - H}V${Y0}H${X0 + W}`} fill="none" stroke={INK} />
      <path d={`M${curve}`} fill="none" stroke="#0b6e52" strokeWidth="2.6" strokeLinejoin="round" />
      <circle cx={X0 + W / 2} cy={Y0 - 0.372 * H} r="4.5" fill="#0b6e52" stroke="#fff" strokeWidth="1.5" />
    </svg>
  );
}
