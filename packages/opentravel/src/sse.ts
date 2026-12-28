import type { SearchStreamEvent } from "./contract.generated.ts";

const FRAME_END = /\r?\n\r?\n/;
const LINE_END = /\r?\n/;

/** One server-sent frame. Undefined for a comment or a keep-alive. */
function parseFrame(frame: string): SearchStreamEvent | undefined {
  let event = "";
  let id = "";
  const data: string[] = [];
  for (const line of frame.split(LINE_END)) {
    const colon = line.indexOf(":");
    const field = line.slice(0, colon);
    const value = line.slice(colon + 1).replace(/^ /, "");
    if (field === "event") {
      event = value;
    } else if (field === "id") {
      id = value;
    } else if (field === "data") {
      data.push(value);
    }
  }
  if (!event || data.length === 0) {
    return undefined;
  }
  return { data: JSON.parse(data.join("\n")), event, id } as SearchStreamEvent;
}

/** The events of a search, read from the body as they arrive. */
export async function* readEvents(
  body: ReadableStream<Uint8Array>
): AsyncGenerator<SearchStreamEvent> {
  const decoder = new TextDecoder();
  let pending = "";
  for await (const chunk of body) {
    pending += decoder.decode(chunk, { stream: true });
    const frames = pending.split(FRAME_END);
    pending = frames.pop() ?? "";
    for (const frame of frames) {
      const event = parseFrame(frame);
      if (event) {
        yield event;
      }
    }
  }
}
