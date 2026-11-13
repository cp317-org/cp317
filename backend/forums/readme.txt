Forums and groups
=================

This Django app owns groups, membership, discussions, nested replies, reports,
and moderation. All endpoints require a signed-in session; writes require CSRF.

Routes under /api/forums/:
- groups/ GET lists visible groups; POST creates a group and its owner membership.
- groups/<id>/ GET reads a visible group; PATCH lets its owner edit metadata.
- groups/<id>/membership/ POST joins a public group; DELETE leaves a group.
- groups/<id>/members/ GET lists members; POST lets the owner add an existing user.
- groups/<id>/members/<membership-id>/ PATCH changes a role; DELETE removes a member.
  Only the owner manages members; their own membership cannot be changed or removed.
- posts/ GET lists visible posts (optional ?group=<id>); POST creates a post.
- posts/<id>/comments/ GET lists visible replies; POST creates a comment or nested reply.
- reports/ POST reports one visible post, comment, or resource with a reason.
  GET returns the caller's moderation queue (?resolved=false, true, or all).
- reports/<id>/ PATCH accepts {"action":"remove"} or {"action":"dismiss"}.

Group tags are an array of at most ten strings, each at most fifty characters.
Visibility is public or private. Public groups can be read by signed-in users;
private groups can be read only by members, their owner, or staff. Posting and
replying within a group requires membership (or staff access). Owners add users
to private groups by username; there is no invitation service.

Staff moderate all reports. Group owners, co-owners, and moderators moderate only
reports on their group's content. Removal hides content while preserving it and
the report for review. Resolution records its action, time, and moderator.

permissions.py supplies the shared visibility and role rules used by the resources
app. Files inherit their discussion's visibility. Reply parents must belong to the
same visible discussion and must not be removed. Reports require exactly one target,
enforced by both serializer validation and a database constraint.

Run the automated group, reply, privacy, and moderation checks with:
    python manage.py test forums

Migrations 0004 and 0005 convert legacy group tags, add visibility, connect resource
reports, and add resolution fields. Migration 0005 depends on resources.0001_initial.
The feed remains an array for existing clients; pagination is not implemented.
