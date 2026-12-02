/**
 * Адрес шлюза. По умолчанию только локальная сеть (tz/20 правило 2): 127.0.0.1 или адрес Mac в Wi-Fi.
 * Порядок: в Expo Go — хост Metro (тот самый Mac, с которого телефон загрузил приложение; переживает смену сети)
 * → EXPO_PUBLIC_GATEWAY_URL → в вебе хост страницы → 127.0.0.1.
 * Режим туннеля (pnpm dev:tunnel, только для разработки): Metro открыт по https-имени без порта — тогда шлюз и
 * регистрация ключа идут через прокси Metro (/__gw, /__bankd, см. apps/mobile/metro.config.js).
 */
import Constants from 'expo-constants';
import { Platform } from 'react-native';

function metroHost(): { host: string; port: string | undefined } | null {
  if (Platform.OS === 'web') return null;
  const hostUri = Constants.expoConfig?.hostUri ?? (Constants as unknown as { manifest2?: { extra?: { expoGo?: { debuggerHost?: string } } } }).manifest2?.extra?.expoGo?.debuggerHost;
  if (!hostUri) return null;
  const [host, port] = hostUri.split(':');
  return host ? { host, port } : null;
}

/** Телефон открыл приложение через туннель: имя хоста, а не адрес в локальной сети. */
function tunnelHost(): string | null {
  const m = metroHost();
  if (!m) return null;
  const local = /^(\d{1,3}\.){3}\d{1,3}$/.test(m.host) || m.host === 'localhost' || m.host.endsWith('.local');
  return local ? null : m.host;
}

export function gatewayUrl(): string {
  const t = tunnelHost();
  if (t) return `https://${t}/__gw`;
  const m = metroHost();
  if (m) return `http://${m.host}:4020`;
  const env = process.env.EXPO_PUBLIC_GATEWAY_URL;
  if (env) return env.replace(/\/$/, '');
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.hostname) return `http://${window.location.hostname}:4020`;
  return 'http://127.0.0.1:4020';
}

/** Адрес банка для регистрации ключа: в туннеле — через прокси Metro, иначе тот, что сообщил шлюз. */
export function bankDirectUrl(fromGateway: string): string {
  const t = tunnelHost();
  return t ? `https://${t}/__bankd` : fromGateway;
}
