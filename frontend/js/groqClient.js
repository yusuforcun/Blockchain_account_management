function summarizeSeries(points) {
  if (!Array.isArray(points) || points.length === 0) {
    return null;
  }
  const vals = points.map((p) => p.value);
  const first = vals[0];
  const last = vals[vals.length - 1];
  const high = Math.max(...vals);
  const low = Math.min(...vals);
  const changeAbs = last - first;
  const changePct = first !== 0 ? (changeAbs / first) * 100 : 0;

  return {
    first,
    last,
    high,
    low,
    changeAbs,
    changePct,
  };
}

function getApiBaseUrl() {
  if (typeof window === 'undefined') return 'http://localhost:4000';
  const explicit = window.__APP_CONFIG__?.apiBaseUrl;
  if (explicit && typeof explicit === 'string') return explicit;
  // Default to same host, explicit 4000 port for local proxy
  return `${window.location.protocol}//${window.location.hostname}:4000`;
}

export async function fetchChartComment(points, label) {
  const summary = summarizeSeries(points);
  if (!summary) return null;

  const { first, last, high, low, changeAbs, changePct } = summary;

  try {
    const res = await fetch(`${getApiBaseUrl()}/api/groq-comment`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        points,
        label,
      }),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return `Groq request failed (HTTP ${res.status}). Detail: ${text.slice(0, 120)}`;
    }
    const data = await res.json();
    const text = data?.comment?.trim();
    return text || null;
  } catch {
    return 'A network error occurred during the Groq request.';
  }
}

export async function fetchSentimentComment(points, label) {
  const summary = summarizeSeries(points);
  if (!summary) return null;

  try {
    const res = await fetch(`${getApiBaseUrl()}/api/groq-sentiment`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        points,
        label,
      }),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return `Groq sentiment request failed (HTTP ${res.status}). Detail: ${text.slice(0, 120)}`;
    }
    const data = await res.json();
    const text = data?.comment?.trim();
    return text || null;
  } catch {
    return 'A network error occurred during the Groq sentiment request.';
  }
}


