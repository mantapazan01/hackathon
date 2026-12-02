/**
 * Помощник · Сверка (макет команды «Сверка», Q-41): вопрос, «Гамма · счёт № 91 от …», сколько заплачено крупно с Фином,
 * «одним платежом 18 ноября · № …», предупреждение о счёте. Если сумму основания назвали — пузырь с ответом и лист
 * «Осталось доплатить» с полосой «оплачено / счёт — с ваших слов» и «Подготовить доплату» (обычный платёж с подписью).
 * Числа — только факты блока reconcile; полоса — пропорция тех же чисел.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { CHIP, segmentsToText } from '@app/shared';
import { blockOf, isWhy, openChat } from '../../src/dk/assistant';
import { Bubble, C, Chips, Composer, Gl, Header, Ico, Primary, Screen, Sheet, Stagger, Tx, useFrame } from '../../src/dk/kit';
import { Fin } from '../../src/dk/fin';
import { allBlocks, allChips } from '../../src/state/chat';
import { useSession } from '../../src/state/session';
import { ICONS } from '../../src/theme/icons';
import { toast } from '../../src/ui/toast';

export default function Reconcile() {
  const { turnId } = useLocalSearchParams<{ turnId: string }>();
  const { chat, send } = useSession();
  const { dy } = useFrame();
  const turn = chat.turns.find((t) => t.turnId === turnId) ?? null;
  const rb = blockOf(turn, 'reconcile');
  const back = () => (router.canGoBack() ? router.back() : router.replace('/bank'));
  const passport = () => router.push({ pathname: '/passport/[turnId]', params: { turnId } });
  if (!turn || !rb) return <Screen />;
  const chips = allChips(turn);
  const topUp = chips.find((c) => c.label === CHIP.topUp);
  const followUp = rb.asked && turn.userText && rb.asked !== turn.userText ? turn.userText : null;
  const first = rb.payments[0];
  const lastPay = rb.payments[rb.payments.length - 1];
  const how = rb.payments.length === 1 && first ? `одним платежом ${first.date.display}${first.number ? ` · № ${first.number}` : ''}` : lastPay ? `платежей: ${rb.payments.length}, последний ${lastPay.date.display}` : '';
  const [pw, pf] = (rb.paid?.display ?? '').replace(/\s?BYN$/, '').split(',');
  const textLinesAll = allBlocks(turn).flatMap((b) => (b.type === 'text' ? b.lines : []));
  const hint = textLinesAll.find((l) => l.label === 'reference');
  return (
    <Screen>
      <Header title="Сверка" onBack={back} />
      <Stagger style={{ position: 'absolute', left: 20, right: 20, top: 114 + dy }}>
        {rb.asked ? <Bubble text={rb.asked} /> : null}
        <View style={{ height: 22 }} />
        <Tx size={14} c={C.sec} lines={1}>
          {rb.payee ? `${rb.payee} · ` : ''}
          {rb.basis}
        </Tx>
        {rb.paid ? (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
              <Tx size={50} w={500} ls={-0.05} lh={1.04} style={{ flex: 1 }} lines={1}>
                {pw}
                {pf ? (
                  <Tx size={50} w={500} ls={-0.05} c={C.ter}>
                    ,{pf}
                  </Tx>
                ) : null}
              </Tx>
              <Fin size={50} mood={rb.warnings.length ? 'think' : rb.state === 'paid_full' ? 'happy' : 'idle'} float />
            </View>
            <Tx size={15} c={C.sec} style={{ marginTop: 6 }}>
              {how}
            </Tx>
          </>
        ) : (
          <Tx size={17} lh={1.35} style={{ marginTop: 10 }}>
            {textLinesAll[0] ? segmentsToText(textLinesAll[0].segments) : ''}
          </Tx>
        )}
        {rb.warnings.map((w, i) => (
          <Gl key={i} r={20} shadow={false} style={{ marginTop: 14, padding: 14, flexDirection: 'row', gap: 12 }}>
            <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' }}>
              <Ico d={ICONS.warn} size={15} c={C.ink} sw={2.2} />
            </View>
            <Tx size={15} lh={1.36} style={{ flex: 1 }}>
              {segmentsToText(w.segments)}
            </Tx>
          </Gl>
        ))}
        {followUp ? (
          <View style={{ marginTop: 16 }}>
            <Bubble text={followUp} />
          </View>
        ) : null}
      </Stagger>

      {rb.remaining && rb.total && rb.paid ? (
        <Sheet top={540}>
          <Tx size={14} c={C.sec} style={{ marginTop: 14 }}>
            Осталось доплатить, BYN
          </Tx>
          <BigMoney display={rb.remaining.display} />
          <Progress paid={rb.paid.display} total={rb.total.display} />
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 }}>
            <Tx size={13} c={C.sec}>
              оплачено {rb.paid.display.replace(/\s?BYN$/, '')}
            </Tx>
            <Tx size={13} c={C.sec}>
              счёт {rb.total.display.replace(/\s?BYN$/, '')} — с ваших слов
            </Tx>
          </View>
          <View style={{ flex: 1 }} />
          {topUp ? <Primary title="Подготовить доплату" onPress={() => void send(topUp.label, { source: 'chip', payload: topUp.payload })} /> : null}
          {rb.topUpPurpose ? (
            <Tx size={12} lh={1.35} c={C.ter} style={{ textAlign: 'center', marginTop: 10 }}>
              Назначение: «{rb.topUpPurpose}»
            </Tx>
          ) : null}
        </Sheet>
      ) : (
        <Sheet top={650}>
          <Chips style={{ marginTop: 14 }} items={chips.map((c) => ({ label: c.label, onPress: () => (isWhy(c) ? passport() : void send(c.label, { source: 'chip', payload: c.payload })) }))} />
          {hint ? (
            <Tx size={13} lh={1.35} c={C.ter} style={{ textAlign: 'center', marginTop: 12 }}>
              {segmentsToText(hint.segments)}
            </Tx>
          ) : null}
          <View style={{ flex: 1 }} />
          <Composer onSend={(t) => void send(t)} onVoice={() => toast('Голосовой ввод — в очереди после основы. Пока — микрофон на клавиатуре')} onAttach={() => openChat()} />
        </Sheet>
      )}
    </Screen>
  );
}

function BigMoney({ display }: { display: string }) {
  const [w, f] = display.replace(/\s?BYN$/, '').split(',');
  return (
    <Tx size={46} w={500} ls={-0.05} lh={1.06} style={{ marginTop: 4 }}>
      {w}
      {f ? (
        <Tx size={46} w={500} ls={-0.05} c={C.ter}>
          ,{f}
        </Tx>
      ) : null}
    </Tx>
  );
}

/** Полоса «оплачено из суммы счёта» — пропорция двух фактов. */
function Progress({ paid, total }: { paid: string; total: string }) {
  // пропорция для полосы — из тех же отображаемых фактов (не новое число на экране)
  const num = (s: string) => Number(s.replace(/\s?BYN$/, '').replace(/[\s\u00a0\u202f]/g, '').replace(',', '.'));
  const share = Math.max(0, Math.min(1, num(paid) / Math.max(1, num(total))));
  return (
    <View style={{ marginTop: 14, height: 10, borderRadius: 5, backgroundColor: 'rgba(255,255,255,.12)', overflow: 'hidden' }}>
      <LinearGradient colors={['rgba(255,255,255,.55)', 'rgba(255,255,255,.85)']} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={{ width: `${share * 100}%`, height: 10, borderRadius: 5 }} />
    </View>
  );
}
