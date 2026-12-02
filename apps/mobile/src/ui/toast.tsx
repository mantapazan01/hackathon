/**
 * Всплывающая плашка сверху (как системные уведомления iOS): стекло, пружина, сама исчезает через 2,2 с.
 * Нужна кнопкам-заглушкам прототипа: нажатие всегда даёт ответ, а не «мёртвую» кнопку.
 * Текст заглушки — из ТЗ (tz/04, раздел 2): «В прототипе раздел не реализован».
 */
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Animated, Platform, View } from 'react-native';
import { Glass, Icon, T, useFrame } from './base';

export const STUB_TEXT = 'В прототипе раздел не реализован';

type Listener = (text: string) => void;
const listeners = new Set<Listener>();

/** Показать плашку. Можно звать из любого места. */
export function toast(text: string = STUB_TEXT) {
  for (const l of listeners) l(text);
}

const ND = Platform.OS !== 'web';

export function ToastHost() {
  const { top } = useFrame();
  const [text, setText] = useState<string | null>(null);
  const y = useRef(new Animated.Value(-120)).current;
  const o = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const l: Listener = (t) => {
      if (timer.current) clearTimeout(timer.current);
      setText(t);
      if (Platform.OS !== 'web') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      y.setValue(-120);
      Animated.parallel([
        Animated.spring(y, { toValue: 0, damping: 18, stiffness: 220, mass: 0.9, useNativeDriver: ND }),
        Animated.timing(o, { toValue: 1, duration: 160, useNativeDriver: ND }),
      ]).start();
      timer.current = setTimeout(() => {
        Animated.parallel([
          Animated.timing(y, { toValue: -120, duration: 260, useNativeDriver: ND }),
          Animated.timing(o, { toValue: 0, duration: 220, useNativeDriver: ND }),
        ]).start(() => setText(null));
      }, 2200);
    };
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, [o, y]);

  if (!text) return null;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 10 + top, alignItems: 'center', zIndex: 100 }}>
      <Animated.View style={{ transform: [{ translateY: y }], opacity: o }}>
        {/* плотное тёмное стекло: плашка не должна сливаться с шапкой под ней */}
        <Glass variant="g2" radius={22} style={{ height: 44, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(20,27,23,.95)', shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 18, shadowOffset: { width: 0, height: 8 } }}>
          <Icon name="info" size={17} width={1.8} />
          <T size={14} w="medium">
            {text}
          </T>
        </Glass>
      </Animated.View>
    </View>
  );
}
