/**
 * Сводка при входе (tz/03-dialogs.md, 4.12; 7.8). Пункт 1 очереди возврата открыт по решению владельца продукта
 * 03.12.2026: в сводке остаток, число ждущих подтверждения и замечания по данным DR-1…DR-4 (tz/08, 4.2).
 * FEATURE_BRIEF_REMARKS=0 возвращает сводку без замечаний (как до возврата пункта, O-10). Только GET.
 */
import { CHIP, DR_TEXT, STATUS, TXT_BRIEF, checkIbanBY, formatDate, formatDateShort, formatInt, formatMoney, normalizeIban, plural, type DocView } from '@app/shared';
import { listDrafts } from '../confirm/cards';
import { ref } from '../facts';
import { chip, tl, whyChip } from '../render/blocks';
import type { DirectoryEntry } from '../rules/engine';
import type { Reply, TurnContext } from './context';
import { loadBalances, loadDirectory, loadHistory, loadProfile } from './load';

export function shortClientName(name: string): string {
  const m = /^ИП\s+(\S+)\s+(\S+)\s+(\S+)/.exec(name);
  return m ? `${m[2]} ${m[3]}` : name;
}

export async function brief(ctx: TurnContext): Promise<Reply> {
  const F = ctx.facts;
  const withRemarks = process.env.FEATURE_BRIEF_REMARKS !== '0';
  const prof = await loadProfile(ctx);
  const bs = await loadBalances(ctx, prof.client.accounts.map((a) => a.accountNumber), { allowUnavailable: true });
  const hist = await loadHistory(ctx);
  const ok = bs.filter((b) => b.kopecks !== null);
  const totalK = ok.reduce((a, b) => a + (b.kopecks ?? 0), 0);
  const total = F.calc(ok.map((b) => b.fact!.display).join(' + ') || '0', ok.map((b) => b.fact!), 'money', totalK, formatMoney(totalK), 'на счетах');
  const local = listDrafts(ctx.gw, ctx.session.id).filter((d) => d.state === 'deferred' || d.state === 'open').length;
  const ready = hist.docs.filter((d) => d.statusId === STATUS.READY.id).length;
  const accepted = hist.docs.filter((d) => d.statusId === STATUS.ACCEPTED.id).length;
  const nLocal = F.calc('черновики в шлюзе + документы «Готов к подписанию»', [hist.fact], 'count', local + ready, String(local + ready), 'ждут подтверждения');
  const nAcc = F.calc('документы «Принят банком»', [hist.fact], 'count', accepted, String(accepted), 'отправлено и не исполнено');
  const calc = F.config('CALC_DATE', 'date', ctx.calcDate, formatDate(ctx.calcDate), 'расчётная дата');
  const remarks: Array<{ code: string; text: string; factIds: string[] }> = [];
  if (withRemarks) {
    const d = await loadDirectory(ctx);
    remarks.push(...dataRemarks(d.dir, hist.docs));
  }
  const lines = [tl(TXT_BRIEF.balance, { balance_total: ref(total) }, 'fact'), tl(TXT_BRIEF.pending, { n_pending_local: ref(nLocal), n_accepted: ref(nAcc) }, 'fact')];
  if (remarks.length) lines.push(tl(TXT_BRIEF.remarks, { n_remarks: String(remarks.length) }));
  ctx.log('brief.rendered', { remarks: remarks.map((r) => r.code), factIds: [total.id, nLocal.id, nAcc.id] });
  return {
    blocks: [
      {
        type: 'brief',
        greeting: tl(TXT_BRIEF.greeting, { client_short_name: shortClientName(prof.client.name), calc_date: ref(calc) }).segments.map((s) => ('text' in s ? s.text : s.display)).join(''),
        lines,
        remarks: remarks.slice(0, 3),
        moreRemarks: Math.max(0, remarks.length - 3),
      },
    ],
    chips: [
      // «Подробнее о замечаниях» — только когда часть замечаний не поместилась (в сводке их не больше трёх)
      ...(remarks.length > 3 ? [chip(CHIP.moreRemarks, { intent: 'BRIEF' })] : []),
      chip(CHIP.lastPayment, { intent: 'FIND_OPS', nlu: { selector: 'last' } }),
      chip(CHIP.enoughMoney, { intent: 'FORECAST' }),
      whyChip(),
    ],
    templateIds: ['TXT-BRIEF'],
    explain: { kind: 'brief', slots: { n_get: String(ctx.getRequestCount().get), remarks_basis: remarks.length ? remarks.map((r) => r.code).join(', ') : 'замечаний нет' } },
  };
}

/** Замечания по данным DR-1…DR-4 (tz/08-agent-core.md, 4.2). Счета — шестью последними знаками. */
export function dataRemarks(dir: DirectoryEntry[], docs: DocView[]): Array<{ code: string; text: string; factIds: string[] }> {
  const out: Array<{ code: string; text: string; factIds: string[] }> = [];
  const tail = (a: string) => `…${normalizeIban(a).slice(-6)}`;
  const executed = docs.filter((d) => d.statusId === STATUS.EXECUTED.id);
  // DR-1
  const byPayee = new Map<string, DocView[]>();
  for (const d of executed) byPayee.set(d.payeeUnp, [...(byPayee.get(d.payeeUnp) ?? []), d]);
  for (const [unp, list] of byPayee) {
    const own = dir.find((c) => c.unp === unp);
    for (const acc of new Set(list.map((d) => normalizeIban(d.payeeAccount)))) {
      const owner = dir.find((c) => normalizeIban(c.account) === acc && c.unp !== unp);
      if (!owner || !own) continue;
      const hits = list.filter((d) => normalizeIban(d.payeeAccount) === acc).sort((a, b) => (a.date < b.date ? -1 : 1));
      out.push({
        code: 'DR-1',
        text: DR_TEXT['DR-1']
          .replace('{n} платежа', nPays(hits.length))
          .replace(/\{cp_x\}/g, own.name)
          .replace('{dates}', hits.map((h) => formatDateShort(h.date)).join(' и '))
          .replace('{iban_tail}', tail(acc))
          .replace('{cp_y}', owner.name)
          .replace('{iban_dir_tail}', tail(own.account)),
        factIds: [],
      });
    }
  }
  // DR-2
  for (const c of dir) {
    if (checkIbanBY(c.account).ok) continue;
    const n = executed.filter((d) => normalizeIban(d.payeeAccount) === normalizeIban(c.account)).length;
    out.push({ code: 'DR-2', text: DR_TEXT['DR-2'].replace('{cp_name}', c.name).replace('{ На него исполнено {n} платежа.}', n ? ` На него исполнено ${nPays(n)}.` : ''), factIds: [] });
  }
  // DR-3: у одного УНП в справочнике несколько записей с разными счетами
  const byUnp = new Map<string, DirectoryEntry[]>();
  for (const c of dir) byUnp.set(c.unp, [...(byUnp.get(c.unp) ?? []), c]);
  for (const list of byUnp.values()) {
    const accs = new Set(list.map((c) => normalizeIban(c.account)));
    if (accs.size < 2) continue;
    out.push({ code: 'DR-3', text: DR_TEXT['DR-3'].replace('{cp_name}', list[0].name).replace('{n} записи', `${formatInt(list.length)} ${plural(list.length, 'запись', 'записи', 'записей')}`), factIds: [] });
  }
  // DR-4: получатель есть в истории, но не в справочнике
  const known = new Set(dir.map((c) => c.unp));
  for (const [unp, list] of byPayee) {
    if (known.has(unp)) continue;
    out.push({ code: 'DR-4', text: DR_TEXT['DR-4'].replace('{cp_name}', list[0].payeeName).replace('{n} платежа', nPays(list.length)), factIds: [] });
  }
  return out;
}

const nPays = (n: number) => `${formatInt(n)} ${plural(n, 'платёж', 'платежа', 'платежей')}`;
