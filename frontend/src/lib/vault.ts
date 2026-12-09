// The vault: a hidden terminal behind a crack in the 404 page (pages/NotFound.tsx → pages/Vault.tsx), and the only
// way to earn the secret badge. No UI here: the files, the commands and the hints. The puzzle runs in the browser;
// the answer is checked only by the database (try_secret_code(), 20261230150000_member_numbers_secret_badge.sql),
// which keeps just a hash of it. The clues below lead to the answer, but it's never written here in plain text.
//
// To change the puzzle for a new term: change the clues here and set the new answer with set_secret_code() in the
// SQL Editor (docs/how-it-works.md). Both together, or the vault can't be opened.

// Set (for this tab) when the crack on the 404 page breaks open; /vault without it is just the 404 page
export const VAULT_KEY = "cohort:vault-open";

export type VaultState = {
  // ls -a, base64 -d .prof_notes, cat syllabus.txt, rot13: how far along they are, for `hint`
  sawHidden: boolean;
  decoded: boolean;
  readSyllabus: boolean;
  rotated: boolean;
  wrong: number;
};

export const START: VaultState = { sawHidden: false, decoded: false, readSyllabus: false, rotated: false, wrong: 0 };

export type Result = {
  lines: string[];
  state: VaultState;
  // What the page has to do: clear the screen, leave, or ask the database about a word
  action?: { kind: "clear" } | { kind: "exit" } | { kind: "unlock"; word: string };
};

const README = `welcome, student.

you found the crack.
most people never do.

there's a vault in here. inside it
is something nobody else on cohort
has.

not everything in this directory
shows up the first time you look.`;

// Kept to 38 characters a line, so it fits a phone without wrapping
const SYLLABUS = `CMPUT 404: Page Not Found
Winter 2027 · Instructor: Prof. Null
Office hours: by appointment (never)

ASSIGNMENTS
 1. Nested loops lab ............  5%
 2. Hash tables quiz ............  5%
 3. Exceptions and errors ....... 10%
 4. Networking: what's a 404? ... 10%
 5. Sorting algorithms project .. 15%
 6. Null pointer postmortem ..... 10%
 7. Edge cases essay ............ 15%
 8. Zero-indexed final exam ..... 30%
                                 ----
                                 100%

Late policy: the vault does not
accept late work.`;

// base64 of the professor's note
const NOTES = `bm90ZSB0byBzZWxmLCBkbyBOT1QgbG9zZSB0aGlzIGFnYWluOgoKdGhlIHZhdWx0
IHdvcmQgaXMgaW4gbXkgc3lsbGFidXMuCmZpcnN0IGxldHRlciBvZiBldmVyeSBh
c3NpZ25tZW50LCB0b3AgdG8gYm90dG9tLgoKaSByb3QxMydkIGl0IGJlZm9yZSBp
IHdyb3RlIHRoZSBsaXN0LiBvYnZpb3VzbHkuCgotIHByb2YuIG51bGwK`;

const LOCKED = `vault.locked: encrypted
(AES-256, probably)
usage: unlock <word>`;

const FILES: Record<string, string> = {
  "README.md": README,
  "syllabus.txt": SYLLABUS,
  "vault.locked": LOCKED,
  ".prof_notes": NOTES,
};
const HIDDEN = (name: string) => name.startsWith(".");
export const FILE_NAMES = Object.keys(FILES);

const HELP = `commands:
  help              this list
  ls [-a]           list files
  cat <file>        print a file
  base64 -d <file>  decode a base64 file
  rot13 <text>      rotate every letter by 13
  unlock <word>     open the vault
  hint              stuck? ask
  clear             clear the screen
  exit              leave`;

export const BOOT = [
  "cohort-os 4.0.4 (tty1)",
  "",
  "mounting /home/student ......... ok",
  "checking for intruders ......... 1 found",
  "vault.locked ................... sealed",
  "",
  "type `help` to begin.",
];

export const PROMPT = "student@cohort:~$";

function rot13(text: string): string {
  return text.replace(/[a-z]/gi, (c) => {
    const base = c <= "Z" ? 65 : 97;
    return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
  });
}

function decodeBase64(text: string): string | null {
  try {
    const bytes = Uint8Array.from(atob(text.replace(/\s/g, "")), (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

function hint(s: VaultState): string {
  if (!s.sawHidden) return "hidden files start with a dot. ls has a flag that shows them.";
  if (!s.decoded) return "that .prof_notes file is base64. you have a tool for that.";
  if (!s.readSyllabus) return "the note told you where to look. go read the syllabus.";
  if (!s.rotated) return "first letter of each assignment, top to bottom. then rot13 the whole word.";
  return "you have the word. you know what to do with it.";
}

const lines = (text: string) => text.split("\n");

// One command. Pure: the page keeps the state and does the action.
export function run(input: string, state: VaultState): Result {
  const words = input.trim().split(/\s+/).filter(Boolean);
  const [cmd = "", ...args] = words;
  const arg = args.join(" ");
  const out = (text: string, next: VaultState = state): Result => ({ lines: lines(text), state: next });

  switch (cmd.toLowerCase()) {
    case "":
      return { lines: [], state };
    case "help":
    case "?":
      return out(HELP);
    case "ls": {
      const all = args.includes("-a") || args.includes("-la") || args.includes("-al");
      const shown = FILE_NAMES.filter((f) => all || !HIDDEN(f));
      return out((all ? [".", "..", ...shown] : shown).join("   "), all ? { ...state, sawHidden: true } : state);
    }
    case "cat": {
      if (!arg) return out("usage: cat <file>");
      const file = FILES[arg];
      if (file === undefined) return out(`cat: ${arg}: No such file or directory`);
      return out(file, arg === "syllabus.txt" ? { ...state, readSyllabus: true } : state);
    }
    case "base64": {
      const name = args.filter((a) => a !== "-d" && a !== "--decode")[0];
      if (!args.includes("-d") && !args.includes("--decode")) return out("base64: this machine only decodes. try base64 -d <file>");
      if (!name) return out("usage: base64 -d <file>");
      const file = FILES[name];
      if (file === undefined) return out(`base64: ${name}: No such file or directory`);
      const decoded = decodeBase64(file);
      if (decoded === null) return out("base64: invalid input");
      return out(decoded.trimEnd(), name === ".prof_notes" ? { ...state, decoded: true } : state);
    }
    case "rot13": {
      if (!arg) return out("usage: rot13 <text>");
      return out(rot13(arg), { ...state, rotated: true });
    }
    case "unlock":
      if (!arg) return out("usage: unlock <word>");
      return { lines: ["checking..."], state, action: { kind: "unlock", word: arg } };
    case "hint":
      return out(hint(state));
    case "clear":
      return { lines: [], state, action: { kind: "clear" } };
    case "exit":
    case "logout":
    case "quit":
      return { lines: ["bye."], state, action: { kind: "exit" } };
    // Things people will try
    case "whoami":
      return out("student. for now.");
    case "pwd":
      return out("/home/student");
    case "cd":
      return out("there's nowhere else to go. yet.");
    case "sudo":
      return out("student is not in the sudoers file. This incident will be reported.");
    case "rm":
      return out("rm: nice try.");
    case "echo":
      return out(arg);
    case "date":
      return out(new Date().toString());
    case "ssh":
    case "vim":
    case "nano":
    case "emacs":
      return out(`${cmd}: not on this machine. the vault keeps things simple.`);
    default:
      return out(`${cmd}: command not found. try \`help\`.`);
  }
}

// The vault's answer to a wrong word, a little less patient each time
export function denied(wrong: number): string[] {
  if (wrong >= 6) return ["ACCESS DENIED", "the vault stops listening after 20 wrong words a day. maybe try `hint`."];
  if (wrong >= 3) return ["ACCESS DENIED", "the vault is getting annoyed."];
  return ["ACCESS DENIED"];
}

// Tab: finish a file name
export function complete(input: string): string {
  const m = input.match(/^(.*\s)(\S*)$/);
  if (!m) return input;
  const [, before, partial] = m;
  const matches = FILE_NAMES.filter((f) => f.startsWith(partial) && (partial.startsWith(".") || !HIDDEN(f)));
  return matches.length === 1 ? before + matches[0] : input;
}
