import { jsonCodec } from "./json.js";
import { stringsCodec } from "./strings.js";
import type { FileType, FormatCodec } from "./types.js";
import { xmlCodec } from "./xml.js";

export { FILE_TYPES, FormatParseError } from "./types.js";
export type { Entry, FileType, FormatCodec, LocalizationDocument, PreservedBlock } from "./types.js";

const CODECS: Record<FileType, FormatCodec> = {
  strings: stringsCodec,
  json: jsonCodec,
  xml: xmlCodec,
};

export function getCodec(type: FileType): FormatCodec {
  return CODECS[type];
}
