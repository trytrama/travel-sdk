export interface TraceContext {
  traceId: string;

  spanId: string;

  parentSpanId?: string;

  flags: string;
}

const SAMPLED = "01";

const HEX = "0123456789abcdef";

function isLowerHex(
  value: string | undefined,
  length: number
): value is string {
  if (value?.length !== length) {
    return false;
  }
  for (const char of value) {
    if (!HEX.includes(char)) {
      return false;
    }
  }
  return true;
}

function isAllZero(value: string): boolean {
  for (const char of value) {
    if (char !== "0") {
      return false;
    }
  }
  return true;
}

function randomHex(bytes: number): string {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  let hex = "";
  for (const byte of buffer) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

function randomNonZeroHex(bytes: number): string {
  let hex = randomHex(bytes);
  while (isAllZero(hex)) {
    hex = randomHex(bytes);
  }
  return hex;
}

interface ParsedTraceparent {
  traceId: string;
  parentId: string;
  flags: string;
}

export function parseTraceparent(
  header: string | null | undefined
): ParsedTraceparent | undefined {
  if (!header) {
    return undefined;
  }
  const [version, traceId, parentId, flags, ...rest] = header.trim().split("-");
  if (!isLowerHex(version, 2) || version === "ff") {
    return undefined;
  }
  if (version === "00" && rest.length > 0) {
    return undefined;
  }
  if (
    !isLowerHex(traceId, 32) ||
    !isLowerHex(parentId, 16) ||
    !isLowerHex(flags, 2) ||
    isAllZero(traceId) ||
    isAllZero(parentId)
  ) {
    return undefined;
  }
  return { flags, parentId, traceId };
}

export function startTrace(header: string | null | undefined): TraceContext {
  const spanId = randomNonZeroHex(8);
  const parent = parseTraceparent(header);
  if (!parent) {
    return { flags: SAMPLED, spanId, traceId: randomNonZeroHex(16) };
  }
  return {
    flags: parent.flags,
    parentSpanId: parent.parentId,
    spanId,
    traceId: parent.traceId,
  };
}

export function formatTraceparent(trace: TraceContext): string {
  return `00-${trace.traceId}-${trace.spanId}-${trace.flags}`;
}
