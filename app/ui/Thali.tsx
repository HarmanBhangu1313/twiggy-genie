const BOWLS = [
  { x: 196, y: 150, food: '#b8562b', light: '#d97b45' }, { x: 320, y: 118, food: '#d9a62e', light: '#efc65a' },
  { x: 440, y: 158, food: '#5d7a3a', light: '#84a156' }, { x: 478, y: 276, food: '#f1e6cf', light: '#fffaf0' },
];

/** A brass thali seen from above, lit from the top left. */
export function Thali() {
  return (
    <svg viewBox="0 0 640 640" role="img" aria-label="A brass thali with rice, curries and bread">
      <defs>
        <linearGradient id="brass" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ead9a8" /><stop offset="1" stopColor="#a07c36" /></linearGradient>
        <linearGradient id="well" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#c6a663" /><stop offset="1" stopColor="#dcc48a" /></linearGradient>
      </defs>
      <ellipse cx="342" cy="350" rx="282" ry="280" fill="#16291f" />
      <circle cx="320" cy="320" r="282" fill="url(#brass)" />
      <circle cx="320" cy="320" r="252" fill="url(#well)" />
      <circle cx="320" cy="320" r="252" fill="none" stroke="#8a6a2c" strokeWidth="2" />
      {BOWLS.map((b) => (
        <g key={b.x}>
          <circle cx={b.x + 7} cy={b.y + 9} r="58" fill="#8a6a2c" opacity=".55" />
          <circle cx={b.x} cy={b.y} r="58" fill="url(#brass)" />
          <circle cx={b.x} cy={b.y} r="47" fill={b.food} />
          <path d={`M${b.x - 34} ${b.y - 8}a36 36 0 0 1 40-28a52 52 0 0 0-40 28`} fill={b.light} />
          <path d={`M${b.x + 4} ${b.y + 8}q14-16 24 0q-12 12-24 0`} fill="#3f6b35" />
        </g>
      ))}
      <path d="M196 392a106 92 0 1 1 212 4a106 86 0 0 1-212-4" fill="#d3b98c" transform="translate(8 12)" />
      <path d="M196 392a106 92 0 1 1 212 4a106 86 0 0 1-212-4" fill="#fbf5e6" />
      <path d="M222 372a84 66 0 0 1 96-54a110 90 0 0 0-96 54" fill="#fff" />
      <g fill="#e6d9b8">{[[262, 410], [300, 372], [338, 420], [362, 366], [286, 444], [326, 340], [374, 408]].map(([x, y]) => <ellipse key={`${x}`} cx={x} cy={y} rx="11" ry="4" transform={`rotate(${x! % 60} ${x} ${y})`} />)}</g>
      <path d="M150 300q-44 70 0 150q34 58 84 74q-54-96-34-206q-22-26-50-18" fill="#a8702f" transform="translate(6 8)" />
      <path d="M150 300q-44 70 0 150q34 58 84 74q-54-96-34-206q-22-26-50-18" fill="#e2b36c" />
      <g fill="#b9803c"><circle cx="158" cy="352" r="9" /><circle cx="150" cy="398" r="6" /><circle cx="176" cy="440" r="10" /><circle cx="186" cy="380" r="5" /></g>
      <path d="M430 440q58-34 74 14q-22 50-74 38q-20-28 0-52" fill="#c9b44a" /><path d="M430 440q58-34 74 14q-40-18-74-14" fill="#e6d673" />
      <circle cx="400" cy="520" r="20" fill="#7a2430" /><path d="M386 510a20 20 0 0 1 18-9a26 26 0 0 0-18 9" fill="#a94a56" />
    </svg>
  );
}
