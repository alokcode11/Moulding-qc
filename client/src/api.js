export async function api(path, { method = 'GET', body } = {}) {
  const response = await fetch('/api/v1' + path, {
    method, credentials: 'same-origin',
    ...(body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error ?? 'Unable to reach the QC server. Check that the backend is running.');
  return data;
}
