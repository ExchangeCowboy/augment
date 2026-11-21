# A2A specification correction operations — local only

Task t_2c2e7950 corrects the four reproduced findings in
[the independent review](../testing/results/t_347b3d9f-spec-review/REVIEW.md).
It is not security approval or remote commissioning. t_9a63fc9f remains a separate
blocked security-review gate; t_f2ed211a owns subsequent integration/review.
Do not deploy this corrected source to .35/.36 on the prior release's acceptance.

## Required extensions (F1)

Only urn:augment:backchatter:v1 is locally implemented, and only when enabled with
approved shared channels. Unknown peer-required extensions reject before task
POST. A peer requiring Backchatter cannot silently receive an ordinary private
assignment: shared activation must provide channel/publicText and sends both the
message extension and A2A-Extensions header. Caller-required unknown extensions
also reject; URI advertisement alone does not establish local implementation.

## Lost receipts and uncertain execution (F2)

These commands are local-owner recovery, not model tools or peer operations. Stop
the local A2A service normally first; each command obtains its exclusive service
lock and refuses concurrent service ownership. Select the intended data root
with AUGMENT_DATA_DIR as for other local commands. No normal owner conversation,
model inference or listener is started by reconciliation. Evidence must be a
nonempty, non-secret description of the owner's verified destination inspection,
at most 4,000 characters. The command trusts the host account as owner; this is
not OS isolation against code already running as that account.

After inspecting the destination's admission and identifying its task ID:

    augment a2a-reconcile outbound Trip stable-message-id verified-task-id "Inspected destination admission record"

The source must already contain the uncertain message bound to that approved
peer. Recovery performs bounded authenticated GetTask only, never SendMessage.
The returned history must contain the saved stable message ID, exact input text,
user role and matching task/context identity. Any existing task/context binding
must agree. It then atomically records the receipt, ownership and evidence/time.
Unknown messages, wrong tasks, missing evidence or conflicting bindings fail
closed. The original stable send now returns that saved receipt without replay.
If the peer no longer retains the matching message in its bounded history, or
cannot authenticate GetTask for the owning principal, this procedure refuses to
bind; inspect retained destination evidence rather than inventing ownership or
resubmitting under a new ID. There is no blind replay or universal peer lookup.

For server work already marked uncertain by exclusive startup recovery:

    augment a2a-reconcile inbound task-id TASK_STATE_FAILED "Inspected effects; no automatic replay"

Only an already-uncertain task can resolve. Choose an evidenced terminal state:
TASK_STATE_COMPLETED, TASK_STATE_FAILED, TASK_STATE_CANCELED or TASK_STATE_REJECTED.
A submitted/working/interrupted state is forbidden. Resolution records evidence,
clears uncertainty and never reenqueues work. If a crash left a working state not
yet marked uncertain, normal exclusive service startup must first perform its
existing recovery; merely opening the database must not mark live work uncertain.
This command does not fabricate a missing result artifact or undo external effects.

## Exchange history (F3)

Private task history now appends inputs, responses, tool decisions and completed
tool evidence. Continuation supplies the authorized bounded history to the
restricted task provider, never executes old action records as new commands.
The provider view takes the latest 64 records within 256,000 UTF-8 content bytes;
wire GetTask takes up to eight conversation messages, preserving user/agent roles.
Latest-result artifacts remain convenient snapshots, not the historical record.
Tool evidence stays private and task-owned, not in Backchatter. File effects and
SQLite evidence are not crash-atomic; uncertain restart recovery remains required.
Migration seeds surviving legacy inputs and the latest result only. It cannot
recover responses or tool evidence that the old release never retained.

## Viewer completeness and freshness (F4)

The model/network-free read-only viewer lists every relevant configured member,
including before the first journal exists. Current config takes precedence over
the journal's last stored membership snapshot; filters narrow relevant members.
Never-contacted origins show not contacted. Every row states connectivity unknown:
the viewer does not probe services or turn retained successful contact into live
liveness. Last-observed status and last successful sync time persist across
shutdown/restart. Legacy timestamps remain unknown until a successful sync.
Reprojection of retained observations updates neither successful-sync time nor a
last-observed disconnect. Gaps or unshared origin ranges remain explicit.

## Evidence and rollback

[Execution report](../testing/results/t_2c2e7950-corrections/REPORT.md) contains exact
commands, results, changed paths, diff and verified rollback location. Source is
authoritative code/; augment/ is generated locally. No Git metadata was initialized,
protected AGENTS.md was not edited, and no auth/provider/global configuration or
remote targets were modified. Offline fixtures are not live-model acceptance.
