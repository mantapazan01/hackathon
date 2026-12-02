/**
 * Помощник · Проверка (макет Review): черновик и ход проверки.
 * Вопрос — пузырь, получатель, сумма; «Проверяю · n из N» → «Проверено · K замечаний» и полоса из N штрихов
 * (N — пункты проверки карточки, tz/09); лист: счёт получателя, назначение, счёт списания, остаток.
 * Пока идёт показ проверки — «Остановить» (отказ, в банке ничего не создаётся); после — «К подписи».
 * Подписать здесь нельзя: подпись — на экране «Подпись» после свайпа и подтверждения устройства (O-3, INV-2).
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { formatAccountTail, formatIbanGrouped, plural, type ConfirmationCard } from '@app/shared';
import { Amount, Bubble, C, Header, Kv, Primary, Rise, Screen, Secondary, Sheet, Stagger, TextBtn, Tx, useFrame } from '../../src/dk/kit';
import { cardStateText } from '../../src/confirm/cardState';
import { api } from '../../src/net/gateway';
import { lastUserTurn } from '../../src/state/chat';
import { useSession } from '../../src/state/session';

export function ibanTail(acc: string): string {
  return `…${formatIbanGrouped(acc).split('\u00a0').slice(-2).join('\u00a0')}`;
}

export default function Review() {
  const { cardId } = useLocalSearchParams<{ cardId: string }>();
  const { session, chat, decline } = useSession();
  const { dy } = useFrame();
  const [card, setCard] = useState<ConfirmationCard | null>(chat.cards[cardId] ?? null);
  useEffect(() => {
    const c = chat.cards[cardId];
    if (c) setCard(c);
    else if (session) api.card(session.sessionId, cardId).then(setCard).catch(() => undefined);
  }, [chat.cards, cardId, session]);

  const total = card?.checklist.length || 13;
  // проверка уже прошла на шлюзе; свежую карточку показываем «проверяемой» ~1,5 с, как в макете
  const freshCard = useRef(card ? Date.now() - (Date.parse(card.expiresAt) - card.ttlMs) < 8000 : false).current;
  const [count, setCount] = useState(freshCard ? Math.max(1, total - 4) : total);
  useEffect(() => {
    if (count >= total) return;
    const t = setTimeout(() => setCount((n) => Math.min(total, n + 1)), 380);
    return () => clearTimeout(t);
  }, [count, total]);

  const turn = useMemo(() => chat.turns.find((t) => t.cardId === cardId) ?? null, [chat.turns, cardId]);
  const ask = turn?.userText ?? lastUserTurn(chat)?.userText ?? null;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/bank'));
  if (!card) return <Screen />;

  const now = Date.now();
  const state = card.state === 'open' && Date.parse(card.expiresAt) <= now ? 'expired' : card.state;
  const done = count >= total;
  const warns = card.warnings.length;

  return (
    <Screen>
      <Header title="Новый платёж" onBack={back} />
      <Stagger style={{ position: 'absolute', left: 20, right: 20, top: 114 + dy }}>
        {ask ? <Bubble text={ask} /> : null}
        <View style={{ height: 22 }} />
        <Tx size={14} c={C.sec} lines={1}>
          {card.payee.name}
        </Tx>
        <View style={{ marginTop: 6 }}>
          <Amount kopecks={card.amountKopecks} unit />
        </View>
        <Tx size={17} w={500} c={C.mint} style={{ marginTop: 14 }}>
          {done ? 'Проверено' : 'Проверяю'}
          {!done ? (
            <Tx size={17} c={C.sec}>
              {' '}
              · {count} из {total}
            </Tx>
          ) : warns ? (
            <Tx size={17} w={500} c={C.text}>
              {' '}
              · {warns} {plural(warns, 'замечание', 'замечания', 'замечаний')}
            </Tx>
          ) : null}
        </Tx>
        <View accessible accessibilityLabel="Ход проверки" style={{ marginTop: 14, flexDirection: 'row', gap: 4 }}>
          {Array.from({ length: total }, (_, i) => (
            <View key={i} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: i < count ? C.text : 'rgba(255,255,255,.16)' }} />
          ))}
        </View>
      </Stagger>

      <Sheet top={452}>
        <View style={{ marginTop: 8 }}>
          <Kv k="Счёт получателя" v={ibanTail(card.payee.account)} />
          <Kv k="Назначение" v={card.purpose} />
          <Kv k="Списать со счёта" v={formatAccountTail(card.payerAccount)} />
          <Kv k="Останется" v={card.payerBalanceAfter ? card.payerBalanceAfter.replace(/\s?BYN$/, '') : '—'} last />
        </View>
        <View style={{ flex: 1 }} />
        {state !== 'open' ? (
          <View style={{ alignItems: 'center', gap: 14, paddingBottom: 8 }}>
            <Tx size={15} c={C.sec} center>
              {cardStateText(state)}
            </Tx>
            <TextBtn title="Вернуться" onPress={back} c={C.text} />
          </View>
        ) : done ? (
          <Rise>
            <Primary title="К подписи" onPress={() => router.push({ pathname: '/sign/[cardId]', params: { cardId: card.cardId } })} />
          </Rise>
        ) : (
          <Secondary
            title="Остановить"
            onPress={() => {
              void decline(card);
              back();
            }}
          />
        )}
      </Sheet>
    </Screen>
  );
}
