const INVALID_URL_TEXT = "<invalid url>";

export function redactUrl(rawUrl: string): string {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return INVALID_URL_TEXT;
  }
  parsedUrl.username = "";
  parsedUrl.password = "";
  parsedUrl.search = "";
  parsedUrl.hash = "";
  return parsedUrl.toString();
}

export function resolveUrl(reference: string, baseUrl: string): string {
  return new URL(reference, baseUrl).toString();
}
