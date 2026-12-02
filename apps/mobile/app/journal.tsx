/**
 * Банк · Журнал (макет Journal): записи сессии понятными словами, «● Цепочка цела» (GET /v1/audit/verify),
 * «Проверить подпись записи N» — подпись последнего подтверждения ключом устройства (GET /v1/audit/consent/N).
 * Только чтение. Ответы банка (api.response) скрыты — их видно в паспорте решения.
 */
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { formatTimeSec, plural } from '@app/shared';
import { C, Header, Pill, Screen, Secondary, Stagger, Tx, useFrame } from '../src/dk/kit';
import { api } from '../src/net/gateway';
import { useSession } from '../src/state/session';
import { toast } from '../src/ui/toast';

type Entry = Awaited<ReturnType<typeof api.audit>>[number];

/** Запись журнала → строка макета («Фраза разобрана», «В банк: документ создан», «Вы подтвердили ключом»…). */
function label(e: Entry): string | null {
  const p = e.payload as Record<string, unknown>;
  const path = String(p.path ?? '');
  switch (e.type) {
    case 'session.started':
      return 'Сессия начата';
    case 'user.message':
      return 'Ваше сообщение';
    case 'nlu.parsed':
      return 'Фраза разобрана';
    case 'brief.rendered':
      return 'Показана сводка';
    case 'agent.message':
      return 'Ответ помощника';
    case 'clarification.asked':
      return 'Уточнение';
    case 'forecast.computed':
      return 'Посчитан прогноз';
    case 'draft.prepared':
      return 'Черновик собран';
    case 'confirmation.requested':
      return 'Показана карточка подписи';
    case 'confirmation.granted':
      return 'Вы подтвердили ключом';
    case 'confirmation.declined':
      return 'Вы не стали отправлять';
    case 'confirmation.expired':
      return 'Время на подпись истекло';
    case 'confirmation.superseded':
      return 'Карточка заменена новой';
    case 'explain.rendered':
      return 'Показан паспорт решения';
    case 'demo.reset':
      return 'Стенд сброшен';
    case 'submit.started':
      return 'Отправка в банк';
    case 'submit.finished':
      return p.docNumber ? `Отправлен документ № ${String(p.docNumber)}` : 'Отправка не прошла';
    case 'document.status_changed':
      return p.toStatusId === 17020 ? 'Банк принял платёж' : p.toStatusId === 17041 ? 'Банк исполнил платёж' : p.toStatusId === 17050 ? 'Банк отклонил платёж' : `Статус: ${String(p.toStatusName ?? 'изменён').toLowerCase()}`;
    case 'api.request':
      if (p.method === 'POST' && /sign/.test(path)) return 'В банк: документ подписан';
      if (p.method === 'POST') return 'В банк: документ создан';
      if (p.method === 'PATCH') return 'В банк: реквизиты заполнены';
      if (/balance/.test(path)) return 'Прочитан остаток';
      if (/documents/.test(path)) return 'Прочитана история';
      if (/counterpart/.test(path)) return 'Прочитан справочник';
      return 'Прочитан профиль';
    case 'guard.blocked':
      return p.reason === 'nlu_rejected' ? 'Защита: ответ модели отклонён' : p.reason === 'card_not_open' ? 'Защита: карточка уже закрыта' : p.reason === 'missing_fact' ? 'Защита: не хватило данных' : 'Защита сработала';
    case 'ui.navigate':
      return `Открыт экран «${String(p.title ?? '')}»`;
    case 'rule.evaluated':
    case 'params.resolved':
    case 'api.response':
      return null;
    default:
      return e.type;
  }
}

export default function Journal() {
  const { session } = useSession();
  const { dy, bottom } = useFrame();
  const [rows, setRows] = useState<Entry[] | null>(null);
  const [chain, setChain] = useState<boolean | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (!session) return;
      api
        .audit(session.sessionId)
        .then((r) => setRows([...r].reverse()))
        .catch(() => setRows([]));
      api
        .auditVerify()
        .then((v) => setChain(v.ok))
        .catch(() => setChain(null));
    }, [session]),
  );
  // подряд идущие чтения банка — одной строкой, как в макете («Прочитаны остатки и история»)
  const shown: Array<{ e: Entry; text: string; reads?: Set<string> }> = [];
  for (const e of rows ?? []) {
    const text = label(e);
    if (!text) continue;
    const prev = shown[shown.length - 1];
    const kind = /^Прочитан/.test(text) ? text.replace(/^Прочитан[аы]? /, '') : null;
    if (kind && prev?.reads) {
      prev.reads.add(kind);
      prev.text = prev.reads.has('остаток') && prev.reads.has('история') ? 'Прочитаны остатки и история' : prev.reads.size > 1 ? 'Прочитаны данные банка' : prev.text;
      continue;
    }
    shown.push(kind ? { e, text, reads: new Set([kind]) } : { e, text });
  }
  const consent = (rows ?? []).find((e) => e.type === 'confirmation.granted');
  const n = shown.length;
  // номер записи — как в списке на экране (а не сквозной номер журнала шлюза)
  const consentNo = consent ? n - shown.findIndex((x) => x.e === consent) : 0;
  const check = () => {
    if (!consent) return toast('Подтверждений в этой сессии ещё нет');
    api
      .consent(consent.seq)
      .then((r) => toast(r.ok ? `Подпись записи ${consentNo} верна · ключ ${r.certificateSerial}${r.deviceLabel ? ` · ${r.deviceLabel}` : ''}` : `Подпись записи ${consentNo} не сходится`))
      .catch(() => toast('Проверка не удалась: нет связи со стендом'));
  };
  return (
    <Screen>
      <Header
        title="Журнал"
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/bank'))}
        right={chain === null ? null : <Pill dot={chain ? C.mint : C.coral}>{chain ? 'Цепочка цела' : 'Цепочка нарушена'}</Pill>}
      />
      <View style={{ position: 'absolute', left: 0, right: 0, top: 116 + dy, bottom: 0 }}>
        <Tx size={40} w={500} ls={-0.045} lh={1.04} style={{ marginTop: 6, marginLeft: 18 }}>
          {rows ? `${n} ${plural(n, 'запись', 'записи', 'записей')}` : 'Журнал'}
        </Tx>
        <ScrollView style={{ flex: 1, marginTop: 14 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 120 + bottom }} showsVerticalScrollIndicator={false}>
          <Stagger step={40}>
          {shown.map(({ e, text }, i) => (
            <View key={e.seq} style={{ height: 52, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: i === shown.length - 1 ? 0 : 1, borderBottomColor: C.line }}>
              <Tx size={14} c={C.ter} style={{ minWidth: 20 }}>
                {n - i}
              </Tx>
              <Tx size={17} ls={-0.01} style={{ flex: 1 }} lines={1}>
                {text}
              </Tx>
              <Tx size={14} c={C.sec}>
                {formatTimeSec(e.ts)}
              </Tx>
            </View>
          ))}
          </Stagger>
        </ScrollView>
      </View>
      <View style={{ position: 'absolute', left: 20, right: 20, bottom }}>
        <Secondary title={consent ? `Проверить подпись записи ${consentNo}` : 'Проверить подпись'} h={56} onPress={check} />
      </View>
    </Screen>
  );
}
