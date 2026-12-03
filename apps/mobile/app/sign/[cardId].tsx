/**
 * Помощник · Подпись свайпом (макет Sign) и Состояние · Сбой отправки (макет Failed).
 *
 * Порядок (tz/20 O-3, правило 8; tz/09):
 *  1. замечания карточки отмечаются «Понятно» (R-B3 — прочитал; R-B8 — «это доплата»), пока не отмечены все —
 *     свайп с замком и не срабатывает;
 *  2. свайп → подтверждение устройства (телефон — код-пароль/Face ID через expo-local-authentication;
 *     веб — явное нажатие «Подписать» после свайпа) → confirmAndSign(): пересчёт хэша, подпись ключом устройства, POST …/sign;
 *  3. пока идёт отправка — строка шагов над дорожкой; принят — «Путь платежа»;
 *  4. банк не принял — экран сбоя: шаги с местом обрыва; «Повторить отправку» открывает черновик заново (REOPEN: новая карточка
 *     с прежним createKey — второй документ не появится) и требует нового согласия: проверка, свайп, подтверждение (tz/09, раздел 3).
 * Таймер — срок карточки; истёк — «В банке ничего не создано», «Вернуться к платежу» (черновик открывается заново).
 */
import * as LocalAuthentication from 'expo-local-authentication';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Animated, Platform, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { TXT, formatCountdown, formatDate, formatIbanGrouped, formatMoney, formatTimeSec, plural, type ConfirmationCard } from '@app/shared';
import { backToChat, textLines } from '../../src/dk/assistant';
import { Amount, C, Gl, Header, Ico, Kv, P, Primary, Rise, Screen, Sheet, Stagger, Tap, TextBtn, Tx, WhiteCircle, useFrame } from '../../src/dk/kit';
import { SignSuccess } from '../../src/dk/success';
import { AckRow, Expand } from '../../src/dk/motion';
import { SwipeSign, type SwipePhase } from '../../src/dk/viz';
import { confirmAndSign } from '../../src/confirm/confirmAndSign';
import { api } from '../../src/net/gateway';
import { useSession } from '../../src/state/session';

type Phase = 'idle' | 'confirm' | 'auth' | 'sending' | 'done' | 'failed' | 'declined';
const CHAIN = ['Создаю документ в банке…', 'Заполняю реквизиты…', 'Подписываю…'];

export default function Sign() {
  const { cardId } = useLocalSearchParams<{ cardId: string }>();
  const { session, key, chat, acks, setAck, decline, send, armSign, isSignArmed, disarmSign } = useSession();
  const { dy, bottom } = useFrame();
  const { height: winH } = useWindowDimensions();
  const navigation = useNavigation();
  const [card, setCard] = useState<ConfirmationCard | null>(chat.cards[cardId] ?? null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [step, setStep] = useState(0);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fail, setFail] = useState<{ stage: string; at: string } | null>(null);
  const [signedAt, setSignedAt] = useState<string | null>(null);
  const [docNumber, setDocNumber] = useState<string | null>(null);
  // анимация подтверждения — только сразу после подписи на этом экране; по окончании экран закрывается
  const [celebrate, setCelebrate] = useState(false);
  // экран целиком не тикает раз в секунду (тикает только таймер в шапке): обновляемся, когда срок карточки вышел
  const [, expiredTick] = useState(0);
  const busy = useRef(false);

  useEffect(() => {
    const c = chat.cards[cardId];
    if (c) setCard(c);
    else if (session) api.card(session.sessionId, cardId).then(setCard).catch(() => undefined);
  }, [chat.cards, cardId, session]);
  const expiresAt = (chat.cards[cardId] ?? card)?.expiresAt;
  useEffect(() => {
    if (!expiresAt) return;
    const ms = Date.parse(expiresAt) - Date.now();
    if (ms <= 0) return;
    const t = setTimeout(() => expiredTick((n) => n + 1), Math.min(2147483000, ms + 50));
    return () => clearTimeout(t);
  }, [expiresAt]);
  // шаги отправки над дорожкой, пока ждём ответ банка
  useEffect(() => {
    if (phase !== 'sending') return;
    const t = setInterval(() => setStep((s) => Math.min(CHAIN.length - 1, s + 1)), 450);
    return () => clearInterval(t);
  }, [phase]);

  // после подписи — блок «путь платежа» из ленты (номер документа совпадает)
  const docId = useMemo(() => {
    if (!docNumber) return null;
    for (const t of [...chat.turns].reverse())
      for (const m of t.messages) for (const b of m.blocks) if (b.type === 'status_tracker' && b.docId && (!b.docNumber || b.docNumber === docNumber)) return b.docId;
    return null;
  }, [chat.turns, docNumber]);
  const failText = useMemo(() => {
    if (phase !== 'failed') return null;
    for (const t of [...chat.turns].reverse()) {
      const l = textLines(t).find((x) => x.startsWith('Вы подтвердили платёж'));
      if (l) return l;
    }
    return null;
  }, [chat.turns, phase]);

  if (!card || !session) return <Screen />;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/bank'));
  const acked = acks[card.cardId] ?? [];
  const pending = card.warnings.filter((w) => !acked.includes(w.ruleId));
  const left = Date.parse(card.expiresAt) - Date.now();
  const expired = (card.state === 'open' && left <= 0) || card.state === 'expired';
  // подписать можно только открытую карточку в срок: остальные состояния — «в банке ничего не создано» (подписанная — «принят»)
  const view: Phase = phase === 'idle' && (expired || card.state !== 'open') ? (card.state === 'signed' ? 'done' : 'declined') : phase;
  // лист подписи прижат к низу по высоте экрана, но с запасом над полоской «домой»: жест у самого края iPhone
  // сворачивает приложение и срывает свайп. Все замечания отмечены — лист приподнимается ещё на LIFT, фон гаснет
  const sheetTop = Math.min(660, winH - dy - SHEET_BODY - bottom - HOME_GAP);
  const lifted = pending.length === 0 && view !== 'declined';

  const run = async (confirmed: boolean) => {
    if (busy.current || !key) return;
    // пока шло подтверждение, карточка могла истечь или смениться — тогда не отправляем
    const fresh = chat.cards[card.cardId] ?? card;
    if (fresh.state !== 'open' || Date.parse(fresh.expiresAt) <= Date.now()) {
      disarmSign(card.cardId);
      setPhase('idle');
      return;
    }
    busy.current = true;
    setError(null);
    setStep(0);
    setPhase('sending');
    const t0 = Date.now();
    const res = await confirmAndSign({ sessionId: session.sessionId, card, key, ackWarnings: acked, method: 'button', deviceConfirmed: confirmed });
    // «Отправляю в банк…» держится не меньше ~0,35 с: быстрый ответ не мелькает, но и не тянется
    await new Promise((r) => setTimeout(r, Math.max(0, 350 - (Date.now() - t0))));
    disarmSign(card.cardId);
    busy.current = false;
    if (res.ok) {
      setDocNumber(res.docNumber);
      setSignedAt(formatTimeSec(new Date().toISOString()));
      setPhase('done');
      setCelebrate(true);
    } else if (res.reason === 'failed') {
      setFail({ stage: res.stage ?? 'create', at: formatTimeSec(new Date().toISOString()) });
      setPhase('failed');
    } else {
      setPhase('idle');
      setError(res.message);
    }
  };
  // свайп: взводим подпись, затем подтверждение устройства (телефон) или явное «Подписать» (веб)
  const onSwiped = async () => {
    armSign(card.cardId);
    if (Platform.OS === 'web') return setPhase('confirm');
    setPhase('auth');
    const r = await LocalAuthentication.authenticateAsync({ promptMessage: 'Подписать платёж', cancelLabel: 'Отмена', disableDeviceFallback: false }).catch(() => ({ success: false }));
    if (!r.success || !isSignArmed(card.cardId)) {
      disarmSign(card.cardId);
      setPhase('idle');
      setError('Подтверждение устройства не пройдено. Подпись не поставлена.');
      return;
    }
    void run(true);
  };
  const change = () => {
    const r = card.warnings.find((w) => w.ruleId === 'R-B8') ? 'назначение' : 'реквизиты';
    void send(`Изменить ${r}`, {
      source: 'chip',
      payload:
        r === 'назначение'
          ? { intent: 'PAY_NEW', nlu: { counterparty: card.payee.name, purpose: null }, cpKey: card.payee.unp, amountKopecks: card.amountKopecks }
          : { intent: 'PAY_NEW', nlu: { counterparty: null }, amountKopecks: card.amountKopecks },
    });
    backToChat();
  };
  const notSend = () => {
    void decline(card);
    back();
  };

  // ---------- сбой отправки (макет Failed) ----------
  if (view === 'failed' && fail) {
    const order = ['create', 'patch', 'sign'];
    const at = Math.max(0, order.indexOf(fail.stage));
    const titles = ['Создать документ', 'Заполнить реквизиты', 'Подписать'];
    return (
      <Screen>
        <Header title={`${card.payee.name} · ${formatMoney(card.amountKopecks, { currency: false })}`} onBack={back} />
        <View style={{ position: 'absolute', left: 20, right: 20, top: 118 + dy }}>
          <Tx size={48} w={500} ls={-0.045} lh={1.04} style={{ marginLeft: -2 }}>
            {'Платёж\nне отправлен'}
          </Tx>
          <Tx size={17} lh={1.32} c={C.sec} style={{ marginTop: 12 }}>
            {failText ?? TXT['TXT-SUBMIT-FAILED-CREATE']}
          </Tx>
          <View style={{ marginTop: 18, borderTopWidth: 1, borderTopColor: C.line }}>
            {titles.map((t, i) => (
              <View key={t} style={{ height: 52, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                {i < at ? (
                  <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: C.mint, alignItems: 'center', justifyContent: 'center' }}>
                    <Ico d={P.check} size={14} c={C.ink} sw={2.6} />
                  </View>
                ) : i === at ? (
                  <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: C.coral, alignItems: 'center', justifyContent: 'center' }}>
                    <Ico d={P.close} size={12} c={C.ink} sw={2.6} />
                  </View>
                ) : (
                  <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: 'rgba(255,255,255,.3)' }} />
                )}
                <Tx size={17} w={500} ls={-0.01} c={i > at ? C.sec : C.text} style={{ flex: 1 }}>
                  {t}
                </Tx>
                <Tx size={14} c={i === at ? C.coral : C.sec}>
                  {i < at ? 'готово' : i === at ? 'банк не ответил' : 'не начато'}
                </Tx>
              </View>
            ))}
          </View>
        </View>
        <Sheet top={sheetTop}>
          <Tx size={14} c={C.sec} center style={{ marginTop: 6 }}>
            Повтор безопасен: второй документ не появится
          </Tx>
          <View style={{ marginTop: 12 }}>
            <Primary
              title="Повторить отправку"
              icon={P.retry}
              onPress={() => {
                // новая карточка того же черновика (прежний createKey) — дальше снова проверка, свайп и подтверждение
                void api.reopen(session.sessionId, card.draftId).catch(() => undefined);
                backToChat();
              }}
            />
          </View>
          <View style={{ height: 44, alignItems: 'center', justifyContent: 'center', marginTop: 2 }}>
            <TextBtn title="Не отправлять" size={16} onPress={notSend} />
          </View>
        </Sheet>
      </Screen>
    );
  }

  // ---------- подпись (макет Sign) ----------
  const swipe: SwipePhase =
    view === 'declined' ? 'declined' : view === 'done' ? 'done' : view === 'sending' || view === 'auth' ? 'sending' : view === 'confirm' ? 'confirm' : pending.length ? 'locked' : 'ready';
  const lockText = pending.length === 1 ? 'Отметьте замечание' : `Отметьте ${pending.length === 2 ? 'два' : pending.length} ${plural(pending.length, 'замечание', 'замечания', 'замечаний')}`;
  const meta =
    view === 'sending' || view === 'auth' ? (view === 'auth' ? 'Подтвердите на телефоне…' : CHAIN[step]) : view === 'done' ? `Создан, заполнен и подписан в ${signedAt ?? ''}` : 'До подписи в банке ничего не создано';
  const ttl = card.ttlMs || 300000;

  return (
    <Screen>
      <Header
        title="Подтвердите отправку"
        onBack={back}
        right={
          <SignTimer expiresAt={card.expiresAt} ttl={ttl} />
        }
      />
      <ScrollView style={{ position: 'absolute', left: 0, right: 0, top: 116 + dy, bottom: 0 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: winH - dy - sheetTop + LIFT + 16 }} showsVerticalScrollIndicator={false}>
        <Stagger>
        <Tx size={14} c={C.sec} lines={1}>
          {card.payee.name}
        </Tx>
        <View style={{ marginTop: 6 }}>
          <Amount kopecks={card.amountKopecks} unit />
        </View>
        <Tx size={14} c={C.sec} style={{ marginTop: 12 }} lines={1}>
          {TXT['TXT-DRAFT-READY'].replace(/\.$/, '')}
        </Tx>
        <View style={{ marginTop: 10, borderTopWidth: 1, borderTopColor: C.line }}>
          <View style={{ paddingTop: 11, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: C.line }}>
            <Tx size={14} c={C.sec}>
              Счёт получателя
            </Tx>
            <Tx size={17} w={500} ls={-0.01} lh={1.3} style={{ marginTop: 3 }} selectable>
              {formatIbanGrouped(card.payee.account)}
            </Tx>
            {/* полные реквизиты до свайпа (tz/09, 4): УНП, банк, БИК получателя */}
            <Tx size={13} c={C.sec} lh={1.35} style={{ marginTop: 4 }} selectable>
              УНП {card.payee.unp} · {card.payee.bankName} · БИК {card.payee.bic}
            </Tx>
          </View>
          <View style={{ paddingTop: 11, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: C.line }}>
            <Tx size={14} c={C.sec}>
              Счёт списания · {formatDate(card.docDate)}
            </Tx>
            <Tx size={17} w={500} ls={-0.01} lh={1.3} style={{ marginTop: 3 }} selectable>
              {formatIbanGrouped(card.payerAccount)}
            </Tx>
          </View>
          <View style={{ paddingTop: 11, paddingBottom: 12 }}>
            <Tx size={14} c={C.sec}>
              Назначение
            </Tx>
            <Tx size={17} w={500} ls={-0.01} lh={1.3} style={{ marginTop: 3 }}>
              {card.purpose}
            </Tx>
          </View>
        </View>
        {/* замечания: касание — строка мягко вдавливается, кружок наполняется, галочка прорисовывается */}
        {card.warnings.map((w) => {
          const on = acked.includes(w.ruleId);
          return <AckRow key={w.ruleId} on={on} text={remark(w)} onPress={() => view === 'idle' && setAck(card.cardId, w.ruleId, !on)} />;
        })}
        <Tap onPress={() => setMore((m) => !m)} label="Все реквизиты" scale={0.96} style={{ alignSelf: 'center', marginTop: 4 }}>
          <View style={{ height: 44, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Tx size={16} c={C.sec}>
              {more ? 'Свернуть' : 'Все реквизиты'}
            </Tx>
            <Ico d={more ? ['M7 14l5-5 5 5'] : P.down} size={16} c={C.sec} sw={2} />
          </View>
        </Tap>
        {/* все реквизиты раскрываются плавно по высоте */}
        <Expand open={more}>
            <Gl r={28} style={{ paddingTop: 6, paddingHorizontal: 18, paddingBottom: 8 }} bg={<View style={{ flex: 1, backgroundColor: 'rgba(10,22,17,.94)' }} />}>
              <Kv k="Получатель" v={card.payee.name} />
              <Kv k="УНП" v={card.payee.unp} />
              <Kv k="Банк" v={card.payee.bankName} />
              <Kv k="БИК" v={card.payee.bic} />
              <Kv k="Дата" v={formatDate(card.docDate)} />
              <Kv k="Отпечаток" v={card.fingerprint} last={!card.diffFromSample.length} />
              {card.diffFromSample.map((d, i) => (
                <Kv key={d.field} k={d.field.charAt(0).toUpperCase() + d.field.slice(1)} v={`было ${d.from}`} last={i === card.diffFromSample.length - 1} />
              ))}
              <Tap onPress={() => setMore(false)} label="Свернуть" scale={0.97}>
                <View style={{ height: 48, alignItems: 'center', justifyContent: 'center' }}>
                  <Tx size={16} w={500}>
                    Свернуть
                  </Tx>
                </View>
              </Tap>
            </Gl>
        </Expand>
        {error ? (
          <Tx size={14} c={C.coral} center style={{ marginTop: 10 }}>
            {error}
          </Tx>
        ) : null}
        </Stagger>
      </ScrollView>

      <SignDock lifted={lifted}>
      <Sheet top={sheetTop} style={{ bottom: -LIFT }}>
        <Tx size={14} c={view === 'idle' || view === 'declined' ? C.sec : C.text} center style={{ height: 18 }} lines={1}>
          {meta}
        </Tx>
        <View style={{ marginTop: 12 }}>
          <SwipeSign
            phase={swipe}
            lockedLabel={lockText}
            onComplete={() => void onSwiped()}
            onLockedPress={() => setError(TXT['TXT-ACK-WARNINGS-FIRST'])}
          />
        </View>
        <Rise key={view} dy={4} ms={300} soft style={{ height: 44, marginTop: 2, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
          {view === 'idle' ? (
            <>
              <TextBtn title="Не отправлять" size={16} onPress={notSend} />
              <View style={{ width: 24 }} />
              <TextBtn title="Изменить" size={16} onPress={change} />
            </>
          ) : view === 'confirm' ? (
            <Tap onPress={() => (isSignArmed(card.cardId) ? void run(true) : setPhase('idle'))} label="Подписать" scale={0.95}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Tx size={16} w={500}>
                  Подписать (демо-подпись в браузере)
                </Tx>
                <WhiteCircle size={34}>
                  <Ico d={P.arrow} size={18} c={C.ink} sw={2.3} />
                </WhiteCircle>
              </View>
            </Tap>
          ) : view === 'done' ? (
            <Tap onPress={() => (docId ? router.replace({ pathname: '/route/[docId]', params: { docId: String(docId) } }) : backToChat())} label="Путь платежа" scale={0.95}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 20 }}>
                <Tx size={16} w={500}>
                  Путь платежа
                </Tx>
                <Ico d={P.next} size={16} sw={2} />
              </View>
            </Tap>
          ) : view === 'declined' ? (
            <TextBtn
              title="Вернуться к платежу"
              size={16}
              c={C.text}
              onPress={() => {
                void api.reopen(session.sessionId, card.draftId).catch(() => undefined);
                backToChat();
              }}
            />
          ) : null}
        </Rise>
      </Sheet>
      </SignDock>
      {celebrate ? (
        <SignSuccess
          kopecks={card.amountKopecks}
          payee={card.payee.name}
          caption={docNumber ? `Документ № ${docNumber} · ${signedAt ?? ''}` : (signedAt ?? '')}
          onDone={() => {
            // заставка остаётся тёмным фоном, а экран подписи растворяется в чат (не уезжает вбок и не мелькает)
            navigation.setOptions({ animation: 'fade' });
            requestAnimationFrame(() => backToChat());
          }}
        />
      ) : null}
    </Screen>
  );
}

const NATIVE = Platform.OS !== 'web';
const LIFT = 44; // на сколько лист подписи приподнимается, когда все замечания отмечены
const SHEET_BODY = 159; // ручка листа, строка состояния, дорожка 68 и строка кнопок
const HOME_GAP = 26; // запас над полоской «домой»

/**
 * Лист подписи и фон под ним: пока есть неотмеченные замечания — лист на месте; все отмечены — лист пружиной
 * приподнимается, фон экрана мягко приглушается (касания проходят сквозь затемнение), лёгкий отклик под пальцем.
 */
function SignDock({ lifted, children }: { lifted: boolean; children: ReactNode }) {
  const v = useRef(new Animated.Value(0)).current;
  const first = useRef(true);
  useEffect(() => {
    const entering = first.current;
    first.current = false;
    // при входе с уже отмеченными замечаниями — подъём после выезда листа
    Animated.spring(v, { toValue: lifted ? 1 : 0, delay: entering && lifted ? 420 : 0, damping: 20, stiffness: 140, mass: 1, useNativeDriver: NATIVE }).start();
    if (!entering && lifted && NATIVE) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft).catch(() => undefined);
  }, [lifted, v]);
  return (
    <>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#020807', opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0, 0.42], extrapolate: 'clamp' }) }]} />
      <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [0, -LIFT] }) }] }]}>
        {children}
      </Animated.View>
    </>
  );
}

/** Короткая строка замечания для «Понятно» (макет): из текста правила — счёт из справочника / счёт уже оплачен. */
function remark(w: ConfirmationCard['warnings'][number]): string {
  const t = w.text.replace(/\u00a0/g, ' ');
  if (w.ruleId === 'R-B3') {
    const owner = /записан за (.+?)\./.exec(t)?.[1];
    if (owner) return `Счёт из справочника. Прошлые платежи шли на счёт ${owner}`;
  }
  if (w.ruleId === 'R-B8') {
    const m = /^По (сч[её]ту|договору) № (\S+).*?от (\d{2})\.(\d{2})\.\d{4} на /.exec(t);
    if (m) return `${/^сч/.test(m[1]) ? 'Счёт' : 'Договор'} № ${m[2]} уже оплачен ${m[3]}.${m[4]}. ${w.choices?.[0]?.replace(/\s*—.*$/, '') ?? 'Это доплата'}`;
  }
  return w.title;
}

/** Кольцо срока карточки в пилюле таймера. */
function Ring({ part }: { part: number }) {
  const r = 6.5;
  const len = 2 * Math.PI * r;
  return (
    <View style={{ width: 16, height: 16 }}>
    <Svg width={16} height={16} viewBox="0 0 16 16">
      <Circle cx={8} cy={8} r={r} stroke="rgba(255,255,255,.2)" strokeWidth={2} fill="none" />
      <Circle cx={8} cy={8} r={r} stroke={C.mint} strokeWidth={2} fill="none" strokeDasharray={`${len} ${len}`} strokeDashoffset={len * (1 - part)} strokeLinecap="round" transform="rotate(-90 8 8)" />
    </Svg>
    </View>
  );
}

/** Таймер в шапке: тикает сам по себе раз в секунду — экран подписи из-за него не перерисовывается. */
function SignTimer({ expiresAt, ttl }: { expiresAt: string; ttl: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const left = Date.parse(expiresAt) - now;
  return (
    <Gl r={17} shadow={false} style={{ height: 34, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Ring part={Math.max(0, left) / ttl} />
      <Tx size={14} w={500} c={left < 60000 ? C.amber : C.text}>
        {formatCountdown(Math.max(0, left))}
      </Tx>
    </Gl>
  );
}
