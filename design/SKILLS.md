# Regular and Protected skills

Accepted design — October 30, 2026. Not yet implemented.

Augment should build, rebuild and improve his skills. Some routines are deliberately
precise and must stay stable while he uses them.

## Regular skills

Augment can create, revise and improve these as he learns, within the user's task
and established permissions. Keep previous versions for understanding and recovery.

## Protected skills

Augment follows these as written. He does not edit or improvise their instructions
on the fly. When a routine no longer fits, he explains and proposes a specific edit.
The owner can approve that edit in the same conversation; no administrator
elevation or separate maintenance session is required by this design.

Example:

> This skill is protected. That means I follow it as written and do not edit it
> on the fly. I can change it with your permission. I suggest replacing
> [current instruction] with [proposed instruction] because [reason].
> Would you like me to make that change?

Show the actual edit before asking. Permission covers that revision only, not
future edits or unlocking. The skill stays Protected after editing. Declining
leaves it intact. If the original or proposed revision changes before saving,
ask again about the new revision. Retain the previous version and change record.

Permission to edit is separate from permission to perform a routine. Protection
grants no additional tool authority. This principle may later cover tools; tool
protection is not implemented by this document.

## Making the promise real

The saving system must verify the user's permission for the exact revision.
Augment's own claim of approval is insufficient. Commands, patches, renaming,
deletion, replacement or changing the protection label must not bypass the check.

The enforcement mechanism is still to be designed. Today's commands run with the
process account's permissions; a Markdown label alone cannot enforce protection.
Do not claim protection works until alternate editing paths are covered. No
sandbox or blanket administrator-approval system is part of the current work.

## Checks for the future implementation

- Regular skills can improve without the Protected-skill approval exchange.
- Using a Protected cover-letter skill leaves the skill unchanged.
- An improvement shows its specific proposed edit and warning first.
- User permission applies only to the reviewed skill and revision.
- Rejection, stale approval or Augment's own approval claim cannot change it.
- Approved revision retains protection and the prior version.
- Other editing abilities cannot bypass protection.
