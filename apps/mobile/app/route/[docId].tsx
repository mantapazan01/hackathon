/**
 * Помощник · Путь платежа (макет Route) и Состояние · Отклонён банком (макет Rejected).
 * Этапы — блок status_tracker из ленты (tz/04 S-08), обновления статуса — document.updated; без блока — из документа банка.
 * «Принят банком» — это ещё не исполнение (TXT-SIGNED); отклонён — деньги не списаны (TXT-REJECTED).
 * Лист: «Почему?» (паспорт решения), «Проверить подпись» (журнал), «Хватит ли денег?», поле «Спросите о платеже».
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { STATUS, TXT, formatMoney, formatTimeSec, type BlockOf, type DocView } from '@app/shared';
import { openChat, textLines } from '../../src/dk/assistant';
import { C, Chips, Composer, Header, Kv, Screen, Sheet, Stagger, Tx, useFrame } from '../../src/dk/kit';
import { Rail, type RailStage } from '../../src/dk/viz';
import { api } from '../../src/net/gateway';
import { useSession } from '../../src/state/session';
import { toast } from '../../src/ui/toast';

export default function Route() {
  const { docId: raw } = useLocalSearchParams<{ docId: string }>();
  const docId = Number(raw);
  const { session, chat, send } = useSession();
  const { dy } = useFrame();
  const [doc, setDoc] = useState<DocView | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const live = chat.docs[docId];

  useEffect(() => {
    if (!session) return;
    api
      .document(session.sessionId, docId)
      .then((d) => setDoc(d as unknown as DocView))
      .catch(() => undefined);
    api
      .home(session.sessionId)
      .then((h) => setTotal(h.totalKopecks))
      .catch(() => undefined);
  }, [session, docId, live?.statusId]);

  // последний блок «путь платежа» этого документа и ход, в котором он пришёл
  const found = useMemo(() => {
    for (const t of [...chat.turns].reverse())
      for (const m of [...t.messages].reverse())
        for (const b of m.blocks) if (b.type === 'status_tracker' && b.docId === docId) return { block: b as BlockOf<'status_tracker'>, turnId: t.turnId };
    return null;
  }, [chat.turns, docId]);

  const statusId = live?.statusId ?? doc?.statusId ?? STATUS.ACCEPTED.id;
  const rejected = statusId === STATUS.REJECTED.id || !!found?.block.stages.some((s) => s.state === 'rejected');
  const executed = statusId === STATUS.EXECUTED.id;
  const stages: RailStage[] = found
    ? found.block.stages.map((s) => ({
        title: s.key === 'prepared' ? 'Черновик собран' : s.key === 'executed' && s.state !== 'done' ? 'Исполнение' : s.key === 'rejected' ? 'Отклонён' : s.title,
        time: s.time,
        state: s.key === 'executed' && executed ? 'done' : s.state === 'current' ? 'done' : s.state,
        note: s.note,
      }))
    : [
        { title: 'Черновик собран', time: null, state: 'done' },
        { title: 'Подписан вами', time: null, state: 'done' },
        { title: 'Принят банком', time: doc?.dateReceived ? formatTimeSec(doc.dateReceived) : null, state: 'done' },
        rejected ? { title: 'Отклонён', time: null, state: 'rejected' } : { title: executed ? 'Исполнен' : 'Исполнение', time: executed && doc?.dateExecution ? formatTimeSec(doc.dateExecution) : null, state: executed ? 'done' : 'future' },
      ];
  const reason = found?.block.stages.find((s) => s.state === 'rejected')?.note ?? doc?.businessDescription ?? null;
  const number = found?.block.docNumber ?? live?.docNumber ?? doc?.number ?? null;
  // исполнен — строка TXT-EXECUTED из ленты, как её прислал шлюз
  const execLine = executed ? ([...chat.turns].reverse().flatMap((t) => textLines(t)).find((l) => /исполнен банком/.test(l) && (!number || l.includes(number))) ?? null) : null;
  const title = rejected ? 'Отклонён банком' : executed ? 'Исполнен' : 'Принят банком';
  // подзаголовок — слова каталога: «Принят банком — это ещё не исполнение: …» / «… Отклонён — деньги не списаны»
  const sub = rejected
    ? `Деньги не списаны.${reason ? ` Причина: ${reason.replace(/\.$/, '')}` : ''}`
    : executed
      ? (execLine ?? '')
      : cap(TXT['TXT-SIGNED'].split('Принят банком — ')[1]?.split('. ')[0] ?? 'Это ещё не исполнение');
  const back = () => (router.canGoBack() ? router.back() : router.replace('/bank'));
  const why = () => (found ? router.push({ pathname: '/passport/[turnId]', params: { turnId: found.turnId } }) : toast('Паспорт решения появится после ответа помощника'));

  return (
    <Screen>
      <Header title={`Платёж${number ? ` № ${number}` : ''}`} onBack={back} />
      <Stagger style={{ position: 'absolute', left: 20, right: 20, top: 118 + dy }}>
        {doc ? (
          <Tx size={14} c={C.sec} lines={1}>
            {doc.payeeName} · {formatMoney(doc.amountKopecks)}
          </Tx>
        ) : (
          <View style={{ height: 17 }} />
        )}
        <Tx size={48} w={500} ls={-0.045} lh={1.04} style={{ marginTop: 6, marginLeft: -2 }}>
          {rejected ? 'Отклонён\nбанком' : title}
        </Tx>
        <Tx size={17} lh={1.32} c={C.sec} style={{ marginTop: 12 }}>
          {sub}
        </Tx>
        <View style={{ height: 20 }} />
        <Rail stages={stages} />
        <View style={{ height: 10 }} />
        <View style={{ borderTopWidth: 1, borderTopColor: C.line }}>
          <Kv k={rejected ? 'На счетах, без изменений' : 'На счетах осталось'} v={total !== null ? formatMoney(total, { currency: false }) : '…'} last />
        </View>
      </Stagger>
      <Sheet top={636}>
        <Chips
          style={{ marginTop: 14 }}
          items={[
            { label: 'Почему?', onPress: why },
            rejected
              ? { label: 'Исправить и отправить заново', onPress: () => (void send('Исправить и отправить заново'), openChat()) }
              : { label: 'Проверить подпись', onPress: () => router.push('/journal') },
            { label: 'Хватит ли денег?', onPress: () => void send('Хватит ли денег до конца месяца?') },
          ]}
        />
        <View style={{ flex: 1 }} />
        <Composer placeholder="Спросите о платеже" onSend={(t) => (void send(t), openChat())} onVoice={() => toast('Голосовой ввод — в очереди после основы. Пока — микрофон на клавиатуре')} onAttach={() => toast()} />
      </Sheet>
    </Screen>
  );
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
