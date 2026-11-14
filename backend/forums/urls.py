from django.urls import path
from . import views

urlpatterns = [
    path("posts/<uuid:pk>/", views.ForumDestroyView.as_view(), name="post-delete"),
    path("posts/<uuid:pk>/vote/", views.ForumVoteView.as_view(), name="post-vote"),
    path("comments/<uuid:pk>/", views.CommentDestroyView.as_view(), name="comment-delete"),
    path("comments/<uuid:pk>/vote/", views.CommentVoteView.as_view(), name="comment-vote"),
    path("groups/", views.GroupListCreateView.as_view(), name="groups"),
    path("groups/<uuid:pk>/", views.GroupDetailView.as_view(), name="group-detail"),
    path("groups/<uuid:pk>/membership/", views.GroupMembershipView.as_view(), name="group-membership"),
    path("groups/<uuid:pk>/members/", views.GroupMembersView.as_view(), name="group-members"),
    path("groups/<uuid:pk>/members/<uuid:membership_id>/", views.GroupMemberDetailView.as_view(), name="group-member-detail"),
    path("posts/", views.ForumListCreateView.as_view(), name="posts"),
    path("posts/<uuid:pk>/comments/", views.ForumCommentListCreateView.as_view(), name="post-comments"),
    path("reports/", views.ReportListCreateView.as_view(), name="reports"),
    path("reports/<uuid:pk>/", views.ReportDetailView.as_view(), name="report-detail"),
]
