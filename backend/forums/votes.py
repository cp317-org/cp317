"""Vote rows are authoritative, including after a voter's account is deleted."""

from django.db.models import Count, OuterRef, Q, Subquery, Value, SmallIntegerField

from .models import Forum, Vote


def with_vote_totals(queryset, request):
    target = "forum" if queryset.model is Forum else "comment"
    user = getattr(request, "user", None)
    current = (
        Subquery(Vote.objects.filter(user=user, **{target: OuterRef("pk")}).values("value")[:1])
        if user and user.is_authenticated else Value(None, output_field=SmallIntegerField())
    )
    return queryset.annotate(
        vote_upvotes=Count("vote", filter=Q(vote__value=1)),
        vote_downvotes=Count("vote", filter=Q(vote__value=-1)),
        user_vote=current,
    ).order_by(*(queryset.query.order_by or queryset.model._meta.ordering))
