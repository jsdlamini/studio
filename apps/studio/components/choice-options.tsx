import { Fragment } from "react";
import base from "./learn-studio.module.css";
import styles from "./timed-test.module.css";
import { readPicks, writePicks } from "@/lib/multiple-choice";

/** Shown as typed, because * and _ mean something in code. Only `code` is set
 *  apart. */
function Text({ children }: { children: string }) {
  return <>{children.split(/(`[^`]+`)/).map((part, i) => <Fragment key={i}>{/^`[^`]+`$/.test(part) ? <code>{part.slice(1, -1)}</code> : part}</Fragment>)}</>;
}

/** The answers to choose from. With `right`, what was right and what was picked. */
export default function ChoiceOptions({ id, options, pick, code, locked, right, onChange }: {
  id: number; options: string[]; pick: "one" | "many"; code: string; locked?: boolean; right?: number[]; onChange?: (code: string) => void;
}) {
  const picks = readPicks(code);
  const many = pick === "many";
  return (
    <fieldset className={styles.choices}>
      <legend>{right ? "Answers" : many ? "Choose every right answer" : "Choose one answer"}</legend>
      {options.map((text, i) => {
        const picked = picks.includes(i);
        const good = right?.includes(i);
        return (
          <label key={i} className={right ? (good ? styles.good : picked ? styles.notGood : undefined) : undefined}>
            <input type={many ? "checkbox" : "radio"} name={`q-${id}`} checked={picked} disabled={locked || Boolean(right)}
              onChange={() => onChange?.(writePicks(!many ? [i] : picked ? picks.filter((p) => p !== i) : [...picks, i]))} />
            <span className={styles.choiceText}><Text>{text}</Text></span>
            {right && (good || picked) ? <span className={`${base.rowNote} ${styles.verdict}`}>{good ? (picked ? "Your answer, right" : "Right answer") : "Your answer, wrong"}</span> : null}
          </label>
        );
      })}
    </fieldset>
  );
}
