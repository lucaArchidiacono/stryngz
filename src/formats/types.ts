export const FILE_TYPES = ["strings", "json", "xml"] as const;

export type FileType = (typeof FILE_TYPES)[number];

// key and value are always decoded text: a newline is a real "\n", a quote a real '"'.
// Escaping happens only inside the codecs.
export interface Entry {
  key: string;
  value: string;
  comment?: string;
  translatable?: false;
  // The value is an XML fragment (Android styled text): tags are kept and &, <, > in its text stay escaped.
  markup?: true;
  attributes?: Record<string, string>;
}

// Kept verbatim and written after the entry with key `after`, or before all entries.
export interface PreservedBlock {
  text: string;
  after?: string;
}

export interface LocalizationDocument {
  entries: Entry[];
  header?: string;
  rootAttributes?: Array<[string, string]>;
  preserved?: PreservedBlock[];
}

export interface FormatCodec {
  readonly type: FileType;
  parse(content: string): LocalizationDocument;
  serialize(document: LocalizationDocument): string;
}

export class FormatParseError extends Error {
  constructor(
    readonly reason: string,
    readonly line?: number,
    readonly column?: number,
  ) {
    super(line === undefined ? reason : `${reason} (line ${line}, column ${column})`);
    this.name = "FormatParseError";
  }
}
