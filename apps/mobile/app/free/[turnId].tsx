/**
 * Помощник · Свободно сегодня (макет команды «Свободно сегодня», Q-40): вопрос, «Можно потратить сегодня, BYN»
 * крупно с Фином, слова TXT-FREE-*, полоса «траты · подушка · свободно», строки с ярлыками Факт / Допущение / Справочно.
 * Лист: подсказки хода («Изменить подушку» — на устройстве, «Почему?» → паспорт) и строка о втором темпе.
 * Числа — только факты из блока free_today; полоса — пропорции тех же чисел.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { LABEL_TITLE, segmentsToText, type Label } from '@app/shared';
import { blockOf, isWhy, openChat } from '../../src/dk/assistant';
import { Bubble, C, Chips, Composer, Header, Screen, Sheet, Stagger, Tx, useFrame } from '../../src/dk/kit';
import { Fin } from '../../src/dk/fin';
import { allChips } from '../../src/state/chat';
import { useSession } from '../../src/state/session';
import { toast } from '../../src/ui/toast';

const MARK: Record<Label, string> = { fact: '●', assumption: '○', reference: '–', gap: '◌' };

export default function Free() {
  const { turnId } = useLocalSearchParams<{ turnId: string }>();
  const { chat, send } = useSession();
  const { dy } = useFrame();
  const turn = chat.turns.find((t) => t.turnId === turnId) ?? null;
  const fb = blockOf(turn, 'free_today');
  const back = () => (router.canGoBack() ? router.back() : router.replace('/bank'));
  const passport = () => router.push({ pathname: '/passport/[turnId]', params: { turnId } });
  if (!turn || !fb) return <Screen />;
  const [whole, frac] = fb.free.display.replace(/\s?BYN$/, '').split(',');
  const main = fb.lines.filter((l) => l.label !== 'reference' && !/показываю меньшее/.test(segmentsToText(l.segments)));
  const foot = fb.lines.filter((l) => l.label === 'reference' || /показываю меньшее/.test(segmentsToText(l.segments)));
  const total = Math.max(1, fb.bar.spend + fb.bar.cushion + fb.bar.free);
  return (
    <Screen>
      <Header title="Свободно сегодня" onBack={back} />
      <Stagger style={{ position: 'absolute', left: 20, right: 20, top: 114 + dy }}>
        {turn.userText ? <Bubble text={turn.userText} /> : null}
        <View style={{ height: 22 }} />
        <Tx size={14} c={C.sec}>
          {fb.ok ? 'Можно потратить сегодня, BYN' : 'Свободных денег сегодня нет'}
        </Tx>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6 }}>
          <View style={{ flex: 1 }}>
            <Tx size={50} w={500} ls={-0.05} lh={1.04} c={fb.ok ? C.text : C.coral} lines={1}>
              {whole}
              {frac ? (
                <Tx size={50} w={500} ls={-0.05} c={C.ter}>
                  ,{frac}
                </Tx>
              ) : null}
            </Tx>
          </View>
          <Fin size={50} mood={fb.ok ? 'happy' : 'think'} float />
        </View>
        {main.map((l, i) => (
          <Tx key={i} size={16} lh={1.36} c={C.sec} style={{ marginTop: i ? 4 : 10 }}>
            {segmentsToText(l.segments)}
          </Tx>
        ))}

        {/* полоса: траты (серые) · подушка (штрих) · свободно (мята) */}
        <View style={{ marginTop: 22, height: 12, borderRadius: 6, overflow: 'hidden', flexDirection: 'row', gap: 3 }}>
          {fb.bar.spend ? <View style={{ flex: fb.bar.spend / total, backgroundColor: 'rgba(255,255,255,.34)' }} /> : null}
          {fb.bar.cushion ? (
            <View style={{ flex: fb.bar.cushion / total, backgroundColor: 'rgba(255,255,255,.1)', overflow: 'hidden', flexDirection: 'row' }}>
              {Array.from({ length: 40 }, (_, i) => (
                <View key={i} style={{ width: 2, marginRight: 4, backgroundColor: 'rgba(255,255,255,.28)', transform: [{ skewX: '-35deg' }] }} />
              ))}
            </View>
          ) : null}
          {fb.bar.free ? (
            <LinearGradient colors={['#2FB8A3', '#57E6C4']} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={{ flex: fb.bar.free / total }} />
          ) : null}
        </View>
        <View style={{ flexDirection: 'row', marginTop: 8 }}>
          {fb.bar.spend ? <Legend text="траты" w={fb.bar.spend / total} /> : null}
          {fb.bar.cushion ? <Legend text="подушка" w={fb.bar.cushion / total} /> : null}
          {fb.bar.free ? <Legend text="свободно" w={fb.bar.free / total} c={C.mint} /> : null}
        </View>

        <View style={{ marginTop: 18 }}>
          {fb.rows.map((r, i) => (
            <View key={r.key} style={{ height: 52, flexDirection: 'row', alignItems: 'center', borderTopWidth: i ? 1 : 0, borderTopColor: C.line }}>
              <Tx size={15} c={C.sec} style={{ flex: 1 }}>
                {r.title}
              </Tx>
              <Tx size={12} c={r.label === 'fact' ? C.mint : C.ter} style={{ marginRight: 14 }}>
                {MARK[r.label]} {LABEL_TITLE[r.label]}
              </Tx>
              <Tx size={16} w={500}>
                {r.key === 'spend' ? '≈ ' : ''}
                {r.value.display.replace(/\s?BYN$/, '')}
              </Tx>
            </View>
          ))}
        </View>
      </Stagger>
      <Sheet top={650}>
        <Chips
          style={{ marginTop: 14 }}
          items={allChips(turn).map((c) => ({
            label: c.label,
            onPress: () =>
              isWhy(c) ? passport() : c.payload.clientAction === 'cushion' ? router.push({ pathname: '/cushion', params: { ask: turn.userText ?? '' } }) : void send(c.label, { source: 'chip', payload: c.payload }),
          }))}
        />
        {foot.map((l, i) => (
          <Tx key={i} size={13} lh={1.35} c={C.ter} style={{ textAlign: 'center', marginTop: i ? 4 : 14, paddingHorizontal: 12 }}>
            {segmentsToText(l.segments)}
          </Tx>
        ))}
        <View style={{ flex: 1 }} />
        <Composer onSend={(t) => (void send(t), openChat())} onVoice={() => toast('Голосовой ввод — в очереди после основы. Пока — микрофон на клавиатуре')} onAttach={() => toast()} />
      </Sheet>
    </Screen>
  );
}

function Legend({ text, w, c = C.ter }: { text: string; w: number; c?: string }) {
  return (
    <View style={{ flex: Math.max(w, 0.18) }}>
      <Tx size={12} c={c} lines={1}>
        {text}
      </Tx>
    </View>
  );
}
