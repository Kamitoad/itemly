type ScanJson =
  | { kind: "json"; value: unknown }
  | { kind: "invalid" | "malformed" | "refused" | "unreadable" };

// Only callers that have identified a status field may interpret it as a stop.
export function scanStopStatus(value: unknown) {
  const status = typeof value === "string" ? value.trim().toLowerCase() : undefined;
  return status === "refused" || status === "unreadable" ? status : undefined;
}

function skipWhitespace(text: string, index: number): number {
  while (index < text.length && /[ \t\r\n]/.test(text[index])) index++;
  return index;
}

// JSON.parse and its reviver see only the last value of a repeated key.
// Inspect the original tokens first. Leave syntax and escape decoding to
// JSON.parse. The stack keeps sibling objects independent without recursion.
export function parseScanJson(text: string, layer: "model" | "envelope"): ScanJson {
  const stack: (Set<string> | null)[] = [];
  const start = skipWhitespace(text, 0);
  let duplicate = false;
  let unreadable = false;
  let statusValue = -1;

  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (char === "{") stack.push(new Set());
    else if (char === "[") stack.push(null);
    else if (char === "}" || char === "]") {
      stack.pop();
      if (!stack.length) break;
    } else if (char === '"') {
      const begin = i;
      while (++i < text.length && text[i] !== '"') {
        if (text[i] === "\\") i++;
      }
      const keys = stack.at(-1);
      if (!keys) continue;
      const next = skipWhitespace(text, i + 1);
      if (text[next] !== ":" && begin !== statusValue) continue;

      let token: string;
      try {
        token = JSON.parse(text.slice(begin, i + 1));
      } catch {
        // The full parse will reject the bad string. Keep looking for stops.
        continue;
      }
      if (begin === statusValue) {
        const status = scanStopStatus(token);
        if (status === "refused") return { kind: "refused" };
        if (status === "unreadable") unreadable = true;
      } else {
        if (keys.has(token)) duplicate = true;
        keys.add(token);
        if (layer === "model" && text[start] === "{" && stack.length === 1 && token === "status") {
          statusValue = skipWhitespace(text, next + 1);
        }
      }
    }
  }

  // Never let an earlier duplicate or a later field hide a stop signal.
  if (unreadable) return { kind: "unreadable" };
  if (duplicate) return { kind: "invalid" };
  try {
    return { kind: "json", value: JSON.parse(text) };
  } catch {
    return { kind: "malformed" };
  }
}
