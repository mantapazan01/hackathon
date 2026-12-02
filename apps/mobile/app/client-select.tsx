/**
 * Банк · Выбор клиента (итоговый макет Clients): бирюзовый фон с «кругами на воде», «Вход в прототип»,
 * белый лист снизу «Выберите организацию»: первый клиент стенда — демо-сценарий, остальные — «ИП · номер» /
 * «Юрлицо · номер». После выбора — ключ устройства, регистрация в банке, главная банка.
 */
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform, ScrollView, View } from 'react-native';
import type { DemoClient } from '@app/shared';
import { Ico, P, Skel, Stagger, Tap, Tx, shortName, useFrame } from '../src/dk/kit';
import { DarkButton, L, LightScreen } from '../src/dk/light';
import { api } from '../src/net/gateway';
import { useSession } from '../src/state/session';

export default function ClientSelect() {
  const { openClient } = useSession();
  const { dy, bottom } = useFrame();
  const [clients, setClients] = useState<DemoClient[] | null>(null);
  const [error, setError] = useState<'network' | 'enroll' | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [lastPick, setLastPick] = useState<number | null>(null);
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(v, { toValue: 1, duration: 640, delay: 140, easing: Easing.bezier(0.2, 0.9, 0.2, 1), useNativeDriver: Platform.OS !== 'web' }).start();
  }, [v]);

  const load = useCallback(() => {
    setError(null);
    setClients(null);
    api
      .clients()
      .then(setClients)
      .catch(() => setError('network'));
  }, []);
  useEffect(load, [load]);

  const pick = async (id: number) => {
    setBusy(id);
    setLastPick(id);
    const r = await openClient(String(id));
    setBusy(null);
    if (r.ok) router.replace('/bank');
    else setError(r.reason === 'enroll_closed' ? 'enroll' : 'network');
  };
  const [demo, ...others] = clients ?? [];

  return (
    <LightScreen full>
      <Stagger style={{ position: 'absolute', left: 20, right: 20, top: 96 + dy }}>
        <Tx size={44} w={600} ls={-0.04} lh={1.02} c="#fff">
          {'Вход\nв прототип'}
        </Tx>
        <Tx size={16} c="rgba(255,255,255,.72)" style={{ marginTop: 10 }}>
          Без пароля: это прототип
        </Tx>
      </Stagger>
      <Animated.View
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: 250 + dy,
          bottom: 0,
          borderTopLeftRadius: 32,
          borderTopRightRadius: 32,
          backgroundColor: '#fff',
          shadowColor: '#000',
          shadowOpacity: 0.25,
          shadowRadius: 25,
          shadowOffset: { width: 0, height: -20 },
          opacity: v,
          transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [70, 0] }) }],
        }}
      >
        <View style={{ alignSelf: 'center', marginTop: 10, width: 36, height: 5, borderRadius: 3, backgroundColor: '#D5D9DD' }} />
        <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: bottom + 20 }} showsVerticalScrollIndicator={false}>
          <Tx size={22} w={600} ls={-0.025} c={L.text} style={{ marginTop: 16, marginBottom: 8 }}>
            Выберите организацию
          </Tx>
          {error ? (
            <View style={{ paddingVertical: 14, gap: 12 }}>
              <Tx size={16} w={500} c={L.text}>
                {error === 'enroll' ? 'Откройте окно привязки на пульте' : 'Нет связи со стендом'}
              </Tx>
              <Tx size={14} c={L.sec} lh={1.35}>
                {error === 'enroll' ? 'Ключ подписи этого устройства регистрируется в банке, только пока открыто окно привязки.' : 'Проверьте, что телефон и Mac в одной сети.'}
              </Tx>
              <DarkButton title={error === 'enroll' ? 'Проверить снова' : 'Повторить'} onPress={() => (lastPick ? void pick(lastPick) : load())} />
            </View>
          ) : null}
          {!clients && !error ? [0, 1, 2, 3, 4].map((i) => <Skel key={i} w="100%" h={40} r={12} style={{ marginVertical: 8, backgroundColor: 'rgba(22,24,26,.06)' }} />) : null}
          {demo ? <ClientRow name={shortName(demo.name, true).toUpperCase()} demo busy={busy === demo.id} onPress={() => void pick(demo.id)} /> : null}
          {others.map((c, i) => (
            <ClientRow key={c.id} name={`${c.typeShort === 'ИП' ? 'ИП' : 'Юрлицо'} · ${c.id}`} busy={busy === c.id} last={i === others.length - 1} onPress={() => void pick(c.id)} />
          ))}
        </ScrollView>
      </Animated.View>
    </LightScreen>
  );
}

function ClientRow({ name, demo, busy, last, onPress }: { name: string; demo?: boolean; busy?: boolean; last?: boolean; onPress: () => void }) {
  return (
    <Tap onPress={onPress} label={name} scale={0.98}>
      <View style={{ height: 56, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: last ? 0 : 1, borderBottomColor: L.line }}>
        <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: demo ? L.tagBg : L.bg, alignItems: 'center', justifyContent: 'center' }}>
          <Ico d={P.user} size={17} c={demo ? '#fff' : L.sec} sw={1.8} />
        </View>
        <Tx size={16} w={demo ? 600 : 400} c={L.text} style={{ flex: 1 }} lines={1}>
          {name}
        </Tx>
        {busy ? (
          <Tx size={13} c={L.sec}>
            привязываю ключ…
          </Tx>
        ) : demo ? (
          <>
            <Tx size={13} c={L.sec}>
              демо-сценарий
            </Tx>
            <Ico d={P.check} size={16} c={L.text} sw={2.2} />
          </>
        ) : null}
      </View>
    </Tap>
  );
}
