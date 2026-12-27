// Join codes and class lists: pure helpers shared by the server and the forms.
import { randomInt } from "node:crypto";

// No 0/O, 1/I/L: codes get read aloud and copied off a projector.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function newJoinCode(length = 6): string {
  let code = "";
  for (let i = 0; i < length; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}
