/**
 * Виден ли экран прямо сейчас: он в фокусе навигации и приложение не свёрнуто. Бесконечные анимации
 * (сияние шапки, ореол и покачивание Фина, дыхание точек) крутятся только тогда — разделы, которые лежат
 * под чатом, под листом или соседней страницей пейджера, стоят на паузе. Иначе телефон греется впустую.
 */
import { useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

export function useActive(): boolean {
  // с первого кадра: заранее подготовленная соседняя вкладка не в фокусе — её анимации не стартуют
  const focused = useIsFocused();
  const [fg, setFg] = useState(AppState.currentState !== 'background');
  useEffect(() => {
    const s = AppState.addEventListener('change', (st) => setFg(st === 'active'));
    return () => s.remove();
  }, []);
  return focused && fg;
}
