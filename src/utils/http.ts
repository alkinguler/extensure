import type { RuntimeContext } from "./runtime-context.ts";

// "network error" when the request or the body read throws; the status code for a non-2xx answer.
export type FetchFailure = "network error" | number;

export type FetchBodyResult<Body> = { ok: true; body: Body } | { ok: false; outcome: FetchFailure };

export async function readBytes(response: Response): Promise<Buffer> {
  return Buffer.from(await response.arrayBuffer());
}

export async function fetchBody<Body>(
  fetchFunction: RuntimeContext["fetch"],
  requestUrl: string,
  readBody: (response: Response) => Promise<Body>,
): Promise<FetchBodyResult<Body>> {
  let response: Response;
  try {
    response = await fetchFunction(requestUrl);
  } catch {
    return { ok: false, outcome: "network error" };
  }
  if (!response.ok) {
    await response.body?.cancel();
    return { ok: false, outcome: response.status };
  }
  try {
    return { ok: true, body: await readBody(response) };
  } catch {
    return { ok: false, outcome: "network error" };
  }
}
