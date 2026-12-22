const causes = {
  rate: 'Google limited the number of searches.',
  redirect: 'Google redirected the search.',
  denied: 'Google declined the search.',
  consent: 'Google requested consent.',
  challenge: 'Google requested verification.',
  unknown: 'Google Flights is unavailable.',
};
export type PauseReason = keyof typeof causes;
export interface SearchPause {
  until: number;
  reason: PauseReason;
}
export function activePause(value: unknown): SearchPause | undefined {
  if (
    !value ||
    typeof value !== 'object' ||
    !('until' in value) ||
    typeof value.until !== 'number' ||
    !Number.isFinite(value.until) ||
    value.until <= Date.now()
  )
    return;
  const reason =
    'reason' in value && typeof value.reason === 'string' && Object.hasOwn(causes, value.reason)
      ? (value.reason as PauseReason)
      : 'unknown';
  return { until: value.until, reason };
}
export function pauseMessage({ until, reason }: SearchPause) {
  const time = new Date(until).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });
  return causes[reason] + ' Checks resume at ' + time + '.';
}
