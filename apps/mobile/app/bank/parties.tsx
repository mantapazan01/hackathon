/**
 * Банк · Контрагенты (итоговый макет Parties), светлая тема: «Счета проверены помощником»;
 * белые карточки: буква, название 19/600, итог проверки контрольных разрядов, знак (✓ зелёный / ✕ чёрный), счёт.
 * Нажатие — спросить помощника о контрагенте.
 */
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { formatIbanGrouped } from '@app/shared';
import { Ico, P, Skel, Stagger, Tap, Tx, useFrame } from '../../src/dk/kit';
import { PullScroll } from '../../src/dk/pull';
import { AssistantFab, Avatar, L, Lc, LightRound, LightScreen } from '../../src/dk/light';
import { api } from '../../src/net/gateway';
import { useSession } from '../../src/state/session';
import { useAskFin } from '../../src/dk/assistant';

type Cp = Awaited<ReturnType<typeof api.counterparties>>[number];

export default function Parties() {
  const { session } = useSession();
  const askFin = useAskFin();
  const { dy } = useFrame();
  const [list, setList] = useState<Cp[] | null>(null);
  const load = useCallback(
    () =>
      session
        ? api
            .counterparties(session.sessionId)
            .then(setList)
            .catch(() => setList((l) => l ?? []))
        : Promise.resolve(),
    [session],
  );
  // каждый вход в раздел — заново мягкий каскад карточек (данные обновляются без скелета)
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );
  return (
    <LightScreen>
      <View style={{ position: 'absolute', left: 20, top: 56 + dy, zIndex: 5 }}>
        <LightRound icon={P.back} label="Назад" onPress={() => (router.canGoBack() ? router.back() : router.replace('/bank'))} />
      </View>
      <PullScroll onRefresh={load} tint={null} gap={[100, 110]} contentContainerStyle={{ paddingTop: 110 + dy, paddingHorizontal: 20, paddingBottom: 160 }}>
        <Stagger step={80}>
          <View>
            <Tx size={34} w={600} ls={-0.035} lh={1.05} c={L.text}>
              Контрагенты
            </Tx>
            <Tx size={15} c={L.sec} style={{ marginTop: 6, marginBottom: 18 }}>
              Счета проверены помощником
            </Tx>
          </View>
          {(list ?? []).map((c) => (
            <Tap
              key={c.counterpartyId}
              onPress={() => askFin(`Проверь ${c.name}`, { source: 'quick_action', payload: { intent: 'CP_INFO', nlu: { counterparty: c.name } } })}
              label={c.name}
              scale={0.98}
              style={{ marginBottom: 10 }}
            >
              <Lc style={{ paddingTop: 16, paddingHorizontal: 18, paddingBottom: 15 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <Avatar name={c.name} size={46} />
                  <View style={{ flex: 1 }}>
                    <Tx size={19} w={600} ls={-0.02} c={L.text} lines={1}>
                      {c.name}
                    </Tx>
                    <Tx size={14} w={c.ibanValid ? 400 : 600} c={c.ibanValid ? L.sec : L.text} style={{ marginTop: 1 }}>
                      {c.ibanValid ? 'Счёт проверен' : 'Ошибка в номере счёта'}
                    </Tx>
                  </View>
                  <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: c.ibanValid ? L.ok : L.dark, alignItems: 'center', justifyContent: 'center' }}>
                    <Ico d={c.ibanValid ? P.check : P.close} size={13} c="#fff" sw={2.6} />
                  </View>
                </View>
                <View style={{ marginTop: 13, paddingTop: 12, borderTopWidth: 1, borderTopColor: L.line }}>
                  <Tx size={14} c={L.sec} ls={0.01} lines={1}>
                    {formatIbanGrouped(c.account)}
                  </Tx>
                </View>
              </Lc>
            </Tap>
          ))}
          {!list ? [0, 1, 2].map((i) => <Skel key={`s${i}`} w="100%" h={118} r={26} style={{ marginBottom: 10, backgroundColor: 'rgba(255,255,255,.6)' }} />) : null}
        </Stagger>
      </PullScroll>
      <AssistantFab />
    </LightScreen>
  );
}
