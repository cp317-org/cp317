from django.urls import path
from . import views

urlpatterns = [
    path("posts/", views.ForumListCreateView.as_view(), name="posts"),
    path("posts/<uuid:pk>/comments/", views.ForumCommentListCreateView.as_view(), name="post-comments"),
    path("reports/", views.ReportCreateView.as_view(), name="reports"),
]
