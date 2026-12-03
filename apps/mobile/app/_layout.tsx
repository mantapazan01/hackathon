import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SessionProvider, useSession } from '../src/state/session';
import { gatewayUrl } from '../src/net/config';
import { FONT_FILES } from '../src/theme/fonts';
import { ToastHost } from '../src/ui/toast';
import { useAssistantAutoNav, useCaptureRootNav } from '../src/dk/assistant';

const PUSH = { animation: 'slide_from_right', gestureEnabled: true, fullScreenGestureEnabled: true } as const;
// лист поверх текущего экрана (итоговый макет «Чат поверх банка»): позади виден экран, затемнённый
const SHEET = { presentation: 'transparentModal', animation: 'fade', contentStyle: { backgroundColor: 'transparent' } } as const;

SplashScreen.preventAutoHideAsync().catch(() => undefined);

// Веб: сглаживание шрифтов как в макетах (-webkit-font-smoothing: antialiased), иначе текст на тёмном листе выглядит жирнее
if (Platform.OS === 'web') {
  const body = (globalThis as { document?: { body?: { style: { setProperty(k: string, v: string): void } } } }).document?.body;
  body?.style.setProperty('-webkit-font-smoothing', 'antialiased');
  body?.style.setProperty('-moz-osx-font-smoothing', 'grayscale');
  // как в приложении на iPhone: перетаскивание листает и закрывает экраны, а не выделяет текст
  // (поля ввода и тексты с selectable — например, IBAN — выделяются как обычно)
  body?.style.setProperty('user-select', 'none');
  body?.style.setProperty('-webkit-user-select', 'none');
  body?.style.setProperty('-webkit-tap-highlight-color', 'transparent');
}

export default function RootLayout() {
  const [loaded, fontError] = useFonts(FONT_FILES);
  // шрифты ждём не дольше 8 с: при медленной сети (туннель) или ошибке — системный шрифт, но не пустой экран
  const [fontTimeout, setFontTimeout] = useState(false);
  useEffect(() => {
    console.log(`[app] старт · шлюз ${gatewayUrl()}`);
    const t = setTimeout(() => setFontTimeout(true), 8000);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (fontError) console.warn(`[app] шрифты не загрузились: ${fontError.message}`);
  }, [fontError]);
  const fontsDone = loaded || !!fontError || fontTimeout;
  useEffect(() => {
    if (fontsDone) SplashScreen.hideAsync().catch(() => undefined);
  }, [fontsDone]);
  if (!fontsDone) return <View style={{ flex: 1, backgroundColor: '#03090A' }} />;
  const app = (
    <SessionProvider>
      <StatusBar style="light" />
      <Ready>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#03090A' }, animation: 'fade' }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="client-select" />
        <Stack.Screen name="home" />
        {/* помощник — лист снизу, закрывается «×» и смахиванием вниз (O-4) */}
        {/* чат — отдельный экран на весь экран, выезжает снизу; прозрачная подложка — чтобы при смахивании был виден банк */}
        {/* из шарика Фина (from=fin) системной анимации нет: чат сам раскрывается кругом из виджета и сворачивается в него */}
        <Stack.Screen
          name="chat"
          options={({ route }) => ({
            presentation: 'transparentModal',
            animation: (route.params as { from?: string } | undefined)?.from === 'fin' ? 'none' : 'slide_from_bottom',
            gestureEnabled: true,
            gestureDirection: 'vertical',
            contentStyle: { backgroundColor: 'transparent' },
          })}
        />
        <Stack.Screen name="passport/[turnId]" options={SHEET} />
        {/* «Платёж»: выбор «С Фином / Сам» — лист поверх банка; «Сам» — форма, выезжает снизу */}
        <Stack.Screen name="pay" options={SHEET} />
        <Stack.Screen name="pay-form" options={{ animation: 'slide_from_bottom', gestureEnabled: true, gestureDirection: 'vertical' }} />
        {/* экраны ответа и банка: назад — свайпом вправо с любого места, как в iOS */}
        <Stack.Screen name="review/[cardId]" options={PUSH} />
        <Stack.Screen name="sign/[cardId]" options={{ ...PUSH, gestureEnabled: false }} />
        <Stack.Screen name="route/[docId]" options={PUSH} />
        <Stack.Screen name="outlook/[turnId]" options={PUSH} />
        <Stack.Screen name="free/[turnId]" options={PUSH} />
        <Stack.Screen name="reconcile/[turnId]" options={PUSH} />
        <Stack.Screen name="document/[turnId]" options={PUSH} />
        <Stack.Screen name="cushion" options={SHEET} />
        <Stack.Screen name="notice" options={SHEET} />
        {/* банк: свой стек с общим нижним меню (app/bank/_layout) */}
        <Stack.Screen name="bank" />
        <Stack.Screen name="doc/[id]" options={PUSH} />
        <Stack.Screen name="profile" options={PUSH} />
        <Stack.Screen name="journal" options={PUSH} />
      </Stack>
      </Ready>
      <ToastHost />
    </SessionProvider>
  );
  // корень жестов: свайп подписи ведёт сам телефон (react-native-gesture-handler), без участия JS
  if (Platform.OS !== 'web')
    return (
      <GestureHandlerRootView style={{ flex: 1 }}>
        <SafeAreaProvider>{app}</SafeAreaProvider>
      </GestureHandlerRootView>
    );
  // Веб-клиент: та же вёрстка в рамке телефона 390 × 844 (tz/04, раздел 1)
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
    <SafeAreaProvider>
      <View style={{ flex: 1, backgroundColor: '#0A0D0C', alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: 390, height: 844, maxHeight: '100%', borderRadius: 44, overflow: 'hidden', backgroundColor: '#03090A' }}>{app}</View>
      </View>
    </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/** Экраны появляются после попытки восстановить сессию — без мигания пустых экранов. */
function Ready({ children }: { children: React.ReactNode }) {
  const { ready, chat } = useSession();
  useCaptureRootNav();
  // ответы помощника открывают свои экраны (черновик → «Проверка», прогноз → «Прогноз») с любого экрана
  useAssistantAutoNav(chat);
  if (!ready) return <View style={{ flex: 1, backgroundColor: '#03090A' }} />;
  return <>{children}</>;
}
