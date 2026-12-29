import type { PetProfile } from '../src/shared/types';

function svgToDataUrl(svg: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(svg.trim(), 'utf8').toString('base64')}`;
}

const ORANGE_CAT_SVG = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 280 280" width="280" height="280">
  <defs>
    <radialGradient id="catBody" cx="45%" cy="38%" r="65%">
      <stop offset="0%" stop-color="#ffd08a"/>
      <stop offset="55%" stop-color="#f79d42"/>
      <stop offset="100%" stop-color="#dc751f"/>
    </radialGradient>
    <radialGradient id="catBelly" cx="50%" cy="50%" r="55%">
      <stop offset="0%" stop-color="#fff8ec"/>
      <stop offset="100%" stop-color="#ffe7c2"/>
    </radialGradient>
  </defs>
  <!-- Tail -->
  <path d="M 218 228 C 266 218, 272 156, 240 142 C 224 135, 214 152, 226 164 C 240 178, 232 204, 208 208 Z" fill="#e5822a" stroke="#5a2e0c" stroke-width="5" stroke-linejoin="round"/>
  <!-- Left Ear -->
  <path d="M 66 96 L 52 24 L 114 66 Z" fill="#f59638" stroke="#5a2e0c" stroke-width="6" stroke-linejoin="round"/>
  <path d="M 73 84 L 64 42 L 101 68 Z" fill="#ffb8b8"/>
  <!-- Right Ear -->
  <path d="M 214 96 L 228 24 L 166 66 Z" fill="#f59638" stroke="#5a2e0c" stroke-width="6" stroke-linejoin="round"/>
  <path d="M 207 84 L 216 42 L 179 68 Z" fill="#ffb8b8"/>
  <!-- Plump Body -->
  <path d="M 46 176 C 42 104, 80 56, 140 56 C 200 56, 238 104, 234 176 C 232 232, 200 264, 140 264 C 80 264, 48 232, 46 176 Z" fill="url(#catBody)" stroke="#5a2e0c" stroke-width="6"/>
  <!-- Forehead Stripes -->
  <path d="M 140 58 L 140 84 M 120 62 L 125 82 M 160 62 L 155 82" stroke="#b95610" stroke-width="6" stroke-linecap="round"/>
  <!-- Side Stripes -->
  <path d="M 52 162 L 74 166 M 50 184 L 72 184 M 228 162 L 206 166 M 230 184 L 208 184" stroke="#b95610" stroke-width="5" stroke-linecap="round"/>
  <!-- Cream Belly -->
  <ellipse cx="140" cy="202" rx="60" ry="52" fill="url(#catBelly)"/>
  <!-- Eyes -->
  <ellipse cx="104" cy="126" rx="13" ry="15" fill="#2c1810"/>
  <ellipse cx="176" cy="126" rx="13" ry="15" fill="#2c1810"/>
  <circle cx="99" cy="120" r="5" fill="#ffffff"/>
  <circle cx="171" cy="120" r="5" fill="#ffffff"/>
  <circle cx="109" cy="132" r="2.5" fill="#ffffff"/>
  <circle cx="181" cy="132" r="2.5" fill="#ffffff"/>
  <!-- Blush -->
  <ellipse cx="78" cy="142" rx="14" ry="8" fill="#ff8f8f" opacity="0.55"/>
  <ellipse cx="202" cy="142" rx="14" ry="8" fill="#ff8f8f" opacity="0.55"/>
  <!-- Nose & Mouth -->
  <path d="M 134 138 L 146 138 L 140 145 Z" fill="#ff7d8a"/>
  <path d="M 124 150 Q 132 158 140 147 Q 148 158 156 150" fill="none" stroke="#5a2e0c" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
  <!-- Whiskers -->
  <path d="M 40 132 L 74 136 M 36 148 L 72 146 M 240 132 L 206 136 M 244 148 L 208 146" stroke="#5a2e0c" stroke-width="3.5" stroke-linecap="round"/>
  <!-- Cute Paws -->
  <ellipse cx="102" cy="252" rx="22" ry="14" fill="#fff5e6" stroke="#5a2e0c" stroke-width="5"/>
  <ellipse cx="178" cy="252" rx="22" ry="14" fill="#fff5e6" stroke="#5a2e0c" stroke-width="5"/>
</svg>
`;

const COZY_MUG_SVG = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 260" width="260" height="260">
  <defs>
    <linearGradient id="mugBody" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#a5e8d5"/>
      <stop offset="55%" stop-color="#6fd1ba"/>
      <stop offset="100%" stop-color="#4ab59d"/>
    </linearGradient>
    <linearGradient id="coffeeTop" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#7c4728"/>
      <stop offset="100%" stop-color="#532d18"/>
    </linearGradient>
  </defs>
  <!-- Steam wisps -->
  <path d="M 96 46 Q 86 30 98 16" fill="none" stroke="#ffffff" stroke-width="6" stroke-linecap="round" opacity="0.8"/>
  <path d="M 134 42 Q 146 24 132 10" fill="none" stroke="#ffffff" stroke-width="6" stroke-linecap="round" opacity="0.85"/>
  <!-- Mug Handle -->
  <path d="M 188 106 C 236 104, 242 184, 188 184" fill="none" stroke="#4ab59d" stroke-width="22" stroke-linecap="round"/>
  <path d="M 188 106 C 236 104, 242 184, 188 184" fill="none" stroke="#22554a" stroke-width="6" stroke-linecap="round" opacity="0.35"/>
  <!-- Mug Cylinder -->
  <path d="M 52 78 L 52 204 C 52 232, 82 246, 122 246 C 162 246, 192 232, 192 204 L 192 78 Z" fill="url(#mugBody)" stroke="#22554a" stroke-width="6" stroke-linejoin="round"/>
  <!-- Highlight -->
  <path d="M 70 102 L 70 212" stroke="#d9fff5" stroke-width="8" stroke-linecap="round" opacity="0.45"/>
  <!-- Rim & Coffee -->
  <ellipse cx="122" cy="78" rx="70" ry="20" fill="#e6fff8" stroke="#22554a" stroke-width="6"/>
  <ellipse cx="122" cy="80" rx="56" ry="13" fill="url(#coffeeTop)"/>
  <!-- Latte art heart -->
  <path d="M 122 86 C 110 79, 108 71, 116 71 C 120 71, 122 74, 122 74 C 122 74, 124 71, 128 71 C 136 71, 134 79, 122 86 Z" fill="#fff0db"/>
  <!-- Cozy Label Band -->
  <rect x="78" y="196" width="88" height="22" rx="11" fill="#ffffff" opacity="0.45"/>
</svg>
`;

export function createStarterPets(now = Date.now()): PetProfile[] {
  return [
    {
      id: 'starter-orange-cat',
      name: '橘团子',
      personality: 'clingy',
      imageDataUrl: svgToDataUrl(ORANGE_CAT_SVG),
      width: 280,
      height: 280,
      scale: 0.56,
      liveliness: 'normal',
      outlineEnabled: false,
      flipOnWalk: true,
      eyes: {
        enabled: false,
        centerX: 0.5,
        centerY: 0.45,
        spacing: 0.26,
        eyeSize: 0.06,
        blushEnabled: true,
        style: 'cute',
      },
      active: true,
      createdAt: now,
    },
    {
      id: 'starter-cozy-mug',
      name: '打工保温杯',
      personality: 'lazy',
      imageDataUrl: svgToDataUrl(COZY_MUG_SVG),
      width: 260,
      height: 260,
      scale: 0.52,
      liveliness: 'calm',
      outlineEnabled: true,
      flipOnWalk: false,
      eyes: {
        enabled: true,
        centerX: 0.47,
        centerY: 0.56,
        spacing: 0.24,
        eyeSize: 0.072,
        blushEnabled: true,
        style: 'googly',
      },
      active: true,
      createdAt: now + 1,
    },
  ];
}
