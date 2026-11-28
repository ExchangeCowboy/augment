# Teaching another Augment

The built-in augment-teach skill is discoverable from an ordinary request to teach
another agent. The modular teach tool requires current-turn delivery of that exact
skill, with matching content hash, as well as enabled Cortex and A2A. It supports
permit, inspect, send and status. It does not create a listener; the existing
explicit A2A service handles a new authenticated /teach route.

The teacher first finishes the selected maintained topic: prerequisites, working
instructions, tools/skills/supporting files, verification and troubleshooting.
Only 1–8 explicitly selected complete Cortex Markdown paths and necessary nonsecret
Markdown dependencies transfer, within 28000 serialized bytes. No wildcard scan,
binary installation, private memory/identity, credentials/provider login, permission
or privilege transfer is implemented. Secret review and topic completeness are
owner-agent responsibilities; runtime is not a content-classification system.

## Destination approval and capabilities

The destination owner separately calls local teach permit with the authenticated
teacher peer ID, stable transfer ID, exact paths and harmless representative task.
The permit snapshots current destination revisions and expires after one hour.
No incoming peer can mint a permit or expand it. inspect is restricted to that
permit and reports actual Node OS/runtime plus the exact demonstration tools and
permissions. It never lists or searches the destination library.

The demonstration stays in the existing restricted A2A task runner, which has ONLY
task_read/task_write inside its own task directory. It receives exactly the
transferred documents, not arbitrary Cortex retrieval, owner Agent, identity,
conversation/private memory or general tools. Required platforms/tools are checked;
missing capabilities produce a durable incompatible rejection with concrete
missing dependencies and a no-effects owner-reviewed replacement-permit workflow.
The task-only restriction is an adapter boundary, not an OS sandbox or a promise
that arbitrary procedures can be taught. Shell/network/privileged procedures need
separate authorized capability support and cannot pass this demonstration today.

## Receipt, conflict and evidence semantics

data/teach-agent/teach.db stores exact peer/ID permission, provenance, admitted payload,
phase, file progress and demonstration task ID. Before any import effects the
phase commits outcome_unknown. Existing destination documents must still match
permitted revisions; updates use Cortex's recovery/no-clobber writer. A narrow
internal whole-document mode permits replacing an empty original; the ordinary
Cortex tool still requires a nonempty unique passage. New files never overwrite.
Cortex's documented trusted-local/non-CAS/filesystem limits remain unchanged.

The sender also commits a stable payload before POST. Any repeated send reads
status only; it never replays imports or demonstrations. Unknown effects require
explicit inspection/reconciliation. Partial imports can leave earlier files copied;
progress and readback identify them. No crash-atomic multi-document claim exists.
A permit/ID is single-use, not a recurring sync subscription. A known incompatible
rejection is retained and can be superseded only by a new deliberately reviewed
permit after addressing the incompatibility, not by replaying unknown work.

status returns current matching-content readback and revisions. A newer destination
edit is reported by revision only; its new contents are withheld. Recipient task
state/result plus actual stored decision/tool evidence are returned within eight
entries/64000 bytes. evidence_partial requests further owner-authorized inspection.
Copied or completed prose alone is never success; require full exact readback and
real representative tool results. No automatic owner wakeup or peer privilege grant.

Existing directed A2A credentials protect private HTTP; request body/rate/time bounds
apply unchanged. Both config/teach.toml and config/cortex.toml must enable receiving.
No incoming teach configuration is sufficient without a local exact permit.
Disabling either blocks all teach route operations, including status. Source tool
also honors A2A/Cortex enable switches. Settings normally take effect on relaunch.

Actual implementation, review, package/deployment/live acceptance and limitations:
[execution report](../testing/results/augment-teach/REPORT.md).
