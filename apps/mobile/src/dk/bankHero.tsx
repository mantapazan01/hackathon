/**
 * Тёмная бирюзовая шапка раздела банка — та же, что на главной: строка клиента «ИП … ⌄» (смена клиента)
 * в той же точке экрана (при переходе по меню имя не прыгает), кнопки справа, заголовок раздела и содержимое
 * шапки (крупная сумма, фильтры). Шапка — часть ленты: уезжает вверх вместе с содержимым, а при потягивании
 * вниз тянется без стыка (PullSeam). Фон растягивается по содержимому.
 */
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { Gl, Ico, Tap, Tx, shortName, useFrame } from './kit';
import { TEAL, TealFill } from './light';
import { PullSeam } from './pull';
import { useSession } from '../state/session';

export function BankHero({ title, sub, right, children }: { title: string; sub?: ReactNode; right?: ReactNode; children?: ReactNode }) {
  const { session, logout } = useSession();
  const { dy } = useFrame();
  const name = session ? shortName(session.clientName, true) : '';
  const letter = (name.replace(/^ИП\s+/, '')[0] ?? 'И').toUpperCase();
  return (
    // фон растягивается по содержимому шапки сам — без замера, поэтому не отстаёт, когда подгрузились данные
    <View style={{ paddingTop: 56 + dy, paddingBottom: 24 }}>
      <View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, borderBottomLeftRadius: 34, borderBottomRightRadius: 34, shadowColor: '#06282C', shadowOpacity: 0.3, shadowRadius: 22, shadowOffset: { width: 0, height: 20 } }}>
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: -800, height: 801, backgroundColor: TEAL[0] }} />
        <TealFill radius={[0, 0, 34, 34]} cx={0.86} cy={0.22} live />
        <PullSeam tint={TEAL[0]} />
      </View>
      <View>
        <View style={{ paddingHorizontal: 20, height: 44, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Tap onPress={() => void logout().then(() => router.replace('/client-select'))} label="Сменить клиента" scale={1} style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(255,255,255,.16)', alignItems: 'center', justifyContent: 'center', borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,.6)' }}>
                <Tx size={15} w={600} c="#fff">
                  {letter}
                </Tx>
              </View>
              <Tx size={15} w={600} ls={0.03} c="#fff" lines={1}>
                {name.toUpperCase()}
              </Tx>
              <Ico d={['M6 9l6 6 6-6']} size={16} c="rgba(255,255,255,.7)" sw={2} />
            </View>
          </Tap>
          {right}
        </View>
        {/* заголовок раздела — по центру, как сумма на главной */}
        <View style={{ paddingHorizontal: 20, marginTop: 22, alignItems: 'center' }}>
          <Tx size={34} w={600} ls={-0.035} lh={1.05} c="#fff" center>
            {title}
          </Tx>
          {sub ? (
            <Tx size={15} c="rgba(255,255,255,.62)" center style={{ marginTop: 6 }}>
              {sub}
            </Tx>
          ) : null}
        </View>
        {children}
      </View>
    </View>
  );
}

/** Круглая стеклянная кнопка 44 в шапке (фильтр, поиск). */
export function HeroRound({ icon, label, onPress }: { icon: string[]; label: string; onPress?: () => void }) {
  return (
    <Tap onPress={onPress} label={label} scale={0.92}>
      <Gl r={22} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
        <Ico d={icon} size={20} c="#fff" sw={1.8} />
      </Gl>
    </Tap>
  );
}

/** Чип фильтра на тёмной шапке: выбранный — белый, остальные — стекло; число справа (на подпись · 3). */
export function HeroChip({ label, n, on, onPress }: { label: string; n?: number; on: boolean; onPress: () => void }) {
  const body = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Tx size={14} w={500} c={on ? '#0B2A2D' : '#fff'}>
        {label}
      </Tx>
      {n ? (
        <View style={{ minWidth: 20, height: 20, paddingHorizontal: 6, borderRadius: 10, backgroundColor: on ? '#0E4C52' : 'rgba(87,230,196,.22)', alignItems: 'center', justifyContent: 'center' }}>
          <Tx size={11} w={600} c={on ? '#fff' : '#8FF2DC'}>
            {n > 99 ? '99+' : String(n)}
          </Tx>
        </View>
      ) : null}
    </View>
  );
  return (
    <Tap onPress={onPress} label={n ? `${label}, ${n}` : label} scale={0.95}>
      {on ? (
        <View style={{ height: 38, paddingHorizontal: 16, borderRadius: 19, backgroundColor: '#fff', justifyContent: 'center' }}>{body}</View>
      ) : (
        <Gl r={19} style={{ height: 38, paddingHorizontal: 16, justifyContent: 'center' }}>
          {body}
        </Gl>
      )}
    </Tap>
  );
}
