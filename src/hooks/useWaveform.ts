import { useEffect, useState } from "react";
import { desktop } from "../infrastructure/desktop";
import type { WaveformData } from "../shared/contracts";

export function useWaveform(id: string | undefined, enabled: boolean) {
  const [result, setResult] = useState<{
    id: string;
    data: WaveformData;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!id || !enabled) {
      setLoading(false);
      return;
    }
    if (result?.id === id) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    void desktop
      .waveform(id)
      .then((data) => {
        if (!cancelled) setResult({ id, data });
      })
      .catch((reason) => {
        if (!cancelled) setError(String(reason));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id, enabled, result?.id]);
  return {
    data: result && result.id === id ? result.data : null,
    loading,
    error,
  };
}
