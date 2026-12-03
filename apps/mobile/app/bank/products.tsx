/**
 * Банк · Продукты и сервисы (tz/20 O-7, макет 05 в стиле итогового дизайна). Статический раздел:
 * бирюзовая шапка «Проверка контрагента» с пилюлей «Проверю ООО «Бета» перед платежом» (намерение CP_INFO — фраза
 * уходит помощнику), белые плитки на краю шапки, «Обслуживание», «Сервисы для бизнеса». Остальные пункты — заглушка.
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { C, Gl, Ico, P, Appear, Tap, Tx } from '../../src/dk/kit';
import { AssistantFab, L, Lc, LightScreen, TEAL, Tag, TealHero } from '../../src/dk/light';
import { PullScroll } from '../../src/dk/pull';
import { StubPage } from '../../src/dk/stub';
import { useSession } from '../../src/state/session';
import { ICONS } from '../../src/theme/icons';
import { useAskFin } from '../../src/dk/assistant';
import { Fin } from '../../src/dk/fin';

const CHECK = 'Проверю ООО «Бета» перед платежом';
const SEAM: Array<[string, string]> = [
  ['pig', 'Депозиты'],
  ['credit', 'Кредиты'],
  ['card', 'Карты'],
  ['plane', 'Заявка'],
];
const SERVICE: Array<[string, string]> = [
  ['leaf', 'Новый счёт'],
  ['box', 'Пакеты услуг'],
  ['docs', 'Выдача справки'],
];
const BUSINESS: Array<[string, string, string, string]> = [
  ['users', 'Зарплатный проект', 'Зачисляйте зарплату на выгодных условиях', 'Подключено'],
  ['terminal', 'Эквайринг', 'Решение для приёма платежей', ''],
];

export default function Products() {
  const { session } = useSession();
  const askFin = useAskFin();
  const [stub, setStub] = useState<string | null>(null);
  if (!session) return <LightScreen />;
  const ask = () => {
    askFin(CHECK, { source: 'quick_action', payload: { intent: 'CP_INFO', nlu: { counterparty: 'Бета' } } });
  };

  return (
    <LightScreen>
      {/* раздел статический: потягивание — тот же жест, что на главной (данных для обновления нет) */}
      <PullScroll onRefresh={() => Promise.resolve()} tint={TEAL[0]} contentContainerStyle={{ paddingBottom: 160 }}>
        <TealHero style={{ paddingBottom: 76 }}>
          <View>
            <Tx size={32} w={600} ls={-0.035} lh={1.05} c="#fff" lines={1} center>
              Продукты и сервисы
            </Tx>
            <View style={{ alignItems: 'center', marginTop: 24 }}>
              <Gl r={30} style={{ width: 60, height: 60, alignItems: 'center', justifyContent: 'center' }}>
                <Ico d={ICONS.mag} size={28} c="#fff" sw={1.6} />
              </Gl>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 }}>
                <Tx size={24} w={600} ls={-0.025} c="#fff">
                  Проверка контрагента
                </Tx>
                <View style={{ height: 20, borderRadius: 10, paddingHorizontal: 8, backgroundColor: '#fff', justifyContent: 'center' }}>
                  <Tx size={11} w={600} c={C.ink}>
                    Хит
                  </Tx>
                </View>
              </View>
              <Tx size={14} c="rgba(255,255,255,.66)" style={{ marginTop: 4 }}>
                Проверяйте, а не рискуйте
              </Tx>
            </View>
          </View>
          <Tap onPress={ask} label={CHECK} scale={0.96} style={{ alignSelf: 'center', marginTop: 16 }}>
            <Gl r={20} style={{ height: 40, paddingLeft: 8, paddingRight: 7, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Fin size={26} />
              <Tx size={14} c="#fff" lines={1}>
                {CHECK}
              </Tx>
              <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' }}>
                <Ico d={P.next} size={14} c={C.ink} sw={2.4} />
              </View>
            </Gl>
          </Tap>
        </TealHero>

        <Appear style={{ paddingHorizontal: 20 }}>
          {/* белые плитки на краю шапки: четыре равные, значок и подпись по центру */}
          <View style={{ flexDirection: 'row', gap: 8, marginTop: -46 }}>
            {SEAM.map(([ic, l]) => (
              <Tap key={l} onPress={() => setStub(l)} label={l} scale={0.94} style={{ flex: 1 }}>
                <View style={styles.seamTile}>
                  <View style={styles.tileIcon}>
                    <Ico d={ICONS[ic]} size={19} c={L.tagBg} sw={1.7} />
                  </View>
                  <Tx size={13} w={600} c={L.text} lines={1} center>
                    {l}
                  </Tx>
                </View>
              </Tap>
            ))}
          </View>
          <Lc style={{ marginTop: 14, padding: 12 }}>
            <Tx size={13} w={500} c={L.sec} style={{ marginTop: 2, marginHorizontal: 4, marginBottom: 10 }}>
              Обслуживание
            </Tx>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {SERVICE.map(([ic, l]) => (
                <Tap key={l} onPress={() => setStub(l)} label={l} scale={0.95} style={{ flex: 1 }}>
                  <View style={styles.tile}>
                    <Tx size={14} w={600} lh={1.2} c={L.text}>
                      {l}
                    </Tx>
                    <View style={{ alignSelf: 'flex-end' }}>
                      <Ico d={ICONS[ic]} size={24} c={L.tagBg} sw={1.5} />
                    </View>
                  </View>
                </Tap>
              ))}
            </View>
          </Lc>
          <Lc style={{ marginTop: 14, paddingTop: 12, paddingHorizontal: 16, paddingBottom: 2 }}>
            <Tx size={13} w={500} c={L.sec} style={{ marginBottom: 4 }}>
              Сервисы для бизнеса
            </Tx>
            {BUSINESS.map(([ic, t, sub, tag], i) => (
              <Tap key={t} onPress={() => setStub(t)} label={t} scale={0.98}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 66, paddingVertical: 8, borderTopWidth: i ? 1 : 0, borderTopColor: L.line }}>
                  <View style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: '#E4F6F0', alignItems: 'center', justifyContent: 'center' }}>
                    <Ico d={ICONS[ic]} size={20} c={L.tagBg} sw={1.6} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Tx size={16} w={600} ls={-0.01} c={L.text}>
                      {t}
                    </Tx>
                    <Tx size={13} c={L.sec} lh={1.3}>
                      {sub}
                    </Tx>
                    {tag ? (
                      <View style={{ alignSelf: 'flex-start', marginTop: 6 }}>
                        <Tag text={tag} kind="accent" />
                      </View>
                    ) : null}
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

const styles = StyleSheet.create({
  // плитки на краю шапки — сплошные белые (полупрозрачная карточка на бирюзе становится серой)
  seamTile: { height: 92, borderRadius: 22, backgroundColor: '#fff', paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center', gap: 9, shadowColor: '#183048', shadowOpacity: 0.14, shadowRadius: 18, shadowOffset: { width: 0, height: 12 } },
  tileIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: '#E4F6F0', alignItems: 'center', justifyContent: 'center' },
  tile: { height: 96, borderRadius: 18, paddingVertical: 12, paddingHorizontal: 10, justifyContent: 'space-between', backgroundColor: 'rgba(22,24,26,.04)' },
});
