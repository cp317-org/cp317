from django.urls import path
from .views import ResourceDownloadView, ResourceListCreateView

urlpatterns = [
    path("", ResourceListCreateView.as_view(), name="resources"),
    path("<uuid:pk>/download/", ResourceDownloadView.as_view(), name="resource-download"),
]
