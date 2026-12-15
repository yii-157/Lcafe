import { useEffect, useState } from 'react';

/** QR 內容只含訂單 id 與內部驗證碼；消費者畫面不顯示 4 位數字。 */
export function pickupQrValue(orderId: string, pickupCode: string): string {
  return `lcafe:order:${orderId}:${pickupCode}`;
}

/** 本機產生 QR（不送外部圖片服務，離線/隱私都沒問題） */
export function PickupQrCode({ orderId, pickupCode, size = 196 }: {
  orderId: string; pickupCode: string; size?: number;
}) {
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    setFailed(false);
    // qrcode 套件只在真的要顯示 QR 時才載入，不拖慢首屏
    import('qrcode').then(({ default: QRCode }) => QRCode.toDataURL(pickupQrValue(orderId, pickupCode), {
      width: size * 2,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#3d2716', light: '#fffdf8' },
    })).then((url) => { if (alive) setSrc(url); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [orderId, pickupCode, size]);

  if (failed) {
    return <div className="pickup-qr pickup-qr-fallback" style={{ width: size, height: size }}>
      QR 產生失敗，請重新整理
    </div>;
  }
  if (!src) {
    return <div className="pickup-qr pickup-qr-loading" style={{ width: size, height: size }} aria-label="QR Code 產生中" />;
  }
  return (
    <img className="pickup-qr" src={src} width={size} height={size}
      alt="取貨 QR Code，請出示給店家掃描" />
  );
}
