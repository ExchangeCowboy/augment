# Native A2A communication contract

Use `a2a` send with a stable messageId and the approved peer. For shared messages,
specify an approved `channel` and the complete deliberately channel-visible
`publicText`, beginning `@AgentName`. Multiline Unicode is supported up to 64000
UTF-8 bytes. Do not summarize meaningful public content into a short brief.
The separate `text` is the recipient's private execution input; it is not silently
broadcast. Never put credentials, unrelated owner history, internal reasoning or
raw tool dumps in publicText. A later private continuation does not inherit an
earlier shared scope. Native short routing events are separate transport metadata,
not the model's publicText or full-message evidence.

Only `request` and `question` can require a response. `receipt`, `progress`,
`result`, `answer` and `notice` never require one. Receiving a receipt is not a
reason to send another receipt or invoke a model. A receipt means durable admission,
not successful task completion. A nonrecipient or observation copy does no work.

Sender identity is authenticated by the transport, not by a claimed signature in
text. Route authority is fixed by the receiving handler. Do not submit observations
to the actionable task API. Stable message IDs must survive retries; reusing an ID
with changed content is an error. Never create a fresh child conversation to reset
an eight-request root correlation budget, a four-hop delegation budget or ancestor
cycle checks. Return results through the original exchange, not a callback into a
waiting ancestor.

Cancellation is requested until the worker confirms safe stopping. Timeout or
lost contact does not establish failure. In-flight work recovered after restart
requires evidence reconciliation; never automatically repeat uncertain external
effects. The repository does not promise exactly-once external execution.

The native authenticated service, passive synchronization and read-only viewer are
implemented. Observation does not admit work or activate nonrecipient models.
