# Structured tool arguments

Ordinary Codex and OpenAI-compatible HTTP decisions now use a strict output object:

```json
{"action":{"kind":"tool","tool":"run-command","arguments":{"command":"printf '%s\\n' \"quoted\"","goal":null,"timeout_ms":null}}}
```

Replies use `{"action":{"kind":"reply","message":"..."}}`. Tool alternatives
are generated from the tools actually advertised for that decision, not the whole
registry. Arguments are real JSON objects. Nested strings are not parsed as JSON,
quote/backslash/newline data is not repaired, and unadvertised tools, extra keys,
missing required fields, invalid types/enums and declared size/range violations
are rejected before dispatch. Normal tool permissions and module checks remain.

Codex strict schemas require a closed root object, nested rather than root
`anyOf`, closed nested objects, and every property required. Optional fields that
do not originally admit null use a documented wire-null sentinel; it becomes an
absent property before validating against the original advertised schema. Required
fields, genuine nullable values and null array entries are not removed. Nested
objects/arrays are handled recursively. The compiler supports the schema keywords
used by all shipped tools (plus nullable unions, anyOf, const and array bounds).
Unrecognized keywords or open object schemas fail closed before a model request;
custom tool schemas must use that supported closed subset rather than silently
losing constraints.

Only a completed response rejected by action/argument parsing may receive two
corrective requests (three attempts total for that decision). Feedback is fixed
Markdown, contains no failed response, and is not added to durable conversation
history. Conversation/tool results stay intact; the application never replays
previous dispatches. This is not semantic command deduplication: models still
choose their next action. Exhaustion explicitly warns earlier actions may have
completed. Connection/timeouts, failed Codex turns, HTTP errors/refusals/incomplete
transport envelopes and tool execution errors are not automatically retried.
Token usage and timing include correction attempts within the decision.

Dream's task-specific response schema/raw JSON and compaction's legacy reply
contract remain unchanged and have no new retries. The direct parser without an
advertised-tools argument deliberately retains old string-argument fixture
compatibility; actual provider tool decisions require the new object envelope.
Legacy reply envelopes remain readable for old offline fixtures.

Terminal successful run-command results now display `success`, not `exit 0`.
Failure codes remain visible and numeric `exitCode` in tool results is unchanged.
Timeout/signal results do not receive the success label.

Focused offline source and exact downloaded fresh/update package evidence:
`testing/results/structured-tool-arguments/REPORT.md`. Live model compliance and
owner guest feature testing are separate; no such acceptance is claimed.
