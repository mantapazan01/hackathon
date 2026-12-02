/**
 * AT-20 (tz/12-testing.md, 2.3; tz/09 T-10): нет внешних соединений.
 * 1) Во время полного сценария перехватываются все исходящие TCP-соединения процесса (банк, шлюз, клиент-драйвер, модель):
 *    допустимы только 127.0.0.1 / localhost / ::1.
 * 2) В исходниках продукта нет адресов вне 127.0.0.1, localhost и PUBLIC_HOST (шрифты и картинки — локальные).
 */
import net from 'node:net';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Device, ROOT, Stand, expected } from './harness';

const X = expected();
const hosts = new Set<string>();
const origConnect = net.Socket.prototype.connect;

beforeAll(() => {
  net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
    const a = args[0] as { host?: string; path?: string } | number | string;
    if (typeof a === 'object' && a && !('path' in a && a.path)) hosts.add(String(a.host ?? 'localhost'));
    else if (typeof a === 'number') hosts.add(String(typeof args[1] === 'string' ? args[1] : 'localhost'));
    return (origConnect as (...x: unknown[]) => net.Socket).apply(this, args);
  } as typeof net.Socket.prototype.connect;
});
afterAll(() => {
  net.Socket.prototype.connect = origConnect;
});

describe('AT-20: нет внешних соединений', () => {
  it('полный сценарий: поиск → платёж → подпись → исполнение → прогноз → объяснение — только локальные адреса', async () => {
    const stand = await Stand.start({ execDelayMs: 200 });
    const dev = new Device(stand, X.client);
    try {
      await dev.open();
      await dev.say(X.phrases.november);
      const card = await dev.say(X.phrases.repeat);
      const from = dev.events.length;
      await dev.sign(card.card!);
      await dev.waitMessage('TXT-EXECUTED', from, 10000);
      await dev.say(X.phrases.forecast);
      await dev.say('Почему?');
      await dev.say(X.phrases.betaBlock);
    } finally {
      dev.close();
      await stand.stop();
    }
    expect(hosts.size).toBeGreaterThan(0);
    for (const h of hosts) expect(['127.0.0.1', 'localhost', '::1', '0.0.0.0'], `исходящее соединение на ${h}`).toContain(h);
  });

  it('в исходниках продукта нет внешних адресов', () => {
    const roots = ['apps/gateway/src', 'apps/mock-bank/src', 'apps/mobile/src', 'apps/mobile/app', 'apps/console/src', 'packages/shared/src'];
    const files: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx|js|mjs|css|html|json)$/.test(n)) files.push(p);
      }
    };
    for (const r of roots) walk(resolve(ROOT, r));
    const bad: string[] = [];
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/https?:\/\/([a-zA-Z0-9.-]+)/g)) {
        const host = m[1];
        if (['127.0.0.1', 'localhost', 'www.w3.org', 'PUBLIC'].includes(host)) continue; // w3.org — пространство имён SVG, не запрос
        bad.push(`${f.replace(ROOT, '')}: ${m[0]}`);
      }
      if (/fonts\.googleapis|fonts\.gstatic|cdn\./.test(text)) bad.push(`${f.replace(ROOT, '')}: внешний шрифт/CDN`);
    }
    expect(bad).toEqual([]);
  });
});
