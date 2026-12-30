const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

export async function apiRequest(path, options = {}) {
  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, options);
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw error;
    }
    throw new Error('Cannot reach the backend. Check that the server is running and the API URL is correct.', { cause: error });
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error('The backend returned an unreadable response.');
  }

  if (!response.ok) {
    throw new Error(data.error || data.reply || 'The request could not be completed.');
  }
  return data;
}

export function postJson(path, body, options = {}) {
  return apiRequest(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    ...options
  });
}
