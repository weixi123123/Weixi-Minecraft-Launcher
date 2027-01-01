import { useMemo } from 'react';

const PALETTES = [
  { hair: '#3b2a24', hair2: '#523a30', skin: '#d9a57d', skinShade: '#bd8864', eye: '#3d5f93', mouth: '#8f5b4f' },
  { hair: '#222b3c', hair2: '#33415c', skin: '#e6b992', skinShade: '#c99875', eye: '#435f8d', mouth: '#9b6358' },
  { hair: '#6c4028', hair2: '#875336', skin: '#c78f69', skinShade: '#a7714f', eye: '#3c6b68', mouth: '#824c44' },
  { hair: '#304d40', hair2: '#3e6554', skin: '#efc7a3', skinShade: '#d4a481', eye: '#4f76a7', mouth: '#a2685f' },
  { hair: '#593a7b', hair2: '#72509a', skin: '#e3b391', skinShade: '#c69372', eye: '#7f5cc3', mouth: '#995d68' },
  { hair: '#7a3d4a', hair2: '#955365', skin: '#f1c5a7', skinShade: '#d9a684', eye: '#4f7d99', mouth: '#a86567' },
  { hair: '#b07a44', hair2: '#cf965b', skin: '#d7a27d', skinShade: '#b98662', eye: '#56704d', mouth: '#8d5b4d' },
  { hair: '#29343e', hair2: '#3d4d5d', skin: '#a8754f', skinShade: '#8f5f3e', eye: '#3f4f77', mouth: '#723f38' },
];

function hashText(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function PlayerAvatar({
  name,
  uuid,
  size = 40,
  className = '',
  skinUrl,
  skinLegacy = false,
}: {
  name: string;
  uuid?: string;
  size?: number;
  className?: string;
  skinUrl?: string | null;
  skinLegacy?: boolean;
}) {
  const grid = useMemo(() => {
    const seed = hashText(`${name || 'star'}::${uuid || ''}`);
    const palette = PALETTES[seed % PALETTES.length];
    const fringe = (seed >> 5) % 4;
    const pixels: { x: number; y: number; color: string }[] = [];
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        let color = palette.skin;
        if (y <= 1) color = palette.hair;
        else if (y === 2) color = x <= 1 || x >= 6 ? palette.hair : palette.skin;
        else if (y === 3) color = (x === 0 || x === 7 || (fringe === 1 && x === 1) || (fringe === 2 && (x === 2 || x === 5)) || (fringe === 3 && x >= 3 && x <= 4)) ? palette.hair : palette.skin;
        if (y === 0 && (x === 1 || x === 2)) color = palette.hair2;
        if (y === 1 && x >= 3 && x <= 4) color = palette.hair2;
        if (y === 4) {
          if (x === 1 || x === 6) color = '#f9f4ee';
          if (x === 2 || x === 5) color = palette.eye;
          if (x === 0 || x === 7) color = palette.skinShade;
        }
        if (y === 5 && (x === 3 || x === 4)) color = palette.skinShade;
        if (y === 6 && x >= 2 && x <= 5) color = x === 2 || x === 5 ? palette.mouth : palette.hair;
        if (y === 7 && (x === 0 || x === 7)) color = palette.skinShade;
        pixels.push({ x, y, color });
      }
    }
    return pixels;
  }, [name, uuid]);

  if (skinUrl) {
    return (
      <span className={`player-avatar player-avatar--skin ${className}`} style={{ width: size, height: size }} aria-hidden="true">
        <svg viewBox="8 8 8 8" width={size} height={size} shapeRendering="crispEdges">
          <image href={skinUrl} x="0" y="0" width="64" height={skinLegacy ? 32 : 64} preserveAspectRatio="none" />
          {!skinLegacy && (
            <svg x="8" y="8" width="8" height="8" viewBox="40 8 8 8" overflow="hidden">
              <image href={skinUrl} x="0" y="0" width="64" height="64" preserveAspectRatio="none" />
            </svg>
          )}
        </svg>
      </span>
    );
  }

  return (
    <span className={`player-avatar ${className}`} style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 8 8" width={size} height={size} shapeRendering="crispEdges">
        {grid.map((p) => (
          <rect key={`${p.x}-${p.y}`} x={p.x} y={p.y} width={1} height={1} fill={p.color} />
        ))}
      </svg>
    </span>
  );
}
