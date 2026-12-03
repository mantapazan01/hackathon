/**
 * Банк · Создать → Платежи (tz/20 O-6, макет 04 в стиле итогового дизайна).
 * Бирюзовая шапка: «Платежи», «Помощник», «Опишите платёж словами», поле — текст уходит помощнику.
 * Ниже на светлом: «Рублёвые / Валютные» и типы платежей — заглушки «В прототипе раздел не реализован».
 */
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Keyboard, TextInput, View } from 'react-native';
import { C, Gl, Ico, P, Appear, Tap, Tx, VoiceSpin, VoiceStrip, WEB } from '../../src/dk/kit';
import { AssistantFab, L, Lc, LightScreen, TEAL, TealHero } from '../../src/dk/light';
import { PullScroll } from '../../src/dk/pull';
import { StubPage } from '../../src/dk/stub';
import { useSession } from '../../src/state/session';
import { ICONS } from '../../src/theme/icons';
import { toast } from '../../src/ui/toast';
import { useAskFin } from '../../src/dk/assistant';
import { Fin } from '../../src/dk/fin';
import { useVoice } from '../../src/voice/useVoice';

const TYPES: Array<[string, string, string]> = [
  ['bank', 'Внутри РБ', 'В белорусских рублях'],
  ['bolt', 'Мгновенный платёж', '24/7'],
  ['receipt', 'ЕРИП', 'Оплата госпошлины'],
  ['users', 'Зарплата', 'Выплаты физическим лицам'],
  ['card', 'Перевод на карту', 'Для владельцев корпоративных карт'],
];

// платёжные типы — выбор «С Фином / Сам» (app/pay); остальные типы — заглушки (O-6)
const PAY_TOPICS = new Set(['Внутри РБ', 'Мгновенный платёж']);

export default function Create() {
  const { session } = useSession();
  const askFin = useAskFin();
  const [text, setText] = useState('');
  const [seg, setSeg] = useState<'byn' | 'fx'>('byn');
  const [stub, setStub] = useState<string | null>(null);
  const voice = useVoice();
  useEffect(() => {
    if (!voice.error) return;
    toast(voice.error);
    voice.clearError();
  }, [voice]);
  if (!session) return <LightScreen />;
  const submit = () => {
    const t = text.trim();
    if (!t) return;
    setText('');
    askFin(t, { source: 'text' });
  };
  // голос (N4): первое касание — запись, второе — распознать и передать Фину (как в поле помощника)
  const mic = async () => {
    if (voice.phase === 'rec') {
      const t = await voice.stop();
      if (t) askFin(t, { source: 'voice' });
      return;
    }
    if (voice.phase === 'idle') {
      Keyboard.dismiss();
      await voice.start();
    }
  };
  const live = voice.phase !== 'idle';

  return (
    <LightScreen>
      {/* раздел статический: потягивание — тот же жест, что на главной (данных для обновления нет) */}
      <PullScroll onRefresh={() => Promise.resolve()} tint={TEAL[0]} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 160 }}>
        <TealHero>
          <View>
            <Tx size={34} w={600} ls={-0.035} lh={1.05} c="#fff" lines={1} center>
              Платежи
            </Tx>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 22 }}>
              <Fin size={24} />
              <Tx size={13} w={600} c="rgba(255,255,255,.72)">
                Фин · помощник
              </Tx>
            </View>
            <Tx size={30} w={600} ls={-0.03} lh={1.1} c="#fff" style={{ marginTop: 10 }}>
              {'Опишите платёж\nсловами'}
            </Tx>
            <Tx size={14} c="rgba(255,255,255,.66)" style={{ marginTop: 8 }}>
              Заполню и проверю — подпишете вы
            </Tx>
            <Gl r={29} style={{ marginTop: 22, height: 58, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 20, paddingRight: 8 }}>
              {live ? (
                <VoiceStrip phase={voice.phase} ms={voice.ms} level={voice.level} onCancel={() => void voice.cancel()} big={false} />
              ) : (
              <TextInput
                allowFontScaling={false}
                keyboardAppearance="dark"
                value={text}
                onChangeText={setText}
                onSubmitEditing={submit}
                placeholder="Например, «заплати Гамме 5000»"
                placeholderTextColor="rgba(255,255,255,.7)"
                returnKeyType="send"
                selectionColor={C.mint}
                accessibilityLabel="Опишите платёж словами"
                style={{ flex: 1, fontFamily: 'GolosText-Regular', fontSize: 16, color: '#fff', height: 58, padding: 0, outlineStyle: 'none', ...(WEB ? { position: 'relative', zIndex: 1 } : null) } as never}
              />
              )}
              <Tap
                onPress={text.trim() && !live ? submit : () => void mic()}
                label={text.trim() && !live ? 'Отправить помощнику' : voice.phase === 'rec' ? 'Остановить запись и отправить' : 'Голосовой ввод'}
                disabled={voice.phase === 'busy'}
                scale={0.9}
              >
                <View style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' }}>
                  {voice.phase === 'busy' ? (
                    <VoiceSpin />
                  ) : voice.phase === 'rec' ? (
                    <View style={{ width: 14, height: 14, borderRadius: 3, backgroundColor: C.coral }} />
                  ) : (
                    <Ico d={text.trim() ? P.arrow : P.mic} size={20} c={C.ink} sw={2.1} />
                  )}
                </View>
              </Tap>
            </Gl>
          </View>
        </TealHero>

        <Appear style={{ paddingHorizontal: 20 }}>
          <Lc r={22} style={{ marginTop: 22, height: 44, padding: 4, flexDirection: 'row' }}>
            {(
              [
                ['byn', 'Рублёвые'],
                ['fx', 'Валютные'],
              ] as const
            ).map(([k, l]) => {
              const on = seg === k;
              return (
                <Tap key={k} onPress={() => setSeg(k)} label={l} scale={0.96} style={{ flex: 1 }}>
                  <View style={{ flex: 1, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? L.dark : 'transparent' }}>
                    <Tx size={14} w={500} c={on ? '#fff' : L.text}>
                      {l}
                    </Tx>
                  </View>
                </Tap>
              );
            })}
          </Lc>
          <Lc style={{ marginTop: 14, paddingHorizontal: 16 }}>
            {TYPES.map(([ic, title, sub], i) => (
              <Tap key={title} onPress={() => (PAY_TOPICS.has(title) ? router.push('/pay') : setStub(title))} label={title} scale={0.98}>
                <View style={{ height: 68, flexDirection: 'row', alignItems: 'center', gap: 14, borderTopWidth: i ? 1 : 0, borderTopColor: L.line }}>
                  <View style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: '#E4F6F0', alignItems: 'center', justifyContent: 'center' }}>
                    <Ico d={ICONS[ic]} size={20} c={L.tagBg} sw={1.7} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Tx size={16} w={600} ls={-0.01} c={L.text} lines={1}>
                      {title}
                    </Tx>
                    <Tx size={13} c={L.sec} style={{ marginTop: 2 }} lines={1}>
                      {sub}
                    </Tx>
                  </View>
                  <Ico d={P.next} size={16} c={L.ter} sw={2} />
                </View>
              </Tap>
            ))}
          </Lc>
        </Appear>
      </PullScroll>
      {/* Фин в углу, как в «Документах» и «Инфо»: с главной перетекает сюда (src/dk/finFlight.tsx) */}
      <AssistantFab />
      {stub ? <StubPage title={stub} onBack={() => setStub(null)} /> : null}
    </LightScreen>
  );
}
