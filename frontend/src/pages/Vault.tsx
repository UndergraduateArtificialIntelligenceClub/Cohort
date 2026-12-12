import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "react-router";
import BinaryName from "../components/BinaryName";
import { BadgeMark } from "../components/Flair";
import { syncRewards, trySecretCode } from "../lib/coins";
import { AURA_COLORS, burstConfetti } from "../lib/confetti";
import { BOOT, complete, denied, PROMPT, run, START, VAULT_KEY, type VaultState } from "../lib/vault";
import NotFound from "./NotFound";

// The vault (/vault): a terminal you only reach by breaking the crack on the 404 page (pages/NotFound.tsx sets
// VAULT_KEY on the way in). Opened any other way, it's just the 404 page again, crack included. The commands and
// clues are in lib/vault.ts; the word is checked by the database. Full screen over the app, so it feels like you
// fell out of Cohort.

type Line = { text: string; kind: "out" | "in" | "good" | "bad" };

function Vault() {
  const [allowed] = useState(() => {
    try {
      return sessionStorage.getItem(VAULT_KEY) === "1";
    } catch {
      return false;
    }
  });
  if (!allowed) return <NotFound />;
  return <Terminal />;
}

function Terminal() {
  const navigate = useNavigate();
  const [lines, setLines] = useState<Line[]>([]);
  const [booting, setBooting] = useState(true);
  const [input, setInput] = useState("");
  const [state, setState] = useState<VaultState>(START);
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState(false);
  const history = useRef<string[]>([]);
  const historyAt = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const screenRef = useRef<HTMLDivElement>(null);

  // The boot lines type in one by one
  useEffect(() => {
    let i = 0;
    const id = setInterval(() => {
      const text = BOOT[i];
      setLines((l) => [...l, { text, kind: "out" }]);
      i += 1;
      if (i >= BOOT.length) {
        clearInterval(id);
        setBooting(false);
      }
    }, 170);
    return () => clearInterval(id);
  }, []);

  // Nothing behind it scrolls while it's open
  useEffect(() => {
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = before;
    };
  }, []);

  useLayoutEffect(() => {
    screenRef.current?.scrollTo({ top: screenRef.current.scrollHeight });
  }, [lines, opened]);

  useEffect(() => {
    if (!booting) inputRef.current?.focus();
  }, [booting]);

  const print = (text: string[], kind: Line["kind"] = "out") =>
    setLines((l) => [...l, ...text.map((t) => ({ text: t, kind }))]);

  async function submit() {
    const typed = input;
    setInput("");
    print([typed], "in");
    if (typed.trim()) history.current.push(typed);
    historyAt.current = history.current.length;

    const result = run(typed, state);
    setState(result.state);
    if (result.action?.kind === "clear") return setLines([]);
    print(result.lines);
    if (result.action?.kind === "exit") return setTimeout(() => navigate("/"), 400);
    if (result.action?.kind !== "unlock") return;

    setBusy(true);
    const right = await trySecretCode(result.action.word).catch(() => false);
    setBusy(false);
    if (!right) {
      const wrong = state.wrong + 1;
      setState((s) => ({ ...s, wrong }));
      return print(denied(wrong), "bad");
    }
    print(["", "ACCESS GRANTED", "", "the vault swings open..."], "good");
    await syncRewards().catch(() => {});
    setTimeout(() => {
      setOpened(true);
      burstConfetti(window.innerWidth / 2, window.innerHeight / 2.5, AURA_COLORS, { count: 120 });
    }, 900);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      if (!busy) void submit();
    } else if (e.key === "Tab") {
      e.preventDefault();
      setInput(complete(input));
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const all = history.current;
      historyAt.current = Math.max(0, Math.min(all.length, historyAt.current + (e.key === "ArrowUp" ? -1 : 1)));
      setInput(all[historyAt.current] ?? "");
    } else if (e.key === "l" && e.ctrlKey) {
      e.preventDefault();
      setLines([]);
    }
  }

  return createPortal(
    <div className="vault" role="application" aria-label="A terminal" onClick={() => inputRef.current?.focus()}>
      <button type="button" className="vault-exit" onClick={() => navigate("/")}>
        exit
      </button>
      <div ref={screenRef} className="vault-screen">
        {lines.map((line, i) => (
          <div key={i} className={`vault-line is-${line.kind}`}>
            {line.kind === "in" && <span className="vault-prompt">{PROMPT} </span>}
            {line.text || " "}
          </div>
        ))}
        {!booting && !opened && (
          <label className="vault-input-row">
            <span className="vault-prompt">{PROMPT}</span>
            <input
              ref={inputRef}
              className="vault-input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKeyDown}
              disabled={busy}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              enterKeyHint="send"
              aria-label="Command"
            />
          </label>
        )}
        {opened && (
          <div className="vault-prize looks-live">
            <BadgeMark badge="secret" size={112} />
            <p className="vault-prize-title">You found the secret.</p>
            <p className="vault-prize-body">
              The ? badge is yours, and so is <span className="name-glitch"><BinaryName name="Matrix" /></span>: your name now
              glitches for everyone you chat with. Wear it from the Locker. Plus 50 coins. Don't tell anyone how you got
              here.
            </p>
            <div className="vault-prize-actions">
              <Link to="/locker?tab=badges" className="btn btn-primary">
                See it in your Locker
              </Link>
              <button type="button" className="btn" onClick={() => navigate("/")}>
                Back to Cohort
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

export default Vault;
