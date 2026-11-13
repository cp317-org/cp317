from django.urls import path
from . import views

urlpatterns = [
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
