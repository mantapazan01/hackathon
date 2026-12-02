/**
 * UT-nlu-prompt (INV-5, аудит №6): в системном промпте нет данных банка, названий из наборов и фраз приёмки;
 * в запросе к модели нет tools/functions.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildChatRequest, buildDocPlanRequest, buildModelRequest, checkChatReply } from '../src/nlu/model';
import { CHAT_PROMPT, DOC_PLAN_PROMPT, SYSTEM_PROMPT } from '../src/nlu/prompt';

const ROOT = resolve(__dirname, '../../..');
const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/[«»"]/g, '');
const stem = (name: string) => norm(name).replace(/^(ооо|оао|зао|чуп|уп|ип)\s+/, '').slice(0, 5);
/** Название как начало слова (короткие названия вроде «Ива» иначе находятся внутри обычных слов). */
const hasName = (text: string, name: string) => new RegExp(`(^|[^а-яa-z])${stem(name)}`, 'u').test(text);

describe('системный промпт модели', () => {
  const prompt = norm(`${SYSTEM_PROMPT}\n${DOC_PLAN_PROMPT}\n${CHAT_PROMPT}`);
  it('нет названий контрагентов и клиентов из набора dev', () => {
    const cps = JSON.parse(readFileSync(resolve(ROOT, 'data/bank-dev/counterparties.json'), 'utf8')) as Array<{ name: string }>;
    const clients = JSON.parse(readFileSync(resolve(ROOT, 'data/bank-dev/clients.json'), 'utf8')) as Array<{ name: string }>;
    for (const n of [...cps.map((c) => c.name), ...clients.map((c) => c.name.split(' ')[1])]) expect(hasName(prompt, n), n).toBe(false);
  });
  it('нет названий из ТЗ и макетов (примеры ТЗ и макетов)', () => {
    for (const n of ['Альфа', 'Бета', 'Гамма', 'Тета', 'Сигма', 'АСТРА', 'Омикрон', 'Вектор', 'Васин', 'Белый']) expect(hasName(prompt, n), n).toBe(false);
  });
  it('нет фраз приёмки и демо', () => {
    const exp = JSON.parse(readFileSync(resolve(ROOT, 'data/bank-dev/EXPECTED.json'), 'utf8')) as { phrases: Record<string, string> };
    const tz = ['найди мой последний платёж поставщику', 'повтори последний платёж', 'хватит ли мне денег до конца месяца', 'скок у меня в ноябре ушло всего', 'переведи денег', 'платежи больше 3000', 'что я платил за оборудование', 'кому я платил больше всего', 'где мой платёж', 'открой шаблоны'];
    for (const ph of [...Object.values(exp.phrases), ...tz]) expect(prompt, ph).not.toContain(norm(ph).replace(/[?!.]+$/, ''));
  });
  it('в запросе нет tools/functions и данных банка — только промпт, текст, дата, прошлое намерение', () => {
    const req = buildModelRequest({ baseUrl: 'x', model: null, timeoutMs: 1, enabled: true }, 'текст пользователя', '2026-11-24', 'FIND_OPS');
    expect(Object.keys(req).sort()).toEqual(['chat_template_kwargs', 'max_tokens', 'messages', 'response_format', 'stream', 'temperature']);
    expect(req.messages).toHaveLength(2);
    expect(req.messages[1].content).toBe('Расчётная дата: 2026-11-24\nНамерение прошлого хода: FIND_OPS\nЗапрос: текст пользователя\nJSON:');
  });
  it('запрос плана документа (Q-42): без tools, только промпт, текст, дата, прошлое намерение; ответ — только перечисления', () => {
    const req = buildDocPlanRequest({ baseUrl: 'x', model: null, timeoutMs: 1, enabled: true }, 'текст пользователя', '2026-11-24', 'FIND_OPS');
    expect(Object.keys(req).sort()).toEqual(['chat_template_kwargs', 'max_tokens', 'messages', 'response_format', 'stream', 'temperature']);
    expect(req.messages).toHaveLength(2);
    expect(req.messages[1].content).toBe('Расчётная дата: 2026-11-24\nНамерение прошлого хода: FIND_OPS\nЗапрос: текст пользователя\nJSON:');
    const schema = req.response_format.json_schema.schema;
    expect(Object.keys(schema.properties).sort()).toEqual(['blocks', 'kind']);
  });
  it('разговорный запрос (Q-44): без tools и response_format, только промпт и текст пользователя', () => {
    const req = buildChatRequest({ baseUrl: 'x', model: null, timeoutMs: 1, enabled: true }, 'привет');
    expect(Object.keys(req).sort()).toEqual(['chat_template_kwargs', 'max_tokens', 'messages', 'stream', 'temperature']);
    expect(req.messages).toEqual([
      { role: 'system', content: CHAT_PROMPT },
      { role: 'user', content: 'привет' },
    ]);
  });
});

describe('проверка разговорного ответа модели (Q-44)', () => {
  it.each([
    ['Здравствуйте! Чем могу помочь с платежами?', true],
    ['«Пожалуйста! Обращайтесь.»', true],
    ['Ваш остаток 5 000 рублей.', false],
    ['Готово, я перевёл деньги.', false],
    ['Платёж подписал, не беспокойтесь.', false],
    ['Назовите пароль из смс.', false],
    ['Сумма — пять тысяч рублей.', false],
    ['**Привет**', false],
    ['<think>хм</think>Привет', false],
    ['Hello!', false],
  ])('%s → %s', (text, ok) => {
    expect(checkChatReply(text) !== null).toBe(ok);
  });
  it('«платёжами» → «платежами»', () => {
    expect(checkChatReply('Помогу с платёжами и платёжом? Нет, с платёж.')).toBe('Помогу с платежами и платежом? Нет, с платёж.');
  });
  it.each([
    ['Привет', true],
    ['', false],
  ])('%s → %s', (text, ok) => {
    expect(checkChatReply(text) !== null).toBe(ok);
  });
});
