/**
 * Банк · Документ (итоговый макет Doc): тёмная шапка — «Платёж № …», метка «помощник» (документ создал помощник),
 * получатель, сумма, полоса этапов «Собран · Подписан · Принят · Исполнен», подпись статуса;
 * белая карточка — счёт получателя, назначение, со счёта, дата; «Спросить помощника», «Повторить платёж».
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { STATUS, formatAccountTail, formatDate, formatIbanGrouped, formatMoneyParts, type DocView } from '@app/shared';
import { Gl, Ico, P, Skel, Stagger, Tap, Tx, useFrame } from '../../src/dk/kit';
import { DarkButton, L, Lc, LightScreen, Tag, TealBar } from '../../src/dk/light';
import { Progress4 } from '../../src/dk/viz';
import { api } from '../../src/net/gateway';
import { useSession } from '../../src/state/session';
import { useAskFin } from '../../src/dk/assistant';

export default function Doc() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { session, chat } = useSession();
  const askFin = useAskFin();
  const { dy, bottom } = useFrame();
  const [doc, setDoc] = useState<(DocView & { createdByAgent?: boolean }) | null>(null);
  const live = chat.docs[Number(id)];
  useEffect(() => {
    if (session)
      api
        .document(session.sessionId, Number(id))
        .then((d) => setDoc(d as unknown as DocView & { createdByAgent?: boolean }))
        .catch(() => undefined);
  }, [session, id, live?.statusId]);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/bank/docs'));
  const statusId = live?.statusId ?? doc?.statusId;
  const done = statusId === STATUS.EXECUTED.id ? 4 : statusId === STATUS.ACCEPTED.id || statusId === STATUS.REJECTED.id ? 3 : statusId === STATUS.READY.id ? 2 : 1;
  const caption =
    statusId === STATUS.ACCEPTED.id
      ? 'Принят банком. Это ещё не исполнение'
      : statusId === STATUS.EXECUTED.id
        ? 'Исполнен банком'
        : statusId === STATUS.REJECTED.id
          ? `Отклонён банком${doc?.businessDescription ? `: ${doc.businessDescription}` : ''}`
          : (live?.statusName ?? doc?.statusName ?? '');
  const ask = () => {
    if (!doc) return;
    // структурная нагрузка, а не текст: название получателя из банка не уходит в разбор моделью (INV-5)
    askFin(doc.number ? `Что с платежом № ${doc.number}?` : 'Что с этим платежом?', { source: 'quick_action', payload: { intent: 'DOC_STATUS', docId: doc.id } });
  };
  const repeat = () => {
    if (!doc) return;
    askFin('Повторить этот платёж', { source: 'quick_action', payload: { intent: 'PAY_REPEAT', docId: doc.id, cpKey: doc.payeeUnp } });
  };
  const p = doc ? formatMoneyParts(doc.amountKopecks) : null;
  return (
    <LightScreen hero={338}>
      <View style={{ position: 'absolute', left: 20, right: 20, top: 56 + dy, height: 44, flexDirection: 'row', alignItems: 'center', gap: 12, zIndex: 5 }}>
        <Tap onPress={back} label="Назад" scale={0.92}>
          <Gl r={22} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Ico d={P.back} size={21} c="#fff" />
          </Gl>
        </Tap>
        <Tx size={15} w={500} c="#fff" style={{ flex: 1 }} lines={1}>
          {doc ? `Платёж${doc.number ? ` № ${doc.number}` : ''}` : 'Платёж'}
        </Tx>
        {doc?.createdByAgent ? <Tag text="помощник" kind="accent" /> : null}
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingTop: 118 + dy, paddingHorizontal: 20, paddingBottom: 170 + bottom }} showsVerticalScrollIndicator={false}>
        {doc && p ? (
          <Stagger>
            <View>
              <Tx size={14} c="rgba(255,255,255,.66)" lines={1}>
                {doc.payeeName}
              </Tx>
              <View style={{ marginTop: 4, flexDirection: 'row', alignItems: 'baseline', marginLeft: -2 }}>
                <Tx size={52} w={600} ls={-0.035} lh={1.06} c="#fff">
                  {p.sign}
                  {p.whole}
                  <Tx size={52} w={600} ls={-0.035} lh={1.06} c="rgba(255,255,255,.42)">
                    {p.frac}
                  </Tx>
                </Tx>
                <Tx size={15} w={500} c="rgba(255,255,255,.66)" style={{ marginLeft: 8 }}>
                  BYN
                </Tx>
              </View>
            </View>
            <View style={{ marginTop: 26 }}>
              <Progress4 labels={['Собран', 'Подписан', statusId === STATUS.REJECTED.id ? 'Отклонён' : 'Принят', 'Исполнен']} done={done} />
              <Tx size={14} c="rgba(255,255,255,.66)" center style={{ marginTop: 14 }}>
                {caption}
              </Tx>
            </View>
            <Lc style={{ marginTop: 58, paddingVertical: 4, paddingHorizontal: 18 }}>
              <View style={{ paddingTop: 11, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: L.line }}>
                <Tx size={14} c={L.sec}>
                  Счёт получателя
                </Tx>
                <Tx size={16} w={500} lh={1.3} c={L.text} style={{ marginTop: 3 }} selectable>
                  {formatIbanGrouped(doc.payeeAccount)}
                </Tx>
              </View>
              <View style={{ paddingTop: 11, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: L.line }}>
                <Tx size={14} c={L.sec}>
                  Назначение
                </Tx>
                <Tx size={16} w={500} lh={1.3} c={L.text} style={{ marginTop: 3 }}>
                  {doc.purpose}
                </Tx>
              </View>
              <Row k="Со счёта" v={formatAccountTail(doc.payerAccount)} />
              <Row k="Дата" v={formatDate(doc.date)} last />
            </Lc>
          </Stagger>
        ) : (
          <View style={{ gap: 14 }}>
            <Skel w={160} h={16} r={8} />
            <Skel w={250} h={52} />
            <Skel w="100%" h={60} />
          </View>
        )}
      </ScrollView>
      <View style={{ position: 'absolute', left: 20, right: 20, bottom, gap: 10 }}>
        <TealBar title="Спросить помощника" h={60} onPress={ask} />
        <DarkButton title="Повторить платёж" onPress={repeat} />
      </View>
    </LightScreen>
  );
}

function Row({ k, v, last }: { k: string; v: string; last?: boolean }) {
  return (
    <View style={{ height: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16, borderBottomWidth: last ? 0 : 1, borderBottomColor: L.line }}>
      <Tx size={15} c={L.sec}>
        {k}
      </Tx>
      <Tx size={16} w={500} c={L.text}>
        {v}
      </Tx>
    </View>
  );
}
