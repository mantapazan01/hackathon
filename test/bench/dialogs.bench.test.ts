/** Исследовательские диалоги: печатает ход за ходом, что ответил помощник (pnpm vitest --project bench dialogs). */
import { afterAll, beforeAll, it } from 'vitest';
import { Device, Stand, expected } from '../acceptance/harness';

const X = expected();
let stand: Stand;
let dev: Device;
beforeAll(async () => {
  stand = await Stand.start();
}, 120000);
afterAll(async () => {
  dev?.close();
  await stand?.stop();
});

const DIALOGS: string[][] = (process.env.DIALOGS ? JSON.parse(process.env.DIALOGS) : [
  ['Найди последний платёж Берёзке и повтори его'],
  ['Заплати Ромашке 500', 'скинь лотосу 300 за услуги'],
  ['Заплати Ромашке 500 за товары', 'а сколько у меня денег?', 'сумму 700', 'почему?'],
  ['Повтори последний платёж Берёзке, но на 5000', 'почему?', 'нет'],
  ['Переведи денег', '500 Ромашке за товары'],
  ['Сколько ушло в ноябре', 'а в октябре?', 'а Лотосу?'],
  ['Привет', 'Спасибо, пока'],
]) as string[][];

it('диалоги', async () => {
  const out: string[] = [];
  for (const d of DIALOGS) {
    dev?.close();
    await stand.gwPost('/__admin/reset');
    dev = new Device(stand, X.client);
    await dev.open();
    out.push('────────');
    for (const phrase of d) {
      const t = await dev.say(phrase);
      out.push(`» ${phrase}\n  [${String(t.parsed?.data.intent ?? '')}] ${t.templateIds.join(',')}${t.card ? ` · КАРТОЧКА ${t.card.payee.name} ${t.card.amount}` : ''}\n  ${t.all.replace(/\n/g, '\n  ').slice(0, 600)}\n  чипы: ${t.chips.map((c) => c.label).join(' | ')}`);
    }
  }
  console.log(out.join('\n'));
}, 600000);
