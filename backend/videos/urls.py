from django.urls import path

from . import views


urlpatterns = [
    path("notes/<uuid:pk>/videos/", views.CreateVideoView.as_view(), name="video-create"),
    path("videos/", views.VideoListView.as_view(), name="video-list"),
    path("videos/<uuid:pk>/", views.VideoDetailView.as_view(), name="video-detail"),
    path("videos/<uuid:pk>/play/", views.VideoPlayView.as_view(), name="video-play"),
]
