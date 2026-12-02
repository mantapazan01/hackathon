import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

/** QR в углу пульта: открывает блок «Сбои» на телефоне члена жюри. Рисуется локально, без внешних сервисов. */
export function Qr(props: { url: string | null }) {
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    if (!props.url) return;
    let alive = true;
    QRCode.toString(props.url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#031c14ff', light: '#ffffffff' } })
      .then((s) => alive && setSvg(s))
      .catch(() => alive && setSvg(null));
    return () => {
      alive = false;
    };
  }, [props.url]);
  return (
    <figure className="qr" title={props.url ?? undefined}>
      <div className="qr-code" aria-label={props.url ? `QR-код: ${props.url}` : 'QR-код готовится'} role="img" dangerouslySetInnerHTML={svg ? { __html: svg } : undefined} />
      <figcaption>
        Сбои — на телефоне
        {props.url ? <span className="qr-url mono">{props.url.replace(/^http:\/\//, '')}</span> : null}
      </figcaption>
    </figure>
  );
}
