import { Data } from "effect";

export class XmlParseError extends Data.TaggedError("XmlParseError")<{
  message: string;
  tooLarge?: { kind: "text" | "element"; limitChars: number };
}> {}
