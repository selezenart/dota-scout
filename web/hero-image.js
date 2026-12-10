// Hero portraits come from the Steam CDN, 100+ at a time. A few requests occasionally fail,
// so a failed portrait is retried twice with a short backoff before the caller's fallback runs.
const RETRY_DELAYS_MS = [800, 2400];

export function retryImage(img, onGiveUp) {
  const base = img.getAttribute('src') || '';
  let attempt = 0;
  img.onload = () => { img.onerror = null; };
  img.onerror = () => {
    if (attempt >= RETRY_DELAYS_MS.length) { img.onerror = null; onGiveUp?.(); return; }
    const next = ++attempt;
    setTimeout(() => img.setAttribute('src', base + (base.includes('?') ? '&' : '?') + 'retry=' + next), RETRY_DELAYS_MS[next - 1]);
  };
  return img;
}
