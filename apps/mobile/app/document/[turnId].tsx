/**
 * Документ Фина (макет команды «Документ», Q-42): шапка с названием и пилюлей отпечатка, строка сверки с журналом,
 * белые страницы (листаются вбок), «1 / 2», «Поделиться» и «Сохранить» (PDF собирается на устройстве).
 * Отпечаток проверяется здесь же: хэш пересчитывается из содержимого и сравнивается с записью журнала `document.built`.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import { documentHash, paginate } from '@app/shared';
import { blockOf } from '../../src/dk/assistant';
import { C, Gl, Header, Ico, Pill, Screen, Tap, Tx, useFrame } from '../../src/dk/kit';
import { DocPage, PAGE_H, PAGE_W } from '../../src/dk/docpage';
import { sharePdf } from '../../src/dk/docpdf';
import { api } from '../../src/net/gateway';
import { useSession } from '../../src/state/session';
import { ICONS } from '../../src/theme/icons';
import { toast } from '../../src/ui/toast';

type Check = 'checking' | 'ok' | 'mismatch' | 'offline';

export default function DocumentView() {
  const { turnId } = useLocalSearchParams<{ turnId: string }>();
  const { chat } = useSession();
  const { dy, bottom } = useFrame();
  const { width } = useWindowDimensions();
  const turn = chat.turns.find((t) => t.turnId === turnId) ?? null;
  const d = blockOf(turn, 'document');
  const [page, setPage] = useState(0);
  const [check, setCheck] = useState<Check>('checking');
  const [busy, setBusy] = useState(false);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/bank'));

  useEffect(() => {
    if (!d) return;
    let alive = true;
    const local = documentHash(d.content);
    if (local !== d.hash) {
      setCheck('mismatch');
      return;
    }
    api
      .docEntry(d.journalSeq)
      .then((e) => alive && setCheck(e?.payload.hash === local ? 'ok' : 'mismatch'))
      .catch(() => alive && setCheck('offline'));
    return () => {
      alive = false;
    };
  }, [d]);

  if (!turn || !d) return <Screen />;
  const pages = paginate(d.content);
  const scale = Math.min(1, (width - 40) / PAGE_W);
  const pw = PAGE_W * scale;
  const share = async (title: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await sharePdf(d, title);
      if (r === 'unavailable') toast('На этом устройстве меню «Поделиться» недоступно');
    } catch {
      toast('PDF не собрался — попробуйте ещё раз');
    } finally {
      setBusy(false);
    }
  };
  const checkText =
    check === 'ok'
      ? `Отпечаток совпадает с записью журнала № ${d.journalSeq}`
      : check === 'mismatch'
        ? 'Отпечаток не совпадает с журналом — документ изменён'
        : check === 'offline'
          ? `Журнал недоступен — отпечаток проверен по содержимому, запись № ${d.journalSeq}`
          : 'Сверяю отпечаток с журналом…';
  return (
    <Screen>
      <Header
        title={d.content.title.replace(/ \d{4}$/, "")}
        onBack={back}
        right={
          <Tap onPress={() => router.push('/journal')} label={`Отпечаток ${d.fingerprint}, открыть журнал`} scale={0.95}>
            <Pill dot={check === 'mismatch' ? C.coral : C.mint}>{d.fingerprint}</Pill>
          </Tap>
        }
      />
      <View style={{ position: 'absolute', left: 20, right: 20, top: 110 + dy, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Ico d={check === 'mismatch' ? ICONS.warn : ICONS.check} size={14} c={check === 'mismatch' ? C.coral : check === 'ok' ? C.mint : C.ter} sw={2.2} />
        <Tx size={13} c={check === 'mismatch' ? C.coral : C.sec} lines={1} style={{ flex: 1 }}>
          {checkText}
        </Tx>
      </View>
      <ScrollView
        horizontal
        pagingEnabled={false}
        snapToInterval={pw + 12}
        decelerationRate="fast"
        showsHorizontalScrollIndicator={false}
        style={{ position: 'absolute', left: 0, right: 0, top: 140 + dy, height: PAGE_H * scale + 4 }}
        contentContainerStyle={{ paddingHorizontal: 20, gap: 12 }}
        onScroll={(e) => setPage(Math.max(0, Math.min(pages.length - 1, Math.round(e.nativeEvent.contentOffset.x / (pw + 12)))))}
        scrollEventThrottle={32}
      >
        {pages.map((secs, i) => (
          <DocPage key={i} doc={d} sections={secs} index={i} count={pages.length} scale={scale} />
        ))}
      </ScrollView>
      <Tx size={13} c={C.ter} center style={{ position: 'absolute', left: 0, right: 0, top: 150 + dy + PAGE_H * scale }}>
        {page + 1} / {pages.length}
      </Tx>
      <View style={{ position: 'absolute', left: 20, right: 20, bottom: bottom + 18, flexDirection: 'row', gap: 10 }}>
        <Tap onPress={() => void share(d.content.title)} label="Поделиться PDF" scale={0.97} style={{ flex: 1 }} disabled={busy}>
          <View style={{ height: 58, borderRadius: 29, backgroundColor: '#fff', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            <Ico d={ICONS.share} size={18} c={C.ink} sw={2} />
            <Tx size={16} w={600} c={C.ink}>
              {busy ? 'Собираю PDF…' : 'Поделиться'}
            </Tx>
          </View>
        </Tap>
        <Tap onPress={() => void share('Сохранить PDF')} label="Сохранить PDF" scale={0.97} disabled={busy}>
          <Gl r={29} style={{ height: 58, paddingHorizontal: 22, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Ico d={ICONS.doc} size={18} sw={1.8} />
            <Tx size={16} w={500}>
              Сохранить
            </Tx>
          </Gl>
        </Tap>
      </View>
    </Screen>
  );
}
