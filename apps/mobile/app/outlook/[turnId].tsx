/**
 * Помощник · Прогноз (макет Outlook): вопрос, вывод крупно (слова TXT-FORECAST), «К … останется около …»,
 * график до конца месяца (тот же расчёт, что в ответе), «На чём основан расчёт» → паспорт решения.
 * Лист: подсказки хода («Почему?» → паспорт) и поле ввода.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { formatDayMonth } from '@app/shared';
import { blockOf, isWhy, openChat } from '../../src/dk/assistant';
import { Bubble, C, Chips, Composer, Header, Row, Screen, Sheet, Stagger, Tx, useFrame } from '../../src/dk/kit';
import { StepChart } from '../../src/dk/viz';
import { allChips } from '../../src/state/chat';
import { useSession } from '../../src/state/session';
import { toast } from '../../src/ui/toast';

export default function Outlook() {
  const { turnId } = useLocalSearchParams<{ turnId: string }>();
  const { chat, send } = useSession();
  const { dy } = useFrame();
  const turn = chat.turns.find((t) => t.turnId === turnId) ?? null;
  const fc = blockOf(turn, 'forecast');
  const back = () => (router.canGoBack() ? router.back() : router.replace('/bank'));
  const passport = () => router.push({ pathname: '/passport/[turnId]', params: { turnId } });
  if (!turn || !fc) return <Screen />;
  const chart = fc.chart;
  const end = chart ? formatDayMonth(chart.monthEnd) : fc.monthEnd;
  const long = fc.verdict.length > 16;
  return (
    <Screen>
      <Header title="Прогноз" onBack={back} />
      {/* блоки идут друг за другом: длинный вопрос или вывод в две строки не наезжают на график */}
      <Stagger style={{ position: 'absolute', left: 20, right: 20, top: 114 + dy }}>
        {turn.userText ? <Bubble text={turn.userText} /> : null}
        <View style={{ height: 20 }} />
        <Tx size={long ? 36 : 48} w={500} ls={-0.045} lh={1.04} c={fc.ok ? C.text : C.coral} style={{ marginTop: 6, marginLeft: -2 }}>
          {fc.verdict}
        </Tx>
        <Tx size={20} lh={1.28} ls={-0.015} c={C.sec} style={{ marginTop: 12 }}>
          К {end} останется около{' '}
          <Tx size={20} w={500} ls={-0.015} lh={1.28}>
            {fc.endBalance.display}
          </Tx>
        </Tx>
        {chart ? (
          <View style={{ marginTop: 8, marginHorizontal: -20 }}>
            <StepChart data={chart} endDate={chart.monthEnd} endValue={chart.endBalance} endLabel={end} height={182} xEnd={366} />
          </View>
        ) : null}
        <View style={{ marginTop: 6, borderTopWidth: 1, borderTopColor: C.line }}>
          <Row text="На чём основан расчёт" onPress={passport} last />
        </View>
      </Stagger>
      <Sheet top={636}>
        <Chips
          style={{ marginTop: 14 }}
          items={allChips(turn).map((c) => ({ label: c.label, onPress: () => (isWhy(c) ? passport() : void send(c.label, { source: 'chip', payload: c.payload })) }))}
        />
        <View style={{ flex: 1 }} />
        <Composer onSend={(t) => (void send(t), openChat())} onVoice={() => toast('Голосовой ввод — в очереди после основы. Пока — микрофон на клавиатуре')} onAttach={() => toast()} />
      </Sheet>
    </Screen>
  );
}
