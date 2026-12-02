/** Веб-сборка (проектор): голосовой ввод — на iPhone; здесь микрофон только подсказывает это. */
import { useState } from 'react';
import type { VoicePhase } from './useVoice';

export function useVoice() {
  const [error, setError] = useState<string | null>(null);
  return {
    supported: false,
    phase: 'idle' as VoicePhase,
    ms: 0,
    level: 0,
    error,
    clearError: () => setError(null),
    start: async () => {
      setError('Голосовой ввод — в приложении на iPhone');
      return false;
    },
    stop: async (): Promise<string | null> => null,
    cancel: async () => undefined,
  };
}
