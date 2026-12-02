/**
 * Помощник · Паспорт решения (макет Passport): лист с верха 92 над экраном ответа.
 * Для прогноза — итог крупно и формула из фактов хода; вкладки «Факты / Шаги / Журнал» (tz/08: каждый факт —
 * с источником: банк, расчёт, настройка). Ярлыки: ● Факт, ○ Допущение, ◌ Пробел. Закрывается «×» и смахиванием вниз.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Animated, PanResponder, ScrollView, View } from 'react-native';
import { formatDayMonth, formatTime, formatTimeSec } from '@app/shared';
import { blockOf } from '../../src/dk/assistant';
import { C, Dim, Gl, Ico, P, Sheet, Stagger, Tap, Tx } from '../../src/dk/kit';
import { api } from '../../src/net/gateway';
import { useSession } from '../../src/state/session';

interface Fact {
  id: string;
  kind: string;
  display: string;
  label: 'fact' | 'assumption' | 'gap' | 'reference';
  title: string;
  source: { type: string; receivedAt?: string; formula?: string; key?: string };
}

export default function Passport() {
  const { turnId, fact } = useLocalSearchParams<{ turnId: string; fact?: string }>();
  const { session, chat } = useSession();
  const [tab, setTab] = useState<'facts' | 'steps' | 'log'>('facts');
  const [data, setData] = useState<Awaited<ReturnType<typeof api.trace>> | null>(null);
  const drag = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (session) api.trace(session.sessionId, turnId).then(setData).catch(() => undefined);
  }, [session, turnId]);
  const close = () => (router.canGoBack() ? router.back() : router.replace('/bank'));
  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) => g.dy > 8 && Math.abs(g.dy) > Math.abs(g.dx),
      onPanResponderMove: (_e, g) => drag.setValue(Math.max(0, g.dy)),
      onPanResponderRelease: (_e, g) => {
        if (g.dy > 120 || g.vy > 0.9) Animated.timing(drag, { toValue: 900, duration: 220, useNativeDriver: true }).start(close);
        else Animated.spring(drag, { toValue: 0, damping: 20, stiffness: 240, useNativeDriver: true }).start();
      },
    }),
  ).current;

  const turn = chat.turns.find((t) => t.turnId === turnId) ?? null;
  const fc = blockOf(turn, 'forecast');
  const facts = ((data?.facts ?? []) as unknown as Fact[]).filter((f) => f.label !== 'reference');
  const byTitle = (re: RegExp) => facts.find((f) => re.test(f.title));
  const endF = byTitle(/^остаток к концу месяца$/);
  const baseF = byTitle(/^на известные списания хватит$/);
  const rateF = byTitle(/^темп в день$/);
  const daysF = byTitle(/^дней до конца месяца$/);
  const focus = fact ? facts.find((f) => f.id === fact) : null;
  // как в макете: сначала суммы и темп, затем допущения, затем служебные факты (счета, даты, счётчики)
  const rank = (f: Fact) => (f.label === 'fact' && (f.kind === 'money' || f.kind === 'rate') ? 0 : f.label === 'assumption' ? 1 : 2);
  const rows = [...(focus ? [focus] : []), ...facts.filter((f) => f !== focus).sort((a, b) => rank(a) - rank(b))];
  const gaps = fc?.gaps ?? [];
  const src = (f: Fact) =>
    f.source.type === 'api' ? `банк${f.source.receivedAt ? `, ${formatTime(f.source.receivedAt)}` : ''}` : f.source.type === 'calc' ? 'расчёт' : f.source.type === 'user' ? 'ваше сообщение' : 'настройка';

  return (
    <View style={{ flex: 1 }}>
      <Dim onPress={close} drag={drag} />
      <Animated.View style={{ flex: 1, transform: [{ translateY: drag }] }}>
        <Sheet top={92}>
          <View {...pan.panHandlers} style={{ marginTop: 12, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Tx size={22} w={500} ls={-0.025} style={{ flex: 1 }}>
              Паспорт решения
            </Tx>
            <Tap onPress={close} label="Закрыть" scale={0.9}>
              <Gl r={20} style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}>
                <Ico d={P.close} size={18} sw={2} />
              </Gl>
            </Tap>
          </View>
          {fc && endF ? (
            <View style={{ marginTop: 22 }}>
              <Tx size={14} c={C.sec}>
                К {fc.chart ? formatDayMonth(fc.chart.monthEnd) : fc.monthEnd} останется около, BYN
              </Tx>
              <BigNum text={endF.display} />
              {baseF && rateF && daysF ? (
                <Tx size={16} w={500} c={C.mint} style={{ marginTop: 12 }}>
                  {baseF.display.replace(/\s?BYN$/, '')} − {rateF.display.replace(/\s?BYN$/, '')} × {daysF.display} дней
                </Tx>
              ) : null}
            </View>
          ) : turn?.userText ? (
            <Tx size={17} lh={1.32} c={C.sec} style={{ marginTop: 18 }}>
              {turn.userText}
            </Tx>
          ) : null}
          <Gl r={22} style={{ marginTop: 18, height: 44, padding: 4, flexDirection: 'row' }}>
            {(
              [
                ['facts', 'Факты'],
                ['steps', 'Шаги'],
                ['log', 'Журнал'],
              ] as const
            ).map(([k, l]) => (
              <Tap key={k} onPress={() => setTab(k)} label={l} scale={0.97} style={{ flex: 1, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: tab === k ? C.text : 'transparent' }}>
                <Tx size={15} w={500} c={tab === k ? C.ink : C.sec}>
                  {l}
                </Tx>
              </Tap>
            ))}
          </Gl>
          <ScrollView style={{ flex: 1, marginTop: 6, marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 30 }} showsVerticalScrollIndicator={false}>
            {tab === 'facts' ? (
              <Stagger key="facts" step={40}>
                {rows.map((f, i) => (
                  <FactRow key={f.id} value={f.display} sub={`${cap(f.title)} · ${src(f)}`} label={f.label} hi={f === focus} last={i === rows.length - 1 && !gaps.length} />
                ))}
                {gaps.map((g, i) => (
                  <FactRow key={g} value={cap(g.split(' — ')[0])} sub={g.includes(' — ') ? cap(g.split(' — ').slice(1).join(' — ')) : 'банк этого не передаёт'} label="gap" last={i === gaps.length - 1} />
                ))}
                {!data ? (
                  <Tx size={15} c={C.sec} style={{ marginTop: 16 }}>
                    Загружаю…
                  </Tx>
                ) : null}
              </Stagger>
            ) : tab === 'steps' ? (
              <Stagger key="steps" step={40}>
                {(data?.steps ?? []).map((s, i, arr) => (
                  <FactRow key={i} value={cap(String(s.summary ?? ''))} sub={`${String(s.method)} ${String(s.path)} · ${String(s.latencyMs)} мс`} tag={String(s.status)} last={i === arr.length - 1} />
                ))}
              </Stagger>
            ) : (
              <Stagger key="journal" step={40}>
                {(data?.entries ?? []).map((e, i, arr) => (
                  <FactRow key={String(e.seq)} value={String(e.type)} sub={`№ ${String(e.seq)} · ${String(e.actor)} · ${formatTimeSec(String(e.ts))}`} last={i === arr.length - 1} />
                ))}
              </Stagger>
            )}
          </ScrollView>
        </Sheet>
      </Animated.View>
    </View>
  );
}

function BigNum({ text }: { text: string }) {
  const m = /^(.*?)(,\d{2})(\s?BYN)?$/.exec(text);
  return (
    <Tx size={48} w={500} ls={-0.05} lh={1} style={{ marginTop: 6, marginLeft: -2 }}>
      {m ? m[1] : text}
      {m ? (
        <Tx size={48} w={500} ls={-0.05} lh={1} c={C.ter}>
          {m[2]}
        </Tx>
      ) : null}
    </Tx>
  );
}

function FactRow({ value, sub, label, tag, last, hi }: { value: string; sub: string; label?: Fact['label']; tag?: string; last?: boolean; hi?: boolean }) {
  return (
    <View style={{ paddingTop: 12, paddingBottom: 13, borderBottomWidth: last ? 0 : 1, borderBottomColor: C.line, backgroundColor: hi ? 'rgba(87,230,196,.06)' : undefined }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 10 }}>
        <Tx size={17} w={500} ls={-0.01} lines={2} style={{ flexShrink: 1 }}>
          {value}
        </Tx>
        {label ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View
              style={
                label === 'fact'
                  ? { width: 7, height: 7, borderRadius: 4, backgroundColor: C.mint }
                  : label === 'assumption'
                    ? { width: 7, height: 7, borderRadius: 4, borderWidth: 1.5, borderColor: C.text }
                    : { width: 7, height: 7, borderRadius: 4, borderWidth: 1.5, borderStyle: 'dotted', borderColor: C.sec }
              }
            />
            <Tx size={14} c={C.sec}>
              {label === 'fact' ? 'Факт' : label === 'assumption' ? 'Допущение' : 'Пробел'}
            </Tx>
          </View>
        ) : tag ? (
          <Tx size={14} c={C.sec}>
            {tag}
          </Tx>
        ) : null}
      </View>
      <Tx size={14} c={C.sec} style={{ marginTop: 2 }} lines={2}>
        {sub}
      </Tx>
    </View>
  );
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
