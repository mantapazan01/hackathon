/**
 * Платёж «сам»: поля как в платёжном поручении внутри РБ — счёт списания, получатель из справочника
 * контрагентов, сумма, назначение. Форма ничего не создаёт в банке сама: «Проверить» отдаёт поля Фину
 * структурной нагрузкой (PAY_NEW + cpKey / amountKopecks / purpose / accountHint, без модели), и дальше путь
 * тот же, что у фразы: черновик, 13 проверок, экран «Проверка», свайп и подтверждение устройства (O-3, INV-2).
 * Если Фин не собрал черновик (например, счёт получателя не прошёл проверку) — его ответ виден под формой.
 */
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, KeyboardAvoidingView, Platform, ScrollView, TextInput, View } from 'react-native';
import { formatAccountTail, formatCpAccountTail, formatMoney, parseAmount, type ShellHome } from '@app/shared';
import { Ico, P, Skel, Stagger, Tap, Tx, useFrame } from '../src/dk/kit';
import { Avatar, L, Lc, LightScreen, TealHero } from '../src/dk/light';
import { Fin } from '../src/dk/fin';
import { openChat, textLines } from '../src/dk/assistant';
import { api } from '../src/net/gateway';
import { useSession } from '../src/state/session';

const NATIVE = Platform.OS !== 'web';
type Cp = Awaited<ReturnType<typeof api.counterparties>>[number];

export default function PayForm() {
  const { session, chat, send, setThread } = useSession();
  const { bottom } = useFrame();
  const [home, setHome] = useState<ShellHome | null>(null);
  const [cps, setCps] = useState<Cp[] | null>(null);
  const [acc, setAcc] = useState<string | null>(null);
  const [cp, setCp] = useState<Cp | null>(null);
  const [amountText, setAmountText] = useState('');
  const [purpose, setPurpose] = useState('');
  const [turnId, setTurnId] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!session) return;
    api
      .home(session.sessionId)
      .then((h) => {
        setHome(h);
        setAcc((a) => a ?? h.accounts[0]?.accountNumber ?? null);
      })
      .catch(() => undefined);
    api
      .counterparties(session.sessionId)
      .then(setCps)
      .catch(() => setCps([]));
  }, [session]);

  // сумма — тем же разбором, что фраза («1 250,50», «1250.5», «2 тыс»): ровно одна, больше нуля
  const amount = useMemo(() => {
    const t = amountText.trim();
    if (!t) return null;
    const r = parseAmount(t);
    return r.kind === 'one' && !r.negative && r.kopecks > 0 ? r.kopecks : 'bad';
  }, [amountText]);
  const ready = !!cp && typeof amount === 'number' && purpose.trim().length > 0 && !sending;

  const turn = turnId ? chat.turns.find((t) => t.turnId === turnId) ?? null : null;
  const thinking = sending || (!!turn && turn.status === 'running');
  // ответ без черновика — показать под формой; с черновиком «Проверка» откроется сама (useAssistantAutoNav)
  const answer = turn && turn.status !== 'running' && !turn.cardId ? textLines(turn) : null;

  const submit = async () => {
    if (!ready || !cp || typeof amount !== 'number') return;
    setSending(true);
    setTurnId(null);
    const text = `Платёж ${cp.name} · ${formatMoney(amount)}`;
    setThread('pending');
    const id = await send(text, {
      source: 'quick_action',
      payload: { intent: 'PAY_NEW', nlu: { counterparty: cp.name }, cpKey: cp.unp, amountKopecks: amount, purpose: purpose.trim(), ...(acc ? { accountHint: acc.slice(-4) } : null) },
    });
    setThread(id);
    setTurnId(id);
    setSending(false);
  };

  const back = () => (router.canGoBack() ? router.back() : router.replace('/bank'));

  return (
    <LightScreen>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: bottom + 40 }} showsVerticalScrollIndicator={false}>
          <TealHero>
            <Tap onPress={back} label="Закрыть" scale={0.9} style={{ alignSelf: 'flex-start' }}>
              <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,.12)', alignItems: 'center', justifyContent: 'center' }}>
                <Ico d={P.close} size={20} c="#fff" sw={2} />
              </View>
            </Tap>
            <Stagger>
              <Tx size={32} w={600} ls={-0.035} lh={1.08} c="#fff" style={{ marginTop: 18 }}>
                {'Платёж\nвнутри РБ'}
              </Tx>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14 }}>
                <Fin size={28} mood={thinking ? 'think' : 'idle'} />
                <Tx size={14} lh={1.3} c="rgba(255,255,255,.72)" style={{ flex: 1 }}>
                  Заполните сами — Фин проверит перед подписью
                </Tx>
              </View>
            </Stagger>
          </TealHero>

          <Stagger base={140} style={{ paddingHorizontal: 20 }}>
            <Label text="Списать со счёта" />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ overflow: 'visible' }}>
              {home
                ? home.accounts.map((a) => {
                    const on = acc === a.accountNumber;
                    return (
                      <Tap key={a.accountNumber} onPress={() => setAcc(a.accountNumber)} label={`Счёт ${formatAccountTail(a.accountNumber)}`} scale={0.96}>
                        <View style={{ height: 58, paddingHorizontal: 16, borderRadius: 20, justifyContent: 'center', backgroundColor: on ? L.dark : 'rgba(255,255,255,.8)', borderWidth: 1, borderColor: on ? L.dark : 'rgba(255,255,255,.95)' }}>
                          <Tx size={15} w={600} c={on ? '#fff' : L.text}>
                            {formatAccountTail(a.accountNumber)}
                          </Tx>
                          <Tx size={12} c={on ? 'rgba(255,255,255,.66)' : L.sec} style={{ marginTop: 2 }}>
                            {a.balance ?? '—'}
                          </Tx>
                        </View>
                      </Tap>
                    );
                  })
                : [0, 1].map((i) => <Skel key={i} w={140} h={58} r={20} />)}
            </ScrollView>

            <Label text="Получатель" />
            <Lc style={{ paddingHorizontal: 14 }}>
              {cps === null
                ? [0, 1, 2].map((i) => <Skel key={i} w="100%" h={44} style={{ marginVertical: 10 }} />)
                : cps.map((c, i) => <CpRow key={c.counterpartyId} c={c} on={cp?.counterpartyId === c.counterpartyId} first={!i} onPress={() => setCp(c)} />)}
            </Lc>

            <Label text="Сумма" />
            <Lc style={{ paddingHorizontal: 18, height: 74, flexDirection: 'row', alignItems: 'center' }}>
              <TextInput
                allowFontScaling={false}
                value={amountText}
                onChangeText={setAmountText}
                placeholder="0,00"
                placeholderTextColor={L.cap}
                keyboardType="decimal-pad"
                accessibilityLabel="Сумма"
                style={{ flex: 1, fontFamily: 'GolosText-SemiBold', fontSize: 30, letterSpacing: -0.8, color: L.text, padding: 0, height: 74, outlineStyle: 'none' } as never}
              />
              <Tx size={17} w={500} c={L.sec}>
                BYN
              </Tx>
            </Lc>
            {amount === 'bad' ? (
              <Tx size={13} c="#A1301C" style={{ marginTop: 6, marginLeft: 6 }}>
                Одна сумма больше нуля, например 1 250,50
              </Tx>
            ) : null}

            <Label text="Назначение платежа" />
            <Lc style={{ paddingHorizontal: 18, paddingVertical: 14, minHeight: 92 }}>
              <TextInput
                allowFontScaling={false}
                value={purpose}
                onChangeText={setPurpose}
                placeholder="Например, оплата по счёту № 12 от 20.11.2026"
                placeholderTextColor={L.cap}
                multiline
                maxLength={210}
                accessibilityLabel="Назначение платежа"
                style={{ fontFamily: 'GolosText-Regular', fontSize: 16, lineHeight: 22, color: L.text, padding: 0, minHeight: 64, textAlignVertical: 'top', outlineStyle: 'none' } as never}
              />
            </Lc>

            {answer?.length ? <FinNote lines={answer} onChat={() => openChat()} /> : null}

            <View style={{ height: 22 }} />
            <CheckButton ready={ready} thinking={thinking} onPress={submit} />
            <Tx size={12} lh={1.35} c={L.cap} style={{ textAlign: 'center', marginTop: 10 }}>
              Отправить без вашей подписи нельзя
            </Tx>
          </Stagger>
        </ScrollView>
      </KeyboardAvoidingView>
    </LightScreen>
  );
}

function Label({ text }: { text: string }) {
  return (
    <Tx size={13} w={500} c={L.sec} style={{ marginTop: 22, marginBottom: 8, marginLeft: 6 }}>
      {text}
    </Tx>
  );
}

function CpRow({ c, on, first, onPress }: { c: Cp; on: boolean; first: boolean; onPress: () => void }) {
  const k = useRef(new Animated.Value(on ? 1 : 0)).current;
  useEffect(() => {
    Animated.spring(k, { toValue: on ? 1 : 0, damping: 13, stiffness: 260, useNativeDriver: NATIVE }).start();
  }, [on, k]);
  return (
    <Tap onPress={onPress} label={c.name} scale={0.98}>
      <View style={{ minHeight: 66, flexDirection: 'row', alignItems: 'center', gap: 12, borderTopWidth: first ? 0 : 1, borderTopColor: L.line, paddingVertical: 10 }}>
        <Avatar name={c.name} size={40} />
        <View style={{ flex: 1 }}>
          <Tx size={15} w={600} c={L.text} lines={1}>
            {c.name}
          </Tx>
          <Tx size={12} c={L.sec} lines={1} style={{ marginTop: 2 }}>
            {`УНП ${c.unp} · ${formatCpAccountTail(c.account)}`}
          </Tx>
        </View>
        <View style={{ width: 26, height: 26, borderRadius: 13, borderWidth: 1.5, borderColor: on ? L.tagBg : 'rgba(22,24,26,.18)', alignItems: 'center', justifyContent: 'center' }}>
          <Animated.View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: L.tagBg, alignItems: 'center', justifyContent: 'center', opacity: k, transform: [{ scale: k }] }}>
            <Ico d={P.check} size={14} c={L.tagFg} sw={2.6} />
          </Animated.View>
        </View>
      </View>
    </Tap>
  );
}

/** Кнопка «Проверить с Фином»: пока Фин разбирает — Фин думает, по кнопке бежит блик. */
function CheckButton({ ready, thinking, onPress }: { ready: boolean; thinking: boolean; onPress: () => void }) {
  const shine = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!thinking) return;
    shine.setValue(0);
    const a = Animated.loop(Animated.timing(shine, { toValue: 1, duration: 1100, easing: Easing.inOut(Easing.quad), useNativeDriver: NATIVE }));
    a.start();
    return () => a.stop();
  }, [thinking, shine]);
  return (
    <Tap onPress={onPress} disabled={!ready && !thinking} label="Проверить с Фином" scale={0.97}>
      <View style={{ height: 62, borderRadius: 31, backgroundColor: L.dark, flexDirection: 'row', alignItems: 'center', paddingLeft: 8, paddingRight: 24, gap: 12, overflow: 'hidden' }}>
        {thinking ? (
          <Animated.View
            pointerEvents="none"
            style={{ position: 'absolute', top: 0, bottom: 0, width: 90, backgroundColor: 'rgba(143,242,220,.14)', transform: [{ translateX: shine.interpolate({ inputRange: [0, 1], outputRange: [-100, 400] }) }, { skewX: '-20deg' }] }}
          />
        ) : null}
        <Fin size={46} mood={thinking ? 'think' : 'idle'} still={!thinking} />
        <Tx size={17} w={500} c="#fff" style={{ flex: 1 }}>
          {thinking ? 'Фин проверяет…' : 'Проверить с Фином'}
        </Tx>
        {thinking ? null : <Ico d={P.arrow} size={20} c="#fff" sw={2} />}
      </View>
    </Tap>
  );
}

/** Ответ Фина, если черновик не собрался: слова каталога TXT-* как прислал шлюз, и переход в чат. */
function FinNote({ lines, onChat }: { lines: string[]; onChat: () => void }) {
  return (
    <Lc style={{ marginTop: 22, padding: 16, flexDirection: 'row', gap: 12 }}>
      <Fin size={34} />
      <View style={{ flex: 1 }}>
        {lines.map((l, i) => (
          <Tx key={i} size={15} lh={1.35} c={L.text} style={{ marginTop: i ? 4 : 0 }}>
            {l}
          </Tx>
        ))}
        <Tap onPress={onChat} label="Открыть в чате" scale={0.96} style={{ alignSelf: 'flex-start', marginTop: 10 }}>
          <Tx size={14} w={600} c={L.tagBg}>
            Открыть в чате ›
          </Tx>
        </Tap>
      </View>
    </Lc>
  );
}
