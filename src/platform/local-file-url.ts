/** Build an app:// URL from an absolute filesystem path, encoding each segment once. */
export function toLocalAppUrl(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/").replace(/^\/(?=[a-z]:\/)/i, "");
  const encoded = normalized.split("/").map((part, index) =>
    index === 0 && /^[a-z]:$/i.test(part) ? part : encodeURIComponent(part)
  ).join("/");
  return `app://markweave/__local/${encoded}`;
}

export function isAbsoluteLocalPath(path: string): boolean {
  return /^(?:[a-z]:[\\/]|\/|\\\\)/i.test(path);
}

export function decodeLocalPath(path: string): string {
  try {
    return path.split(/([\\/])/).map((part) => {
      const decoded = decodeURIComponent(part);
      return /[\\/\0]/.test(decoded) && part !== "/" && part !== "\\" ? part : decoded;
    }).join("");
  } catch {
    return path;
  }
}

export function fileUrlToLocalPath(url: string): string | null {
  try {
    const parsed = new URL(url);
    const path = decodeLocalPath(parsed.pathname);
    return parsed.hostname
      ? `//${parsed.hostname}${path}`
      : path.replace(/^\/(?=[a-z]:\/)/i, "");
  } catch {
    return null;
  }
}
