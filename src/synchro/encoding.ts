/**
 * Turns the bytes of a Synchro file into text and back without losing any.
 * A file that is not valid UTF-8 is read as Windows-1252, the usual Windows text format.
 */
export type TextEncodingName = "utf-8" | "windows-1252";

// Windows-1252 characters for bytes 0x80 to 0x9F. Bytes with no character keep their own number.
const HIGH_CHARACTERS =
  "\u20AC\u0081\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\u008D\u017D\u008F" +
  "\u0090\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\u009D\u017E\u0178";

export function decodeBytes(bytes: Uint8Array): { text: string; encoding: TextEncodingName } {
  try {
    // ignoreBOM keeps a byte order mark in the text, so it is written back.
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    return { text, encoding: "utf-8" };
  } catch {
    let text = "";
    for (const byte of bytes) {
      text += byte >= 0x80 && byte <= 0x9f ? HIGH_CHARACTERS.charAt(byte - 0x80) : String.fromCharCode(byte);
    }
    return { text, encoding: "windows-1252" };
  }
}

export function encodeText(text: string, encoding: TextEncodingName): Uint8Array {
  if (encoding === "utf-8") return new TextEncoder().encode(text);
  return Uint8Array.from(text, (character) => {
    const high = HIGH_CHARACTERS.indexOf(character);
    if (high >= 0) return 0x80 + high;
    const code = character.codePointAt(0) ?? 0;
    if (code > 0xff) throw new Error(`"${character}" cannot be written in a Windows-1252 file`);
    return code;
  });
}
