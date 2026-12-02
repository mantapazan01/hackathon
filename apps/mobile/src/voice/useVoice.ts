/**
 * Голосовой ввод (N4) на iPhone: запись на устройстве (WAV, 16 кГц, моно — без сжатия, чтобы Mac читал её без ffmpeg),
 * распознавание на Mac через шлюз (POST …/voice → сервер речи :4030). Получившийся текст уходит помощнику обычным
 * сообщением с source "voice". Голосом подтвердить платёж нельзя (tz/03, TXT-VOICE-NO-CONFIRM) — это решает шлюз.
 */
import { AudioQuality, IOSOutputFormat, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder, useAudioRecorderState, type RecordingOptions } from 'expo-audio';
import * as Haptics from 'expo-haptics';
import { useCallback, useRef, useState } from 'react';
import { api } from '../net/gateway';
import { useSession } from '../state/session';

export type VoicePhase = 'idle' | 'rec' | 'busy';

const WAV: RecordingOptions = {
  extension: '.wav',
  sampleRate: 16000,
  numberOfChannels: 1,
  bitRate: 256000,
  isMeteringEnabled: true,
  ios: { extension: '.wav', outputFormat: IOSOutputFormat.LINEARPCM, audioQuality: AudioQuality.HIGH, linearPCMBitDepth: 16, linearPCMIsBigEndian: false, linearPCMIsFloat: false },
  android: { extension: '.wav', outputFormat: 'default', audioEncoder: 'default' },
  web: {},
};
const MAX_MS = 30000; // дольше — фраза для помощника слишком длинная

/** Файл записи → base64 (без лишних библиотек: fetch по file:// и FileReader). */
async function fileBase64(uri: string): Promise<string> {
  const blob = await (await fetch(uri)).blob();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(new Error('read'));
    r.readAsDataURL(blob);
  });
}

export function useVoice() {
  const { session } = useSession();
  const recorder = useAudioRecorder(WAV);
  const st = useAudioRecorderState(recorder, 80);
  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stopRef = useRef<() => Promise<string | null>>(async () => null);

  const start = useCallback(async () => {
    setError(null);
    const p = await requestRecordingPermissionsAsync().catch(() => ({ granted: false }));
    if (!p.granted) {
      setError('Нет доступа к микрофону. Разрешите его в настройках iPhone для Expo Go');
      return false;
    }
    try {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      setPhase('rec');
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void stopRef.current(), MAX_MS);
      return true;
    } catch {
      setError('Микрофон не запустился. Попробуйте ещё раз');
      setPhase('idle');
      return false;
    }
  }, [recorder]);

  /** Закончить запись и распознать: текст или null (тишина, ошибка). */
  const stop = useCallback(async (): Promise<string | null> => {
    clearTimeout(timer.current);
    if (!recorder.getStatus().isRecording) return null;
    setPhase('busy');
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => undefined);
      const uri = recorder.uri;
      if (!uri || !session) throw new Error('no_file');
      const { text } = await api.voice(session.sessionId, await fileBase64(uri));
      setPhase('idle');
      if (!text) {
        setError('Не расслышал. Скажите ещё раз, ближе к микрофону');
        return null;
      }
      return text;
    } catch {
      setPhase('idle');
      setError('Распознавание недоступно. Напишите текстом');
      return null;
    }
  }, [recorder, session]);
  stopRef.current = stop;

  /** Отменить запись без распознавания. */
  const cancel = useCallback(async () => {
    clearTimeout(timer.current);
    if (recorder.getStatus().isRecording) await recorder.stop().catch(() => undefined);
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => undefined);
    setPhase('idle');
  }, [recorder]);

  // громкость: metering в дБ (−160…0) → 0…1
  const level = st.metering === undefined ? 0 : Math.max(0, Math.min(1, (st.metering + 55) / 50));
  return { supported: true, phase, ms: st.durationMillis ?? 0, level, error, clearError: () => setError(null), start, stop, cancel };
}
