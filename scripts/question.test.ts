import {
  requestQuestion,
  selectQuestionRow,
  submitMultiQuestion,
  submitQuestionCustom,
  toggleOption,
  selectedCount,
  question,
  questionRowCount,
  questionEditing,
  setQuestionEditing,
  questionCustomText,
  setQuestionCustomText,
  questionCustomChecked,
  answerQuestion,
} from "../src/store"

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`)
  ok ? pass++ : fail++
}

// Single-select: choosing a row resolves immediately with that option.
{
  const answer = requestQuestion("c1", "Pick", [{ label: "Red" }, { label: "Blue" }])
  check("single: row count is options + custom row", questionRowCount() === 3, String(questionRowCount()))
  check("request resets editor state", !questionEditing() && questionCustomText() === "" && !questionCustomChecked())
  selectQuestionRow(1)
  const resolved = await answer
  check("single: resolves the chosen option", resolved.kind === "option" && resolved.label === "Blue")
  check("single: question cleared", question() === undefined)
  check("single: not multi", !(resolved.kind === "multi"))
}

// Single-select custom row opens the inline editor and submits typed text.
{
  const answer = requestQuestion("c1b", "Pick", [{ label: "Red" }, { label: "Blue" }])
  selectQuestionRow(2)
  check("single: custom row opens editor", questionEditing() && !!question())
  setQuestionCustomText("  Teal  ")
  submitQuestionCustom()
  const resolved = await answer
  check("single: custom answer trimmed", resolved.kind === "custom" && resolved.text === "Teal", JSON.stringify(resolved))
  check("single: answer clears editor state", !questionEditing() && questionCustomText() === "" && !questionCustomChecked())
}

// Empty custom submit just closes the editor; question stays open.
{
  requestQuestion("c1c", "Pick", [{ label: "X" }, { label: "Y" }])
  selectQuestionRow(2)
  setQuestionCustomText("   ")
  submitQuestionCustom()
  check("empty custom submit closes editor only", !questionEditing() && !!question())
  answerQuestion({ kind: "dismissed" })
}

// Multi-select: rows toggle, then submit collects the checked labels.
{
  const answer = requestQuestion("c2", "Pick many", [{ label: "A" }, { label: "B" }, { label: "C" }], true)
  check("multi: question is flagged", question()?.multiSelect === true)
  check("multi: row count is options + custom + submit", questionRowCount() === 5, String(questionRowCount()))
  selectQuestionRow(0)
  selectQuestionRow(2)
  check("multi: selected count tracks toggles", selectedCount() === 2, String(selectedCount()))
  selectQuestionRow(0) // toggle A back off
  check("multi: toggling off decrements", selectedCount() === 1, String(selectedCount()))
  selectQuestionRow(0) // back on
  submitMultiQuestion()
  const resolved = await answer
  check(
    "multi: resolves checked labels in order",
    resolved.kind === "multi" && JSON.stringify(resolved.labels) === JSON.stringify(["A", "C"]),
    JSON.stringify(resolved),
  )
  check("multi: indices match", resolved.kind === "multi" && JSON.stringify(resolved.indices) === JSON.stringify([0, 2]))
  check("multi: selection reset after answer", selectedCount() === 0)
}

// Multi-select custom row: empty text opens editor, filled text toggles checked.
{
  const answer = requestQuestion("c5", "Pick many", [{ label: "A" }, { label: "B" }], true)
  selectQuestionRow(2) // custom row
  check("multi: empty custom row opens editor", questionEditing() && !!question())
  setQuestionCustomText("Other")
  submitQuestionCustom()
  check("multi: custom submit checks without resolving", questionCustomChecked() && !questionEditing() && !!question())
  selectQuestionRow(0)
  submitMultiQuestion()
  const resolved = await answer
  check(
    "multi: custom label included with sentinel index",
    resolved.kind === "multi" &&
      JSON.stringify(resolved.labels) === JSON.stringify(["A", "Other"]) &&
      JSON.stringify(resolved.indices) === JSON.stringify([0, 2]),
    JSON.stringify(resolved),
  )
}

// Multi-select custom row toggles when text is already present.
{
  const answer = requestQuestion("c6", "Pick many", [{ label: "A" }, { label: "B" }], true)
  setQuestionCustomText("Custom")
  selectQuestionRow(2)
  check("multi: filled custom row toggles check", questionCustomChecked() && !questionEditing())
  selectQuestionRow(2)
  check("multi: second click unchecks custom", !questionCustomChecked())
  setQuestionCustomText("Custom")
  selectQuestionRow(2)
  selectQuestionRow(3) // submit row
  const resolved = await answer
  check(
    "multi: submit row resolves custom-only selection",
    resolved.kind === "multi" &&
      JSON.stringify(resolved.labels) === JSON.stringify(["Custom"]) &&
      JSON.stringify(resolved.indices) === JSON.stringify([2]),
    JSON.stringify(resolved),
  )
}

// Zero-submit guard: nothing checked -> no answer, question stays open.
{
  requestQuestion("c7", "Pick many", [{ label: "A" }, { label: "B" }], true)
  submitMultiQuestion()
  check("multi: empty submit does nothing", !!question())
  answerQuestion({ kind: "dismissed" })
}

// Dismiss still works and clears editor state.
{
  const answer = requestQuestion("c4", "Pick", [{ label: "X" }, { label: "Y" }])
  setQuestionEditing(true)
  setQuestionCustomText("draft")
  answerQuestion({ kind: "dismissed" })
  const resolved = await answer
  check("dismiss resolves", resolved.kind === "dismissed")
  check("dismiss clears editor state", !questionEditing() && questionCustomText() === "")
}

// Direct toggling helper.
{
  const answer = requestQuestion("c3", "Pick", [{ label: "X" }, { label: "Y" }], true)
  toggleOption(1)
  check("toggleOption checks an option", selectedCount() === 1)
  submitMultiQuestion()
  const resolved = await answer
  check("toggleOption feeds the answer", resolved.kind === "multi" && resolved.labels[0] === "Y")
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
