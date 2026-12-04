import type { Bootstrap } from "../shared/types";
export async function request(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<Bootstrap> {
  const response = await fetch(`/api${path}`, {
    method,
    headers:
      body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json().catch(() => null);
  if (response.status === 401)
    window.dispatchEvent(new Event("session-expired"));
  if (!response.ok)
    throw new Error(
      result?.error ?? "Сервер недоступен. Проверьте подключение и повторите.",
    );
  return result as Bootstrap;
}
