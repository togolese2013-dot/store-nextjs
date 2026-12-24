/** Drawings of the workspace cards on the admin home page. Decorative: the card carries the name. */

function Box({ x, y, fill, tape }: { x: number; y: number; fill: string; tape: string }) {
  return (
    <>
      <rect x={x} y={y} width="62" height="50" rx="5" fill={fill} />
      <rect x={x + 25} y={y} width="12" height="20" fill={tape} />
    </>
  );
}

const SLIDERS = [{ y: 32, x: 118 }, { y: 74, x: 58 }, { y: 116, x: 92 }];

const DRAWINGS = {
  magasin: (
    <>
      <Box x={18} y={86} fill="#4ADE80" tape="#0B3A1E" />
      <Box x={84} y={86} fill="#BBF7D0" tape="#0B3A1E" />
      <Box x={51} y={32} fill="#FFFFFF" tape="#4ADE80" />
    </>
  ),
  boutique: (
    <>
      <rect x="28" y="60" width="124" height="76" rx="4" fill="#FFFFFF" />
      <rect x="42" y="78" width="54" height="36" rx="3" fill="#C2570C" />
      <rect x="108" y="78" width="30" height="58" rx="3" fill="#7A3206" />
      {[0, 1, 2, 3, 4, 5].map(i => (
        <path key={i} d={`M${18 + i * 24} 28h24v32a12 12 0 0 1-24 0z`} fill={i % 2 === 0 ? "#C2570C" : "#FFFFFF"} />
      ))}
    </>
  ),
  store: (
    <>
      <rect x="14" y="22" width="152" height="114" rx="8" fill="#FFFFFF" />
      <path d="M14 30a8 8 0 0 1 8-8h136a8 8 0 0 1 8 8v14H14z" fill="#0F6B4A" />
      <circle cx="26" cy="33" r="3.5" fill="#FFFFFF" />
      <circle cx="38" cy="33" r="3.5" fill="#FFFFFF" />
      <path d="M58 66h10l10 34h38l9-25H72" fill="none" stroke="#06291F" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="82" cy="115" r="6" fill="#06291F" />
      <circle cx="110" cy="115" r="6" fill="#06291F" />
    </>
  ),
  crm: (
    <>
      <path d="M22 22h88a10 10 0 0 1 10 10v44a10 10 0 0 1-10 10H48l-18 16V86h-8a10 10 0 0 1-10-10V32a10 10 0 0 1 10-10z" fill="#A5B4FC" />
      <path d="M70 62h88a10 10 0 0 1 10 10v40a10 10 0 0 1-10 10h-6v16l-18-16H70a10 10 0 0 1-10-10V72a10 10 0 0 1 10-10z" fill="#FFFFFF" />
      {[94, 114, 134].map(x => <circle key={x} cx={x} cy="92" r="5" fill="#23266F" />)}
    </>
  ),
  admin: (
    <>
      {SLIDERS.map(({ x, y }) => (
        <g key={y}>
          <rect x="14" y={y} width="152" height="12" rx="6" fill="#FFFFFF" />
          <rect x="14" y={y} width={x - 14} height="12" rx="6" fill="#6D4BD1" />
          <circle cx={x} cy={y + 6} r="14" fill="#23124F" />
        </g>
      ))}
    </>
  ),
  assistant: (
    <>
      <path d="M80 14c6 40 18 52 58 58-40 6-52 18-58 58-6-40-18-52-58-58 40-6 52-18 58-58z" fill="#F05A00" />
      <path d="M144 90c3 17 8 22 25 25-17 3-22 8-25 25-3-17-8-22-25-25 17-3 22-8 25-25z" fill="#FFD2B5" />
    </>
  ),
};

export type WorkspaceKey = keyof typeof DRAWINGS;

export default function WorkspaceArt({ name, className }: { name: WorkspaceKey; className: string }) {
  return <svg viewBox="0 0 180 150" aria-hidden="true" className={className}>{DRAWINGS[name]}</svg>;
}
