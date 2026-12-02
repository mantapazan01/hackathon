/**
 * Снимочный тест каталога TXT-* против tz/03-dialogs.md (NFR-4): каждый текст каталога дословно совпадает с ТЗ.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TXT, TXT_PARTS } from '../src/texts';

const md = readFileSync(resolve(__dirname, '../../../tz/03-dialogs.md'), 'utf8');

function catalogFromMd(): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of md.split('\n')) {
    const m = /^\| `(TXT-[^`]+)` \| (.+?) \|(?: .* \|)?\s*$/.exec(line);
    if (!m) continue;
    let text = m[2].trim();
    // в таблицах с третьим столбцом (чипы) отделяем текст
    const cells = line.split(' | ');
    if (cells.length >= 3) text = cells[1].trim();
    text = text.replace(/<br>/g, '\n').replace(/ \*[^*]+\*(?=\n|$)/g, '');
    map.set(m[1], text);
  }
  return map;
}

describe('каталог TXT-* = tz/03-dialogs.md', () => {
  const fromMd = catalogFromMd();
  it('в ТЗ найдены тексты', () => {
    expect(fromMd.size).toBeGreaterThan(60);
  });
  for (const [id, text] of Object.entries(TXT)) {
    it(id, () => {
      expect(fromMd.has(id), `${id} нет в tz/03-dialogs.md`).toBe(true);
      expect(text).toBe(fromMd.get(id));
    });
  }
  it('части составных шаблонов — подстроки шаблона', () => {
    for (const [id, parts] of Object.entries(TXT_PARTS)) {
      const full = (TXT as Record<string, string>)[id];
      for (const [k, p] of Object.entries(parts)) {
        if (k === 'allPayees') continue;
        expect(full.includes(p), `${id}.${k}`).toBe(true);
      }
    }
  });
});
