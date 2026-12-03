/**
 * Банк · Контрагенты (вкладка «Инфо»), в стиле главной: тёмная бирюзовая шапка — строка клиента, «Контрагенты»,
 * «Счета проверены помощником» и две плитки: сколько получателей и сколько счетов с ошибкой. Ниже — белые
 * карточки: знак проверки (✓ мятный / ! коралловый), название, УНП и число платежей, метка итога проверки,
 * счёт по группам в светлой плашке и строка «Спросить Фина» (намерение CP_INFO).
 */
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { formatIbanGrouped, plural } from '@app/shared';
import { Appear, Gl, Ico, P, Skel, Tap, Tx } from '../../src/dk/kit';
import { PullScroll } from '../../src/dk/pull';
import { AssistantFab, L, Lc, LightScreen, TEAL, Tag } from '../../src/dk/light';
import { BankHero, HeroRound } from '../../src/dk/bankHero';
import { Fin } from '../../src/dk/fin';
import { api } from '../../src/net/gateway';
import { useSession } from '../../src/state/session';
import { useAskFin } from '../../src/dk/assistant';
import { toast } from '../../src/ui/toast';

type Cp = Awaited<ReturnType<typeof api.counterparties>>[number];
const SEARCH_ICON = ['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'M20 20l-4-4'];
const BANK_ICON = ['M4 10h16', 'M12 4l8 4H4z', 'M6 10v7', 'M10 10v7', 'M14 10v7', 'M18 10v7', 'M4 20h16'];

export default function Parties() {
  const { session } = useSession();
  const askFin = useAskFin();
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
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );
  const bad = (list ?? []).filter((c) => !c.ibanValid).length;
  const ask = (c: Cp) => askFin(`Проверь ${c.name}`, { source: 'quick_action', payload: { intent: 'CP_INFO', nlu: { counterparty: c.name } } });

  return (
    <LightScreen>
      <PullScroll onRefresh={load} tint={TEAL[0]} contentContainerStyle={{ paddingBottom: 160 }}>
        <BankHero title="Контрагенты" sub="Счета проверены помощником" right={<HeroRound icon={SEARCH_ICON} label="Поиск" onPress={() => toast()} />}>
          <View style={{ paddingHorizontal: 20, marginTop: 20, flexDirection: 'row', gap: 8 }}>
            <Gl r={20} style={{ flex: 1, height: 70, paddingHorizontal: 14, justifyContent: 'center', alignItems: 'center' }}>
              <Tx size={26} w={600} ls={-0.03} c="#fff" center>
                {list ? String(list.length) : '—'}
              </Tx>
              <Tx size={12} c="rgba(255,255,255,.62)" center>
                {plural(list?.length ?? 0, 'получатель', 'получателя', 'получателей')}
              </Tx>
            </Gl>
            <Gl r={20} style={{ flex: 1, height: 70, paddingHorizontal: 14, justifyContent: 'center', alignItems: 'center' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Tx size={26} w={600} ls={-0.03} c={bad ? '#FF9A86' : '#8FF2DC'} center>
                  {list ? String(bad) : '—'}
                </Tx>
                {list && !bad ? <Ico d={P.check} size={16} c="#8FF2DC" sw={2.4} /> : null}
              </View>
              <Tx size={12} c="rgba(255,255,255,.62)" center>
                {bad ? `${plural(bad, 'счёт', 'счёта', 'счетов')} с ошибкой` : 'ошибок в счетах'}
              </Tx>
            </Gl>
          </View>
        </BankHero>

        <Appear style={{ paddingHorizontal: 20, marginTop: 18 }}>
          {(list ?? []).map((c) => (
            <Tap key={c.counterpartyId} onPress={() => ask(c)} label={`${c.name}: спросить Фина`} scale={0.98} style={{ marginBottom: 12 }}>
              <Lc r={24} style={{ paddingTop: 16, paddingHorizontal: 16, paddingBottom: 6 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: c.ibanValid ? 'rgba(23,165,124,.12)' : 'rgba(226,85,61,.12)', alignItems: 'center', justifyContent: 'center' }}>
                    <Ico d={c.ibanValid ? P.check : ['M12 7v6', 'M12 17h.01']} size={20} c={c.ibanValid ? L.ok : '#E2553D'} sw={2.4} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Tx size={18} w={600} ls={-0.02} c={L.text} lines={1}>
                      {c.name}
                    </Tx>
                    <Tx size={13} c={L.sec} style={{ marginTop: 2 }} lines={1}>
                      УНП {c.unp}
                      {c.paymentsCount ? ` · ${c.paymentsCount} ${plural(c.paymentsCount, 'платёж', 'платежа', 'платежей')}` : ''}
                    </Tx>
                  </View>
                </View>
                {/* счёт: группами по 4, в светлой плашке; ошибка — коралловая рамка */}
                <View style={{ marginTop: 14, height: 46, borderRadius: 14, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: c.ibanValid ? 'rgba(22,24,26,.04)' : 'rgba(226,85,61,.06)', borderWidth: c.ibanValid ? 0 : 1, borderColor: 'rgba(226,85,61,.35)' }}>
                  <Ico d={BANK_ICON} size={15} c={L.ter} sw={1.7} />
                  <Tx size={13} w={500} c={c.ibanValid ? L.text : '#A1301C'} lines={1} style={{ flex: 1, fontVariant: ['tabular-nums'] }}>
                    {formatIbanGrouped(c.account)}
                  </Tx>
                </View>
                {/* итог проверки слева, вопрос Фину справа */}
                <View style={{ marginTop: 6, height: 48, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Tag text={c.ibanValid ? 'Счёт проверен' : 'Ошибка в номере счёта'} kind={c.ibanValid ? 'accent' : 'bad'} />
                  <View style={{ flex: 1 }} />
                  <Fin size={22} still />
                  <Tx size={14} w={500} c="#0E6B60">
                    {c.ibanValid ? 'Спросить Фина' : 'Разобраться'}
                  </Tx>
                  <Ico d={P.next} size={14} c={L.cap} sw={2} />
                </View>
              </Lc>
            </Tap>
          ))}
          {!list ? [0, 1, 2].map((i) => <Skel key={`s${i}`} w="100%" h={176} r={24} style={{ marginBottom: 12, backgroundColor: 'rgba(255,255,255,.6)' }} />) : null}
        </Appear>
      </PullScroll>
      <AssistantFab />
    </LightScreen>
  );
}
