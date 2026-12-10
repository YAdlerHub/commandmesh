import QRCode from 'qrcode';
import { useMemo } from 'react';

/**
 * Renders a QR code as SVG paths (no HTML injection). Scanners need dark-on-light with a quiet
 * zone, so this is the one deliberately light element in the dark UI.
 */
export function QrCode({
  value,
  label,
  size = 176,
}: {
  value: string;
  label: string;
  size?: number;
}) {
  const { count, path } = useMemo(() => {
    const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
    const n = qr.modules.size;
    const data = qr.modules.data;
    let d = '';
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (data[y * n + x]) d += `M${x + 4} ${y + 4}h1v1h-1z`;
      }
    }
    return { count: n, path: d };
  }, [value]);
  const box = count + 8; // 4-module quiet zone on every side
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${box} ${box}`}
      width={size}
      height={size}
      shapeRendering="crispEdges"
      className="rounded-sm"
    >
      <rect width={box} height={box} fill="#ffffff" />
      <path d={path} fill="#0b0f14" />
    </svg>
  );
}
