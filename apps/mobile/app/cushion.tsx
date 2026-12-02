/**
 * Подушка для «Свободно сегодня» (Q-40): сумма, которую Фин не трогает. Хранится только на устройстве
 * (session.setCushion → secure-store / localStorage «демо»). После сохранения вопрос задаётся заново —
 * Фин пересчитывает с новой подушкой. Лист выплывает снизу пружиной, закрывается касанием фона.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, KeyboardAvoidingView, Platform, StyleSheet, TextInput, View } from 'react-native';
import { formatMoney, parseAmount } from '@app/shared';
import { C, Dim, Edge, Tap, Tx, useFrame } from '../src/dk/kit';
import { TealFill } from '../src/dk/light';
import { Fin } from '../src/dk/fin';
import { useAskFin } from '../src/dk/assistant';
import { useSession } from '../src/state/session';

const NATIVE = Platform.OS !== 'web';

export default function Cushion() {
  const { ask } = useLocalSearchParams<{ ask?: string }>();
  const { cushion, setCushion } = useSession();
  const askFin = useAskFin();
  const { bottom } = useFrame();
  const [text, setText] = useState(cushion !== null ? formatMoney(cushion, { currency: false }) : '');
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.spring(v, { toValue: 1, damping: 19, stiffness: 170, useNativeDriver: NATIVE }).start();
  }, [v]);
  const parsed = (() => {
    const t = text.trim();
    if (!t) return null;
    const r = parseAmount(t);
    return r.kind === 'one' && !r.negative && r.kopecks >= 0 && r.fractionDigits <= 2 ? r.kopecks : 'bad';
  })();
  const leave = (then: () => void) => Animated.timing(v, { toValue: 0, duration: 200, easing: Easing.in(Easing.cubic), useNativeDriver: NATIVE }).start(() => then());
  const save = async () => {
    if (typeof parsed !== 'number') return;
    await setCushion(parsed);
    leave(() => {
      if (ask) askFin(ask, { source: 'text', payload: { cushionKopecks: parsed }, open: () => router.back() });
      else router.back();
    });
  };
  const clear = async () => {
    await setCushion(null);
    leave(() => {
      if (ask) askFin(ask, { source: 'text', open: () => router.back() });
      else router.back();
    });
  };
  return (
    <View style={StyleSheet.absoluteFill}>
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: v }]}>
        <Dim onPress={() => leave(() => router.back())} />
      </Animated.View>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, justifyContent: 'flex-end' }} pointerEvents="box-none">
        <Animated.View style={[styles.sheet, { paddingBottom: bottom + 18, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [420, 0] }) }] }]}>
          <TealFill radius={[34, 34, 0, 0]} cx={0.5} cy={0.05} />
          <Edge r={[34, 34, 0, 0]} />
          <View style={{ alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,.28)', marginBottom: 18 }} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Fin size={40} mood="calm" />
            <View style={{ flex: 1 }}>
              <Tx size={22} w={600} ls={-0.02} c="#fff">
                Подушка
              </Tx>
              <Tx size={13} lh={1.3} c="rgba(255,255,255,.62)" style={{ marginTop: 2 }}>
                Сумма, которую я не трогаю. Хранится только на этом устройстве
              </Tx>
            </View>
          </View>
          <View style={{ marginTop: 20, height: 68, borderRadius: 22, backgroundColor: 'rgba(255,255,255,.08)', borderWidth: 1, borderColor: 'rgba(255,255,255,.14)', flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18 }}>
            <TextInput
              autoFocus
              allowFontScaling={false}
              value={text}
              onChangeText={setText}
              onSubmitEditing={save}
              placeholder="15 000"
              placeholderTextColor="rgba(255,255,255,.35)"
              keyboardType="decimal-pad"
              keyboardAppearance="dark"
              selectionColor={C.mint}
              accessibilityLabel="Подушка, BYN"
              style={{ flex: 1, height: 68, padding: 0, fontFamily: 'GolosText-SemiBold', fontSize: 30, letterSpacing: -0.8, color: '#fff', outlineStyle: 'none' } as never}
            />
            <Tx size={17} w={500} c="rgba(255,255,255,.6)">
              BYN
            </Tx>
          </View>
          {parsed === 'bad' ? (
            <Tx size={13} c={C.coral} style={{ marginTop: 6, marginLeft: 6 }}>
              Одна сумма не меньше нуля, например 15 000
            </Tx>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 18 }}>
            {cushion !== null ? (
              <Tap onPress={clear} label="Убрать подушку" scale={0.96}>
                <View style={{ height: 54, paddingHorizontal: 20, borderRadius: 27, borderWidth: 1, borderColor: 'rgba(255,255,255,.2)', alignItems: 'center', justifyContent: 'center' }}>
                  <Tx size={16} w={500} c="rgba(255,255,255,.8)">
                    Убрать
                  </Tx>
                </View>
              </Tap>
            ) : null}
            <Tap onPress={save} disabled={typeof parsed !== 'number'} label="Сохранить подушку" scale={0.97} style={{ flex: 1 }}>
              <View style={{ height: 54, borderRadius: 27, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' }}>
                <Tx size={16} w={600} c={C.ink}>
                  {ask ? 'Сохранить и пересчитать' : 'Сохранить'}
                </Tx>
              </View>
            </Tap>
          </View>
        </Animated.View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { paddingTop: 10, paddingHorizontal: 20, borderTopLeftRadius: 34, borderTopRightRadius: 34, overflow: 'hidden' },
});
