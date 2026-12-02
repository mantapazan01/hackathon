/**
 * PDF документа Фина собирается на устройстве (Q-42): HTML из содержимого блока `document` → expo-print → файл,
 * «Поделиться» — системное меню (expo-sharing). Страницы — те же, что на экране (paginate из shared).
 * Ни одного внешнего адреса: шрифты системные, картинок нет. В подвале каждой страницы — отпечаток.
 * В вебе файл не пишется: открывается окно печати браузера (там же «Сохранить как PDF»).
 */
import { Platform } from 'react-native';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { paginate, type BlockOf, type DocSection } from '@app/shared';

type Doc = BlockOf<'document'>;

/** Доля 0…1000 → проценты; всё нечисловое — 0 (в style не попадает ничего, кроме числа). */
const pct = (v: unknown) => Math.max(0, Math.min(100, (Number(v) || 0) / 10));
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function section(s: DocSection): string {
  switch (s.type) {
    case 'headline': {
      const [w, f] = s.value.replace(/\s?BYN$/, '').split(',');
      return `<div class="cap">${esc(s.title)}</div><div class="big">${esc(w)}<span class="frac">${f ? `,${esc(f)}` : ''}</span> <span class="cur">BYN</span></div>${s.note ? `<div class="muted">${esc(s.note)}</div>` : ''}`;
    }
    case 'filters':
      return `<div class="muted filters">Отбор: ${s.items.map(esc).join('; ')}</div>`;
    case 'bars':
      return `<div class="cap sec">${esc(s.title)}</div>${s.rows
        .map(
          (r) =>
            `<div class="bar"><div class="bl"><span>${esc(r.name)}</span><span class="num">${esc(r.value)}</span></div><div class="track"><div class="fill" style="width:${pct(r.share)}%"></div></div><div class="muted small">${esc(r.note)}</div></div>`,
        )
        .join('')}`;
    case 'table':
      return `<div class="cap sec">${esc(s.title)}</div><table><thead><tr>${s.columns.map((c, i) => `<th class="${s.align[i]}">${esc(c)}</th>`).join('')}</tr></thead><tbody>${s.rows
        .map((r) => `<tr>${r.map((c, i) => `<td class="${s.align[i]}">${esc(c)}</td>`).join('')}</tr>`)
        .join('')}${s.total ? `<tr class="total">${s.total.map((c, i) => `<td class="${s.align[i]}">${esc(c)}</td>`).join('')}</tr>` : ''}</tbody></table>`;
    case 'chart':
      return `<div class="cap sec">${esc(s.title)}</div><div class="chart">${s.points
        .map((p) => `<div class="col"><div class="num small">${esc(p.value)}</div><div class="colbar" style="height:${Math.max(2, pct(p.level))}%"></div><div class="muted small">${esc(p.label)}</div></div>`)
        .join('')}</div>`;
    case 'gap':
      return `<div class="gap"><div class="cap">${esc(s.title)} · пробел</div><div>${esc(s.text)}</div></div>`;
    case 'note':
      return `<div class="cap sec">${esc(s.title)}</div>${s.lines.map((l) => `<div class="muted small">${esc(l)}</div>`).join('')}`;
  }
}

export function docHtml(d: Doc): string {
  const pages = paginate(d.content);
  const body = pages
    .map(
      (secs, i) => `<section class="page">
  ${i === 0 ? `<h1>${esc(d.content.title)}</h1><div class="muted">${esc(d.content.client)} · ${esc(d.content.period)}</div>` : `<div class="muted small">${esc(d.content.title)}</div>`}
  ${secs.map(section).join('\n')}
  <footer><span>Отпечаток ${esc(d.fingerprint)} · не заменяет документы банка</span><span>${i + 1} / ${pages.length}</span></footer>
</section>`,
    )
    .join('\n');
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>${esc(d.content.title)}</title><style>
@page { size: A4; margin: 0; }
* { box-sizing: border-box; }
body { margin: 0; font-family: -apple-system, "Helvetica Neue", Roboto, Arial, sans-serif; color: #0B1512; font-size: 11pt; }
.page { position: relative; width: 210mm; height: 297mm; padding: 18mm 16mm 22mm; page-break-after: always; overflow: hidden; }
.page:last-child { page-break-after: auto; }
h1 { font-size: 20pt; font-weight: 600; margin: 0 0 4pt; letter-spacing: -0.3pt; }
.muted { color: #5B6B66; } .small { font-size: 9pt; }
.cap { margin-top: 16pt; font-size: 8.5pt; letter-spacing: 0.8pt; text-transform: uppercase; color: #5B6B66; }
.sec { border-top: 0.5pt solid #D5DCDA; padding-top: 10pt; }
.big { font-size: 32pt; font-weight: 500; letter-spacing: -1pt; margin: 2pt 0; font-variant-numeric: tabular-nums; }
.frac { color: #8A9792; } .cur { font-size: 14pt; color: #5B6B66; }
.filters { margin-top: 6pt; }
.bar { margin-top: 7pt; } .bl { display: flex; justify-content: space-between; }
.track { height: 6pt; background: #EEF2F1; border-radius: 3pt; margin-top: 3pt; } .fill { height: 6pt; background: #21A19A; border-radius: 3pt; }
.num { font-variant-numeric: tabular-nums; white-space: nowrap; }
table { width: 100%; border-collapse: collapse; margin-top: 6pt; font-size: 9.5pt; }
th { text-align: left; font-weight: 500; color: #5B6B66; border-bottom: 0.5pt solid #D5DCDA; padding: 4pt 4pt 4pt 0; }
td { padding: 5pt 4pt 5pt 0; border-bottom: 0.5pt solid #EEF2F1; vertical-align: top; }
.right { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
tr.total td { font-weight: 600; border-bottom: none; }
.chart { display: flex; gap: 14pt; align-items: flex-end; height: 120pt; margin-top: 8pt; }
.col { flex: 1; display: flex; flex-direction: column; justify-content: flex-end; height: 100%; gap: 3pt; }
.colbar { background: #21A19A; border-radius: 3pt 3pt 0 0; }
.gap { margin-top: 14pt; padding: 10pt 12pt; border: 0.8pt dashed #B9C4C0; border-radius: 8pt; }
.gap .cap { margin-top: 0; }
footer { position: absolute; left: 16mm; right: 16mm; bottom: 10mm; display: flex; justify-content: space-between; font-size: 8.5pt; color: #5B6B66; border-top: 0.5pt solid #D5DCDA; padding-top: 5pt; }
</style></head><body>${body}</body></html>`;
}

/** PDF в файл на устройстве. В вебе — окно печати браузера; null. */
export async function makePdf(d: Doc): Promise<{ uri: string; pages: number } | null> {
  const html = docHtml(d);
  if (Platform.OS === 'web') {
    await Print.printAsync({ html });
    return null;
  }
  const r = await Print.printToFileAsync({ html, width: 595, height: 842 });
  return { uri: r.uri, pages: r.numberOfPages ?? d.pages };
}

/** «Поделиться»: PDF → системное меню (почта, мессенджеры, «Сохранить в Файлы»). */
export async function sharePdf(d: Doc, dialogTitle = d.content.title): Promise<'shared' | 'web' | 'unavailable'> {
  const f = await makePdf(d);
  if (!f) return 'web';
  if (!(await Sharing.isAvailableAsync())) return 'unavailable';
  await Sharing.shareAsync(f.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle });
  return 'shared';
}
