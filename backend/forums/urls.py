from django.urls import path
from . import views

urlpatterns = [
    path("posts/", views.ForumListCreateView.as_view(), name="posts"),
    path("posts/<uuid:pk>/comments/", views.ForumCommentListCreateView.as_view(), name="post-comments"),
    path("reports/", views.ReportCreateView.as_view(), name="reports"),
    
    # NEW ROUTES for deletion and voting
    path("posts/<uuid:pk>/", views.ForumDestroyView.as_view(), name="post-delete"),
    path("posts/<uuid:pk>/vote/", views.ForumVoteView.as_view(), name="post-vote"),
    path("comments/<uuid:pk>/", views.CommentDestroyView.as_view(), name="comment-delete"),
    path("comments/<uuid:pk>/vote/", views.CommentVoteView.as_view(), name="comment-vote"),
]