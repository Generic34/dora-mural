import React, { useState } from 'react';

type PresenceStatus = 'online' | 'away' | 'busy' | 'offline';

/**
 * Icon-only Dora logo for the Chat header (40px x 40px matching the ≡ menu button)
 */
export function DoraLogo() {
  const [logoFailed, setLogoFailed] = useState(false);

  if (logoFailed) {
    return (
      <div
        className="w-10 h-10 rounded-xl bg-[#16794a] text-white flex items-center justify-center select-none shrink-0 shadow-xs"
        aria-label="Dora Social"
      >
        <span className="font-display font-extrabold text-[23px] leading-none tracking-tight">
          D
        </span>
      </div>
    );
  }

  return (
    <div className="w-10 h-10 flex items-center justify-center select-none shrink-0">
      <img
        src="./logo-dora-D.png"
        alt="Dora Social"
        onError={() => setLogoFailed(true)}
        onLoad={(e) => {
          if (e.currentTarget.naturalWidth === 0) {
            setLogoFailed(true);
          }
        }}
        className="w-10 h-10 object-contain block"
      />
    </div>
  );
}

/**
 * Full Dora.br logo for the Search screen (./logo-dora.png with clean typographic fallback)
 */
export function DoraFullLogo({
  height,
  width,
}: {
  height?: number;
  width?: number;
}) {
  const [logoFailed, setLogoFailed] = useState(false);

  if (logoFailed) {
    const isLarge = Boolean(width && width >= 150);
    return (
      <div className="inline-flex items-center select-none" aria-label="Dora Social">
        <span
          className={`font-display font-extrabold tracking-tight leading-none ${
            isLarge ? 'text-[38px]' : 'text-[28px]'
          }`}
        >
          <span className="text-slate-900 dark:text-white">Dora </span>
          <span className="text-[#16794a] dark:text-[#34D399]">Social</span>
        </span>
      </div>
    );
  }

  return (
    <img
      src="./logo-dora.png"
      alt="Dora Social"
      style={width ? { width, height: 'auto' } : { height: height ?? 38 }}
      onError={() => setLogoFailed(true)}
      onLoad={(e) => {
        if (e.currentTarget.naturalWidth === 0) {
          setLogoFailed(true);
        }
      }}
      className="max-w-full object-contain block select-none"
    />
  );
}

export function VerifiedBadge({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="shrink-0 inline-block"
      aria-label="Verificado"
    >
      <circle cx="10" cy="10" r="9" fill="#16794a" />
      <path
        d="M6.4 10.2L8.75 12.55L13.7 7.6"
        stroke="white"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function GovBrLogo({ className = 'text-base' }: { className?: string }) {
  return (
    <span className={`font-display font-extrabold tracking-tight select-none ${className}`}>
      <span className="text-[#1351B4] dark:text-sky-400">g</span>
      <span className="text-[#EAB308]">o</span>
      <span className="text-[#168821] dark:text-emerald-400">v</span>
      <span className="text-[#1351B4] dark:text-sky-400">.</span>
      <span className="text-[#1351B4] dark:text-sky-400">b</span>
      <span className="text-[#EAB308]">r</span>
    </span>
  );
}

export function BankLogo({
  logoKey,
  size = 40,
}: {
  logoKey: 'nacional' | 'estrela' | 'violeta' | 'sul' | 'verde';
  size?: number;
}) {
  if (logoKey === 'nacional') {
    return (
      <div
        style={{ width: size, height: size }}
        className="rounded-full bg-[#1E3A8A] text-white flex items-center justify-center shrink-0 font-display font-bold text-[0.875rem] tracking-tight border border-[#CBD5E1] dark:border-[#2D3B49]"
      >
        <span className="text-[#FACC15]">BN</span>
      </div>
    );
  }
  if (logoKey === 'estrela') {
    return (
      <div
        style={{ width: size, height: size }}
        className="rounded-full bg-[#EA580C] text-white flex items-center justify-center shrink-0 font-display font-bold text-[0.875rem] tracking-tight border border-[#CBD5E1] dark:border-[#2D3B49]"
      >
        BE
      </div>
    );
  }
  if (logoKey === 'violeta') {
    return (
      <div
        style={{ width: size, height: size }}
        className="rounded-full bg-[#6D28D9] text-white flex items-center justify-center shrink-0 font-display font-bold text-[0.875rem] tracking-tight border border-[#CBD5E1] dark:border-[#2D3B49]"
      >
        BV
      </div>
    );
  }
  if (logoKey === 'sul') {
    return (
      <div
        style={{ width: size, height: size }}
        className="rounded-full bg-[#0F766E] text-white flex items-center justify-center shrink-0 font-display font-bold text-[0.875rem] tracking-tight border border-[#CBD5E1] dark:border-[#2D3B49]"
      >
        BS
      </div>
    );
  }
  return (
    <div
      style={{ width: size, height: size }}
      className="rounded-full bg-[#16794a] text-white flex items-center justify-center shrink-0 font-display font-bold text-[0.875rem] tracking-tight border border-[#CBD5E1] dark:border-[#2D3B49]"
    >
      CV
    </div>
  );
}

export function InstitutionalCrestSeal({ size = 26 }: { size?: number }) {
  return (
    <div
      style={{ width: size, height: size }}
      className="rounded-full bg-white/85 border border-[#114B5F]/35 flex items-center justify-center shrink-0 shadow-2xs"
      aria-hidden="true"
    >
      <svg viewBox="0 0 28 28" width={size - 4} height={size - 4} fill="none">
        <circle cx="14" cy="14" r="11" stroke="#114B5F" strokeWidth="1.2" strokeDasharray="2 1.5" />
        <path
          d="M9.5 9.5H18.5V14.5C18.5 17.8 14 19.8 14 19.8C14 19.8 9.5 17.8 9.5 14.5V9.5Z"
          fill="#114B5F"
          fillOpacity="0.14"
          stroke="#114B5F"
          strokeWidth="1.4"
        />
        <text
          x="14"
          y="15.7"
          textAnchor="middle"
          fill="#114B5F"
          fontFamily="Plus Jakarta Sans, sans-serif"
          fontWeight="800"
          fontSize="5.4"
        >
          BR
        </text>
      </svg>
    </div>
  );
}

// Stable real photographic portraits (same photo for Pedro Silva across CNH, CIN, Profile, and Chat)
export const PHOTO_URLS: Record<string, string> = {
  maria: 'https://randomuser.me/api/portraits/women/44.jpg',
  joao: 'https://randomuser.me/api/portraits/men/32.jpg',
  pedro: 'https://randomuser.me/api/portraits/men/86.jpg',
  'pedro-id': 'https://randomuser.me/api/portraits/men/86.jpg',
  ana: 'https://randomuser.me/api/portraits/women/65.jpg',
  lucas: 'https://randomuser.me/api/portraits/men/52.jpg',
  vouviajar: 'https://randomuser.me/api/portraits/men/22.jpg',
};

const FAMILY_COLLAGE_URLS = [
  'https://randomuser.me/api/portraits/women/44.jpg',
  'https://randomuser.me/api/portraits/men/32.jpg',
  'https://randomuser.me/api/portraits/women/68.jpg',
  'https://randomuser.me/api/portraits/men/75.jpg',
];

function getInitials(name: string): string {
  return (
    name
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0].toUpperCase())
      .join('') || 'D'
  );
}

export function PresenceDot({
  presence,
  size = 'md',
}: {
  presence?: PresenceStatus;
  size?: 'sm' | 'md';
}) {
  if (!presence || presence === 'offline') return null;

  const colorMap: Record<Exclude<PresenceStatus, 'offline'>, string> = {
    online: 'bg-[#16794a]',
    busy: 'bg-[#EF4444]',
    away: 'bg-[#F59E0B]',
  };

  const labelMap: Record<Exclude<PresenceStatus, 'offline'>, string> = {
    online: 'Online',
    busy: 'Ocupado',
    away: 'Ausente',
  };

  const dim = size === 'sm' ? 'w-2.5 h-2.5 ring-[1.5px]' : 'w-3 h-3 ring-2';

  return (
    <span
      title={labelMap[presence]}
      aria-label={labelMap[presence]}
      className={`rounded-full ring-white dark:ring-[#10171E] shrink-0 block ${dim} ${colorMap[presence]}`}
    />
  );
}

function PhotoAvatar({
  src,
  name,
  size,
  radiusClass,
}: {
  src: string;
  name: string;
  size: number;
  radiusClass: string;
}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        style={{ width: size, height: size, fontSize: Math.max(12, Math.round(size * 0.34)) }}
        className={`${radiusClass} bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-display font-semibold flex items-center justify-center shrink-0 select-none border border-slate-300/60 dark:border-slate-600`}
      >
        {getInitials(name)}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={name}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      style={{ width: size, height: size }}
      className={`${radiusClass} object-cover object-center shrink-0 bg-slate-200 dark:bg-slate-800 border border-black/5 dark:border-white/10`}
    />
  );
}

function FamilyGroupPhotoAvatar({
  size,
  radiusClass,
  name,
}: {
  size: number;
  radiusClass: string;
  name: string;
}) {
  const [failedCount, setFailedCount] = useState(0);

  if (failedCount >= 2) {
    return (
      <div
        style={{ width: size, height: size, fontSize: Math.max(12, Math.round(size * 0.34)) }}
        className={`${radiusClass} bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-display font-semibold flex items-center justify-center shrink-0 select-none border border-slate-300/60`}
      >
        {getInitials(name)}
      </div>
    );
  }

  return (
    <div
      style={{ width: size, height: size }}
      className={`${radiusClass} overflow-hidden shrink-0 grid grid-cols-2 grid-rows-2 gap-[1px] bg-white dark:bg-slate-900 border border-black/8 dark:border-white/10`}
      aria-label={name}
    >
      {FAMILY_COLLAGE_URLS.map((url, idx) => (
        <img
          key={idx}
          src={url}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setFailedCount((c) => c + 1)}
          className="w-full h-full object-cover"
        />
      ))}
    </div>
  );
}

export function ResilientPhoto({
  src,
  alt,
  fallbackLabel,
  className = 'w-full h-48 object-cover',
}: {
  src: string;
  alt: string;
  fallbackLabel?: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        className={`${className} bg-gradient-to-br from-[#1B4332] via-[#1E3A5F] to-[#0F172A] flex items-end p-4 text-white`}
      >
        <p className="text-[0.875rem] font-medium text-white/85">{fallbackLabel || alt}</p>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${className} bg-slate-200 dark:bg-slate-800`}
    />
  );
}

export function Avatar({
  avatarKey,
  name,
  size = 48,
  rounded = 'full',
}: {
  avatarKey: string;
  name: string;
  size?: number;
  rounded?: 'full' | 'md';
}) {
  const radiusClass = rounded === 'full' ? 'rounded-full' : 'rounded-xl';

  if (avatarKey === 'sus') {
    return (
      <div
        style={{ width: size, height: size }}
        className={`${radiusClass} bg-[#F2F6FA] border border-slate-300 flex items-center justify-center shrink-0 overflow-hidden`}
      >
        <svg viewBox="0 0 48 48" width={size} height={size}>
          <rect width="48" height="48" fill="#F2F6FA" />
          <text
            x="6.5"
            y="27.5"
            fill="#0B4A8C"
            fontFamily="Plus Jakarta Sans, sans-serif"
            fontWeight="800"
            fontSize="11"
            letterSpacing="-0.4"
          >
            SUS
          </text>
          <path d="M33.5 16H38V21.5H43.5V26H38V31.5H33.5V26H28V21.5H33.5V16Z" fill="#0B4A8C" />
        </svg>
      </div>
    );
  }

  if (avatarKey === 'receita' || avatarKey === 'receita-email') {
    return (
      <div
        style={{ width: size, height: size }}
        className={`${radiusClass} bg-[#F4F6F9] border border-slate-300 flex flex-col items-center justify-center shrink-0 overflow-hidden`}
      >
        <svg viewBox="0 0 48 48" width={size} height={size}>
          <rect width="48" height="48" fill="#F4F6F9" />
          <circle cx="24" cy="24" r="19" fill="none" stroke="#CBD5E1" strokeWidth="1" />
          <path d="M24 11L34 18.5L24 26L14 18.5L24 11Z" fill="#0F2D59" />
          <path d="M24 14.8L29.2 18.5L24 22.2L18.8 18.5L24 14.8Z" fill="#F4F6F9" />
          <text
            x="24"
            y="36.2"
            textAnchor="middle"
            fill="#0F2D59"
            fontFamily="Plus Jakarta Sans, sans-serif"
            fontWeight="800"
            fontSize="8.2"
            letterSpacing="0.8"
          >
            RFB
          </text>
        </svg>
      </div>
    );
  }

  if (avatarKey === 'cultura') {
    return (
      <div
        style={{ width: size, height: size }}
        className={`${radiusClass} bg-[#F4F7F5] border border-slate-300 flex items-center justify-center shrink-0 overflow-hidden`}
      >
        <svg viewBox="0 0 48 48" width={size} height={size}>
          <rect width="48" height="48" fill="#F4F7F5" />
          <circle cx="24" cy="24" r="19" fill="none" stroke="#CBD5E1" strokeWidth="1" />
          <path d="M14 17.5L24 12L34 17.5H14Z" fill="#1B4332" />
          <rect x="16.5" y="19" width="2.5" height="8" fill="#1B4332" />
          <rect x="22.75" y="19" width="2.5" height="8" fill="#1B4332" />
          <rect x="29" y="19" width="2.5" height="8" fill="#1B4332" />
          <rect x="14.5" y="28" width="19" height="1.8" rx="0.9" fill="#0F2D59" />
          <text
            x="24"
            y="37"
            textAnchor="middle"
            fill="#1B4332"
            fontFamily="Plus Jakarta Sans, sans-serif"
            fontWeight="800"
            fontSize="7.4"
            letterSpacing="0.6"
          >
            MinC
          </text>
        </svg>
      </div>
    );
  }

  // Instituto Federal sober minimal institutional grid mark
  if (avatarKey === 'if-oficial') {
    return (
      <div
        style={{ width: size, height: size }}
        className={`${radiusClass} bg-[#F4F8F5] border border-slate-300 flex items-center justify-center shrink-0 overflow-hidden`}
      >
        <svg viewBox="0 0 48 48" width={size} height={size}>
          <rect width="48" height="48" fill="#F4F8F5" />
          <circle cx="16.5" cy="14" r="3" fill="#DC2626" />
          <rect x="21.5" y="11" width="5.5" height="5.5" rx="1" fill="#16794a" />
          <rect x="29" y="11" width="5.5" height="5.5" rx="1" fill="#16794a" />
          <rect x="14" y="18.5" width="5.5" height="5.5" rx="1" fill="#16794a" />
          <rect x="21.5" y="18.5" width="5.5" height="5.5" rx="1" fill="#16794a" />
          <rect x="14" y="26" width="5.5" height="5.5" rx="1" fill="#16794a" />
          <rect x="21.5" y="26" width="5.5" height="5.5" rx="1" fill="#16794a" />
          <rect x="29" y="26" width="5.5" height="5.5" rx="1" fill="#16794a" />
          <rect x="14" y="33.5" width="5.5" height="5.5" rx="1" fill="#16794a" />
          <rect x="21.5" y="33.5" width="5.5" height="5.5" rx="1" fill="#16794a" />
        </svg>
      </div>
    );
  }

  // Ministério do Turismo sober minimal badge
  if (avatarKey === 'turismo') {
    return (
      <div
        style={{ width: size, height: size }}
        className={`${radiusClass} bg-[#F2F7F5] border border-slate-300 flex items-center justify-center shrink-0 overflow-hidden`}
      >
        <svg viewBox="0 0 48 48" width={size} height={size}>
          <rect width="48" height="48" fill="#F2F7F5" />
          <circle cx="24" cy="24" r="19" fill="none" stroke="#CBD5E1" strokeWidth="1" />
          <path d="M13 26L20 17L26 23L31 18L35 26H13Z" fill="#1B4332" />
          <text
            x="24"
            y="36"
            textAnchor="middle"
            fill="#0F2D59"
            fontFamily="Plus Jakarta Sans, sans-serif"
            fontWeight="800"
            fontSize="7.4"
            letterSpacing="0.5"
          >
            MTUR
          </text>
        </svg>
      </div>
    );
  }

  if (avatarKey === 'govbr') {
    return (
      <div
        style={{ width: size, height: size }}
        className={`${radiusClass} bg-[#F2F5FA] border border-slate-300 flex items-center justify-center shrink-0 overflow-hidden`}
      >
        <GovBrLogo className="text-[0.875rem]" />
      </div>
    );
  }

  if (avatarKey === 'detran') {
    return (
      <div
        style={{ width: size, height: size }}
        className={`${radiusClass} bg-[#F3F7F4] border border-slate-300 flex items-center justify-center shrink-0 overflow-hidden`}
      >
        <svg viewBox="0 0 48 48" width={size} height={size}>
          <rect width="48" height="48" fill="#F3F7F4" />
          <rect x="12" y="14" width="24" height="13" rx="3" fill="#1B4332" />
          <path d="M16 20.5H32" stroke="#FFFFFF" strokeWidth="1.8" strokeDasharray="3.5 2.5" />
          <text
            x="24"
            y="36.5"
            textAnchor="middle"
            fill="#1B4332"
            fontFamily="Plus Jakarta Sans, sans-serif"
            fontWeight="800"
            fontSize="7.2"
            letterSpacing="0.5"
          >
            DETRAN
          </text>
        </svg>
      </div>
    );
  }

  if (avatarKey === 'familia-grupo') {
    return <FamilyGroupPhotoAvatar size={size} radiusClass={radiusClass} name={name} />;
  }

  if (avatarKey.startsWith('data:image/') || avatarKey.startsWith('http://') || avatarKey.startsWith('https://')) {
    return <PhotoAvatar src={avatarKey} name={name} size={size} radiusClass={radiusClass} />;
  }

  const photoUrl = PHOTO_URLS[avatarKey];
  if (photoUrl) {
    return <PhotoAvatar src={photoUrl} name={name} size={size} radiusClass={radiusClass} />;
  }

  return (
    <div
      style={{ width: size, height: size, fontSize: Math.max(12, Math.round(size * 0.34)) }}
      className={`${radiusClass} bg-slate-200/90 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-display font-semibold flex items-center justify-center shrink-0 select-none border border-slate-300/50 dark:border-slate-600`}
    >
      {getInitials(name)}
    </div>
  );
}

/**
 * High-density 29x29 Version-3 standard QR code matrix
 */
export function QrCodeSvg({
  seed = 'dora-pix',
  size = 148,
}: {
  seed?: string;
  size?: number;
}) {
  const gridSize = 29;
  const hash = seed.split('').reduce((acc, ch, i) => acc + ch.charCodeAt(0) * (i + 13), 37);

  const isInBox = (r: number, c: number, br: number, bc: number, span: number) =>
    r >= br && r < br + span && c >= bc && c < bc + span;

  const isFinderZone = (r: number, c: number) =>
    isInBox(r, c, 0, 0, 8) ||
    isInBox(r, c, 0, gridSize - 8, 8) ||
    isInBox(r, c, gridSize - 8, 0, 8);

  const isFinderFilled = (r: number, c: number) => {
    const checkBox = (br: number, bc: number) => {
      if (!isInBox(r, c, br, bc, 7)) return null;
      const lr = r - br;
      const lc = c - bc;
      if (lr === 0 || lr === 6 || lc === 0 || lc === 6) return true;
      if (lr >= 2 && lr <= 4 && lc >= 2 && lc <= 4) return true;
      return false;
    };
    const tl = checkBox(0, 0);
    if (tl !== null) return tl;
    const tr = checkBox(0, gridSize - 7);
    if (tr !== null) return tr;
    const bl = checkBox(gridSize - 7, 0);
    if (bl !== null) return bl;
    return false;
  };

  const isAlignmentZone = (r: number, c: number) => isInBox(r, c, 20, 20, 5);
  const isAlignmentFilled = (r: number, c: number) => {
    const lr = r - 20;
    const lc = c - 20;
    if (lr === 0 || lr === 4 || lc === 0 || lc === 4) return true;
    return lr === 2 && lc === 2;
  };

  const cells: React.ReactElement[] = [];
  for (let r = 0; r < gridSize; r++) {
    for (let c = 0; c < gridSize; c++) {
      let filled = false;
      if (isFinderZone(r, c)) {
        filled = isFinderFilled(r, c);
      } else if (isAlignmentZone(r, c)) {
        filled = isAlignmentFilled(r, c);
      } else if (r === 6 || c === 6) {
        filled = (r + c) % 2 === 0;
      } else {
        const mix =
          ((r * 73 + c * 37 + hash * 17) ^ ((r + 3) * (c + 5) * 19) ^ (hash >> (r % 5))) >>> 0;
        filled = mix % 100 < 51;
      }

      if (filled) {
        cells.push(
          <rect
            key={`${r}-${c}`}
            x={c}
            y={r}
            width={1}
            height={1}
            fill="#0F172A"
            shapeRendering="crispEdges"
          />
        );
      }
    }
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox={`-2 -2 ${gridSize + 4} ${gridSize + 4}`}
      className="bg-white rounded-md block"
      role="img"
      aria-label="Código QR Pix"
    >
      <rect x="-2" y="-2" width={gridSize + 4} height={gridSize + 4} fill="#FFFFFF" />
      {cells}
    </svg>
  );
}
