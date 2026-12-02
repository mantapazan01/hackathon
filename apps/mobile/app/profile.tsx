/**
 * Банк · Профиль (итоговый макет Profile): тёмная шапка — назад, «Профиль», буква в круге и имя клиента;
 * «СЧЕТА» (остатки), «КЛЮЧ ПОДПИСИ» — только на этом устройстве (правило 6 tz/20); «Журнал помощника».
 */
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { formatAccountTail, formatDate, formatMoney, type ShellHome } from '@app/shared';
import { Gl, Ico, P, Stagger, Tap, Tx, useFrame } from '../src/dk/kit';
import { DarkButton, L, Lc, LightScreen, TealFill } from '../src/dk/light';
import { api } from '../src/net/gateway';
import { useSession } from '../src/state/session';

export default function Profile() {
  const { session, key } = useSession();
  const { dy, bottom } = useFrame();
  const [home, setHome] = useState<ShellHome | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (session) api.home(session.sessionId).then(setHome).catch(() => undefined);
    }, [session]),
  );
  if (!session) return <LightScreen />;
  const words = session.clientName.split(/\s+/);
  const name = /^ИП$/.test(words[0] ?? '') && words.length > 2 ? `${words.slice(0, 2).join(' ')}\n${words.slice(2).join(' ')}` : session.clientName;
  const letter = ((/^ИП$/.test(words[0] ?? '') ? words[1] : words[0])?.replace(/[«»"]/g, '')[0] ?? '?').toUpperCase();
  return (
    <LightScreen hero={248}>
      <View style={{ position: 'absolute', left: 20, right: 20, top: 56 + dy, height: 44, flexDirection: 'row', alignItems: 'center', gap: 12, zIndex: 5 }}>
        <Tap onPress={() => (router.canGoBack() ? router.back() : router.replace('/bank'))} label="Назад" scale={0.92}>
          <Gl r={22} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Ico d={P.back} size={21} c="#fff" />
          </Gl>
        </Tap>
        <Tx size={15} w={500} c="#fff">
          Профиль
        </Tx>
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingTop: 122 + dy, paddingHorizontal: 20, paddingBottom: 100 + bottom }} showsVerticalScrollIndicator={false}>
        <Stagger>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
            <View style={{ width: 68, height: 68, borderRadius: 34, backgroundColor: 'rgba(255,255,255,.16)', alignItems: 'center', justifyContent: 'center', borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,.6)' }}>
              <Tx size={28} w={600} c="#fff">
                {letter}
              </Tx>
            </View>
            <Tx size={26} w={600} ls={-0.03} lh={1.1} c="#fff" style={{ flex: 1 }}>
              {name}
            </Tx>
          </View>
          <View style={{ marginTop: 60 }}>
            <Tx size={13} w={600} ls={0.04} c={L.text}>
              СЧЕТА
            </Tx>
            <Lc style={{ marginTop: 8, paddingHorizontal: 16 }}>
              {(home?.accounts ?? []).map((a, i, arr) => (
                <View key={a.accountNumber} style={{ height: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: i === arr.length - 1 ? 0 : 1, borderBottomColor: L.line }}>
                  <Tx size={15} c={L.sec}>
                    Счёт {formatAccountTail(a.accountNumber)}
                  </Tx>
                  <Tx size={16} w={500} c={L.text}>
                    {a.balanceKopecks !== null ? formatMoney(a.balanceKopecks, { currency: false }) : (a.balanceError ?? '—')}
                  </Tx>
                </View>
              ))}
              {!home ? <View style={{ height: 52 }} /> : null}
            </Lc>
          </View>
          <View style={{ marginTop: 22 }}>
            <Tx size={13} w={600} ls={0.04} c={L.text}>
              КЛЮЧ ПОДПИСИ
            </Tx>
            <Lc style={{ marginTop: 8, paddingHorizontal: 16, paddingVertical: 16, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              <View style={{ width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' }}>
                <TealFill radius={23} cx={0.5} cy={0.5} />
                <Ico d={P.key} size={20} c="#57E6C4" sw={1.8} />
              </View>
              <View style={{ flex: 1 }}>
                <Tx size={16} w={500} c={L.text}>
                  {key?.serial ? 'Только на этом устройстве' : 'Ключ не зарегистрирован'}
                </Tx>
                <Tx size={14} c={L.sec} style={{ marginTop: 2 }} lines={2}>
                  Демо-подпись{key?.registeredAt ? ` · с ${formatDate(key.registeredAt.slice(0, 10))}` : ''}
                  {key?.serial ? ` · ${key.serial}` : ''}
                </Tx>
              </View>
            </Lc>
          </View>
        </Stagger>
      </ScrollView>
      <View style={{ position: 'absolute', left: 20, right: 20, bottom }}>
        <DarkButton title="Журнал помощника" onPress={() => router.push('/journal')} />
      </View>
    </LightScreen>
  );
}
