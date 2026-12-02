/**
 * Помощник · Главный (макет Home) и состояние «Нет связи» (макет Offline).
 * Остаток — из оболочки шлюза; «Хватит до … · N дней» и график — прогноз той же формулы, что ответ «Хватит ли денег»
 * (shell/home → outlook); «Помощник заметил» — замечания сводки (brief.remarks), без них — строки сводки (O-10).
 * Имя клиента ведёт в банк (Shell); поле ввода — вопрос помощнику, ответ открывается в чате или своём экране.
 */
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { formatDayMonth, plural, segmentsToText, type ShellHome } from '@app/shared';
import { blockOf, briefTurn, openBank, openChat } from '../src/dk/assistant';
import { Amount, C, Cap, Composer, Gl, Ico, P, Pill, Row, Screen, Sheet, Skel, Stagger, Tap, Tx, shortName, useFrame } from '../src/dk/kit';
import { StepChart } from '../src/dk/viz';
import { api } from '../src/net/gateway';
import { useSession } from '../src/state/session';
import { toast } from '../src/ui/toast';

export default function Home() {
  const { session, chat, send, startBrief, connected } = useSession();
  const { dy } = useFrame();
  const [home, setHome] = useState<ShellHome | null>(null);
  const [err, setErr] = useState(false);

  const load = useCallback(() => {
    if (!session) return;
    api
      .home(session.sessionId)
      .then((h) => {
        setHome(h);
        setErr(false);
      })
      .catch(() => setErr(true));
  }, [session]);
  useFocusEffect(useCallback(() => load(), [load]));
  // нет связи — повторяем раз в 4 с (макет Offline: «повторяю»)
  useEffect(() => {
    if (!err) return;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [err, load]);
  // сводка при входе — один раз: ждём, пока лента восстановится из журнала, и просим, только если сводки ещё нет
  const hasBrief = !!briefTurn(chat);
  useEffect(() => {
    if (!session || hasBrief) return;
    const t = setTimeout(() => void startBrief(), 1800);
    return () => clearTimeout(t);
  }, [session, hasBrief, startBrief]);

  if (!session) return <Screen />;
  const offline = err || (!home && !connected);
  const brief = blockOf(briefTurn(chat), 'brief');
  const model = chat.health?.llm === 'ok';
  const ol = home?.outlook ?? null;
  const ask = (t: string) => {
    void send(t);
    openChat();
  };
  const rows: Array<{ text: string; go: () => void }> = brief?.remarks.length
    ? brief.remarks.map((r) => ({ text: r.text, go: () => ask(r.text) }))
    : (brief?.lines ?? []).map((l) => {
        const text = segmentsToText(l.segments);
        return { text, go: () => (/подтвержд|подпис/i.test(text) ? openBank({ pathname: '/bank/docs', params: { filter: 'pending' } }) : openChat()) };
      });

  return (
    <Screen>
      {/* шапка: имя клиента → банк; режим помощника */}
      <View style={{ position: 'absolute', left: 20, right: 20, top: 56 + dy, height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', zIndex: 5 }}>
        <Tap onPress={() => (router.canGoBack() ? router.back() : router.replace('/bank'))} label="Банк" scale={0.97}>
          <Tx size={15} w={500}>
            {shortName(session.clientName, true)}
          </Tx>
        </Tap>
        <Pill dot={model ? C.mint : C.ter}>{model ? 'Модель на устройстве' : 'Упрощённый режим'}</Pill>
      </View>

      <View style={{ position: 'absolute', left: 20, right: 20, top: 112 + dy }}>
        {offline ? (
          <>
            <Gl r={20} style={{ height: 56, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Ico d={P.retry} size={20} sw={1.8} />
              <Tx size={16} w={500} style={{ flex: 1 }}>
                Нет связи со стендом
              </Tx>
              <Tx size={14} c={C.sec}>
                повторяю
              </Tx>
            </Gl>
            <Cap style={{ marginTop: 22 }}>На счетах, BYN</Cap>
            <Skel w={250} h={50} style={{ marginTop: 10 }} />
            <Skel w={190} h={18} r={9} style={{ marginTop: 20 }} />
            <Skel w="100%" h={170} r={24} style={{ marginTop: 26 }} />
          </>
        ) : (
          <Stagger>
            <Cap>На счетах, BYN</Cap>
            <View style={{ marginTop: 6, height: 58 }}>{home ? <Amount kopecks={home.totalKopecks} /> : <Skel w={250} h={50} />}</View>
            {ol && ol.runwayDate ? (
              <Tx size={17} w={500} c={C.mint} style={{ marginTop: 14 }}>
                Хватит до {formatDayMonth(ol.runwayDate)}
                <Tx size={17} c={C.sec}>
                  {' '}
                  · {ol.runwayDays} {plural(ol.runwayDays ?? 0, 'день', 'дня', 'дней')}
                </Tx>
              </Tx>
            ) : (
              <View style={{ height: 34 }} />
            )}
          </Stagger>
        )}
      </View>

      {/* график: ступени трат, пунктир — при нынешнем темпе; до нуля, если хватит не до конца горизонта */}
      {!offline && ol ? (
        <View style={{ position: 'absolute', left: 0, top: 236 + dy }}>
          <StepChart
            data={ol.chart}
            endDate={ol.runwayDate ?? ol.monthEnd}
            endValue={ol.runwayDate ? 0 : ol.endBalanceKopecks}
            endLabel={formatDayMonth(ol.runwayDate ?? ol.monthEnd)}
            height={248}
            xEnd={380.8}
          />
        </View>
      ) : null}

      <Sheet top={548}>
        {offline ? (
          <>
            <Cap style={{ marginTop: 14 }}>Сводка загружается</Cap>
            <Skel w="100%" h={18} r={9} style={{ marginTop: 18 }} />
            <Skel w="72%" h={18} r={9} style={{ marginTop: 14 }} />
          </>
        ) : (
          <>
            <Cap style={{ marginTop: 14 }}>Помощник заметил</Cap>
            <View style={{ marginTop: 2 }}>
              {rows.length ? (
                rows.slice(0, 2).map((r, i) => <Row key={r.text} text={r.text} onPress={r.go} last={i === Math.min(rows.length, 2) - 1} />)
              ) : (
                <View style={{ gap: 14, marginTop: 16 }}>
                  <Skel w="100%" h={18} r={9} />
                  <Skel w="72%" h={18} r={9} />
                </View>
              )}
            </View>
          </>
        )}
        <View style={{ flex: 1 }} />
        <Composer onSend={ask} onVoice={() => toast('Голосовой ввод — в очереди после основы. Пока — микрофон на клавиатуре')} onAttach={() => toast()} />
      </Sheet>
    </Screen>
  );
}
