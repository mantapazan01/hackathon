/**
 * Разделы банка («Главная», «Документы», «Создать», «Продукты», «Инфо») — вкладки под одним нижним меню.
 * Вкладки, а не стек: переход в раздел (меню, «Все ›», «Уведомления») не копит экраны, открытый раздел
 * остаётся в памяти и появляется сразу. Меню не пересоздаётся — капля перетекает к новому пункту.
 */
import { Redirect, Tabs } from 'expo-router';
import RA from 'react-native-reanimated';
import { useDepth } from '../../src/dk/morph';
import { FinFlight } from '../../src/dk/finFlight';
import { DarkNav, L, type BankSection } from '../../src/dk/light';
import { useSession } from '../../src/state/session';

const SECTION: Record<string, BankSection> = { index: 'home', docs: 'docs', create: 'create', products: 'products', parties: 'parties' };

export default function BankLayout() {
  const { session } = useSession();
  // чат раскрывается из виджета — раздел под ним отступает вглубь (src/dk/morph.tsx)
  const depth = useDepth();
  // без сессии (сброс стенда, новый клиент, открыли ссылку на раздел) — выбор клиента, а не пустой банк
  if (!session) return <Redirect href="/client-select" />;
  return (
    <RA.View style={[{ flex: 1, overflow: 'hidden' }, depth]}>
    <Tabs
      tabBar={({ state }) => <DarkNav active={SECTION[state.routes[state.index]?.name] ?? 'home'} />}
      screenOptions={{ headerShown: false, animation: 'fade', sceneStyle: { backgroundColor: L.bg } }}
    >
      <Tabs.Screen name="index" />
      <Tabs.Screen name="docs" />
      <Tabs.Screen name="create" />
      <Tabs.Screen name="products" />
      <Tabs.Screen name="parties" />
    </Tabs>
    {/* Фин перетекает между разделами: с плашки главной в угол «Документов» и «Инфо» и обратно */}
    <FinFlight />
    </RA.View>
  );
}
